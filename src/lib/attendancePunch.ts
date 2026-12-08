import { supabase } from '@/integrations/supabase/client';
import { punchAccuracy, withPunchMetadataFallback } from './punchLocation';

export async function startAttendancePunch(userId: string, date: string, position: GeolocationPosition, address: string | null) {
  const basic = { user_id: userId, date, check_in_lat: position.coords.latitude, check_in_lng: position.coords.longitude };
  return withPunchMetadataFallback(
    () => supabase.from('daily_attendance').insert({ ...basic, check_in_address: address, check_in_accuracy_m: punchAccuracy(position.coords.accuracy) }),
    () => supabase.from('daily_attendance').insert(basic),
  );
}

export async function endAttendancePunch(date: string, position: GeolocationPosition, address: string | null) {
  const basic = { p_date: date, p_lat: position.coords.latitude, p_lng: position.coords.longitude };
  const result = await supabase.rpc('end_attendance_day_with_location', {
    ...basic, p_address: address, p_accuracy_m: punchAccuracy(position.coords.accuracy),
  });
  // Keep the deployed 3-argument End Day available during the additive rollout.
  if (result.error && ['PGRST202', '42883'].includes(result.error.code || '')
    && /\bend_attendance_day_with_location\b/.test(result.error.message || '')) {
    return supabase.rpc('end_attendance_day', basic);
  }
  return result;
}
