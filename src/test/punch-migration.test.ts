// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, afterAll, beforeEach, expect, it } from 'vitest';

let db: PGlite;
const migration = readFileSync(resolve('supabase/migrations/20261208090000_punch_locations.sql'), 'utf8');
const staff = '00000000-0000-0000-0000-000000000001';
const other = '00000000-0000-0000-0000-000000000002';
beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO authenticated,anon;
    CREATE TABLE daily_attendance(user_id uuid,date date,created_at timestamptz DEFAULT now(),ended_at timestamptz,end_latitude float8,end_longitude float8,UNIQUE(user_id,date));
    CREATE TABLE visits(id uuid,check_in_at timestamptz,done_at timestamptz);
    CREATE FUNCTION end_attendance_day(p_date date,p_lat float8,p_lng float8) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN UPDATE daily_attendance SET ended_at=now(),end_latitude=p_lat,end_longitude=p_lng WHERE user_id=auth.uid() AND date=p_date AND ended_at IS NULL; END $$;
    GRANT SELECT ON daily_attendance,visits TO authenticated;
    INSERT INTO visits VALUES('${staff}',NULL,'2026-12-04T06:39:00Z');`);
  await db.exec(migration);
});
afterAll(async () => db?.close());
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE daily_attendance');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [staff]);
  await db.exec(`INSERT INTO daily_attendance(user_id,date) VALUES('${staff}',(now() AT TIME ZONE 'Asia/Kolkata')::date),('${other}',(now() AT TIME ZONE 'Asia/Kolkata')::date)`);
  await db.exec('SET ROLE authenticated');
});
const end = (address: string | null = 'Actual GPS street', accuracy: number | null = 8) =>
  db.query(`SELECT end_attendance_day_with_location((now() AT TIME ZONE 'Asia/Kolkata')::date,28.6,77.2,$1,$2)`, [address, accuracy]);
it('stores End Day location only for the caller and preserves the first successful punch', async () => {
  await end();
  const first = (await db.query(`SELECT ended_at,end_latitude,end_longitude,end_address,end_accuracy_m FROM daily_attendance WHERE user_id=$1`, [staff])).rows;
  await end('Later unrelated address', 99);
  expect((await db.query(`SELECT ended_at,end_latitude,end_longitude,end_address,end_accuracy_m FROM daily_attendance WHERE user_id=$1`, [staff])).rows).toEqual(first);
  expect(first[0]).toMatchObject({ end_latitude: 28.6, end_longitude: 77.2, end_address: 'Actual GPS street', end_accuracy_m: 8 });
  expect((await db.query(`SELECT ended_at FROM daily_attendance WHERE user_id=$1`, [other])).rows).toEqual([{ ended_at: null }]);
});
it('keeps coordinates and unknown accuracy when no address lookup was available', async () => {
  await end(null, null);
  expect((await db.query(`SELECT end_latitude,end_address,end_accuracy_m FROM daily_attendance WHERE user_id=$1`, [staff])).rows).toEqual([{ end_latitude: 28.6, end_address: null, end_accuracy_m: null }]);
});
it('requires Start Day and authenticated identity', async () => {
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", ['00000000-0000-0000-0000-000000000003']);
  await expect(end()).rejects.toThrow('Start Day is required');
  await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
  await expect(end()).rejects.toThrow('Authentication required');
});
it('denies anonymous callers', async () => {
  await db.exec('RESET ROLE; SET ROLE anon');
  await expect(end()).rejects.toThrow(/permission denied/);
});
it('rejects past dates, invalid GPS and invalid accuracy without closing attendance', async () => {
  for (const args of ["current_date-2,28,77,NULL,NULL", "(now() AT TIME ZONE 'Asia/Kolkata')::date,0,0,NULL,NULL", "(now() AT TIME ZONE 'Asia/Kolkata')::date,91,77,NULL,NULL", "(now() AT TIME ZONE 'Asia/Kolkata')::date,28,77,NULL,-1", "(now() AT TIME ZONE 'Asia/Kolkata')::date,28,77,NULL,'NaN'"]) {
    await expect(db.query(`SELECT end_attendance_day_with_location(${args})`)).rejects.toThrow();
  }
  expect((await db.query<{ ended_at: Date | null }>('SELECT ended_at FROM daily_attendance')).rows.every(row => row.ended_at === null)).toBe(true);
});
it('can be reapplied without rewriting legacy records or inventing arrival metadata', async () => {
  await db.exec('RESET ROLE');
  await db.exec(migration);
  expect((await db.query('SELECT check_in_at,check_in_address,check_in_accuracy_m,completion_accuracy_m FROM visits')).rows).toEqual([{ check_in_at: null, check_in_address: null, check_in_accuracy_m: null, completion_accuracy_m: null }]);
});
