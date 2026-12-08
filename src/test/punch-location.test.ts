import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { freshPunchPosition, punchAccuracy, withPunchMetadataFallback } from '@/lib/punchLocation';
import { startAttendancePunch, endAttendancePunch } from '@/lib/attendancePunch';

const mocks = vi.hoisted(() => ({ insert: vi.fn(), rpc: vi.fn(), gps: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => ({ insert: mocks.insert }), rpc: mocks.rpc } }));
const position = () => ({ coords: { latitude: 28.6, longitude: 77.2, accuracy: 12 }, timestamp: Date.now() }) as GeolocationPosition;
beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: mocks.gps } });
});
afterEach(() => vi.restoreAllMocks());

it('requires an uncached, finite, recent punch location and retries a stale fix', async () => {
  const current = position();
  mocks.gps.mockImplementationOnce(resolve => resolve({ ...current, timestamp: Date.now() - 120000 }))
    .mockImplementationOnce(resolve => resolve(current));
  expect(await freshPunchPosition()).toBe(current);
  expect(mocks.gps).toHaveBeenCalledTimes(2);
  expect(mocks.gps.mock.calls[0][2]).toMatchObject({ maximumAge: 0, enableHighAccuracy: true });
});
it.each([[0, 0], [NaN, 77], [28, Infinity], [91, 77]])('rejects invalid punch coordinates %s,%s', async (lat, lng) => {
  mocks.gps.mockImplementation(resolve => resolve({ ...position(), coords: { latitude: lat, longitude: lng } }));
  await expect(freshPunchPosition()).rejects.toThrow('fresh GPS');
});
it('reports denied GPS without repeatedly prompting or writing a punch', async () => {
  mocks.gps.mockImplementation((_resolve, reject) => reject({ code: 1 }));
  await expect(freshPunchPosition()).rejects.toThrow('permission');
  expect(mocks.gps).toHaveBeenCalledTimes(1);
  expect(mocks.insert).not.toHaveBeenCalled();
});
it('saves actual Start Day address and accuracy alongside mandatory GPS', async () => {
  mocks.insert.mockResolvedValue({ error: null });
  await startAttendancePunch('employee', '2026-12-08', position(), 'Actual GPS Road');
  expect(mocks.insert).toHaveBeenCalledExactlyOnceWith({ user_id: 'employee', date: '2026-12-08', check_in_lat: 28.6, check_in_lng: 77.2, check_in_address: 'Actual GPS Road', check_in_accuracy_m: 12 });
});
it('retains basic Start Day GPS when the optional migration has not been applied', async () => {
  mocks.insert.mockResolvedValueOnce({ error: { code: 'PGRST204', message: "Could not find the 'check_in_address' column" } }).mockResolvedValueOnce({ error: null });
  expect((await startAttendancePunch('employee', '2026-12-08', position(), null)).error).toBeNull();
  expect(mocks.insert).toHaveBeenLastCalledWith({ user_id: 'employee', date: '2026-12-08', check_in_lat: 28.6, check_in_lng: 77.2 });
});
it.each([
  { code: '42501', message: 'Permission denied' },
  { code: 'PGRST204', message: "Could not find 'user_id' column" },
  { message: 'Network failure' },
])('does not hide unrelated errors or retry an unauthorized write: %j', async error => {
  const fallback = vi.fn();
  expect((await withPunchMetadataFallback(async () => ({ error }), fallback)).error).toBe(error);
  expect(fallback).not.toHaveBeenCalled();
});
it('uses the new atomic End Day API and preserves GPS when geocoding failed', async () => {
  mocks.rpc.mockResolvedValue({ error: null });
  await endAttendancePunch('2026-12-08', position(), null);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('end_attendance_day_with_location', { p_date: '2026-12-08', p_lat: 28.6, p_lng: 77.2, p_address: null, p_accuracy_m: 12 });
});
it('uses the existing End Day API only if the new function is missing', async () => {
  mocks.rpc.mockResolvedValueOnce({ error: { code: 'PGRST202', message: 'Could not find public.end_attendance_day_with_location in schema cache' } }).mockResolvedValueOnce({ error: null });
  await endAttendancePunch('2026-12-08', position(), 'Actual street');
  expect(mocks.rpc).toHaveBeenLastCalledWith('end_attendance_day', { p_date: '2026-12-08', p_lat: 28.6, p_lng: 77.2 });
});
it('keeps End Day validation and permission failures visible', async () => {
  const error = { code: 'P0001', message: 'Start Day is required' };
  mocks.rpc.mockResolvedValue({ error });
  expect((await endAttendancePunch('2026-12-08', position(), null)).error).toBe(error);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
it.each([null, undefined, NaN, Infinity, -1])('represents invalid or missing accuracy as unknown: %s', value => {
  expect(punchAccuracy(value)).toBeNull();
});
