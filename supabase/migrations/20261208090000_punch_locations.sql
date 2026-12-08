-- Add actual punch address/accuracy without changing attendance or visit history.
BEGIN;
DO $$ BEGIN
  IF to_regprocedure('public.end_attendance_day(date,double precision,double precision)') IS NULL THEN
    RAISE EXCEPTION 'Apply the existing conveyance day details migration (20261005092000) before this update';
  END IF;
END $$;
ALTER TABLE public.daily_attendance
  ADD COLUMN IF NOT EXISTS check_in_address text,
  ADD COLUMN IF NOT EXISTS check_in_accuracy_m double precision,
  ADD COLUMN IF NOT EXISTS end_address text,
  ADD COLUMN IF NOT EXISTS end_accuracy_m double precision;
ALTER TABLE public.visits
  ADD COLUMN IF NOT EXISTS check_in_address text,
  ADD COLUMN IF NOT EXISTS check_in_accuracy_m double precision,
  ADD COLUMN IF NOT EXISTS completion_accuracy_m double precision;

-- Retain the existing End Day API for installed older APKs. The new call records
-- metadata atomically and keeps the first successful End Day location/time.
CREATE OR REPLACE FUNCTION public.end_attendance_day_with_location(
  p_date date, p_lat double precision, p_lng double precision,
  p_address text DEFAULT NULL, p_accuracy_m double precision DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE previous_end timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_date IS NULL OR p_date <> (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
    RAISE EXCEPTION 'Only today can be ended';
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180
    OR (p_lat = 0 AND p_lng = 0) THEN RAISE EXCEPTION 'Valid end-day GPS coordinates are required'; END IF;
  IF p_accuracy_m IS NOT NULL AND (p_accuracy_m < 0 OR p_accuracy_m >= 'Infinity'::double precision) THEN
    RAISE EXCEPTION 'Valid GPS accuracy is required';
  END IF;
  SELECT ended_at INTO previous_end FROM public.daily_attendance
    WHERE user_id = auth.uid() AND date = p_date FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Start Day is required before End Day'; END IF;
  IF previous_end IS NOT NULL THEN RETURN; END IF;
  PERFORM public.end_attendance_day(p_date, p_lat, p_lng);
  UPDATE public.daily_attendance SET end_address = nullif(left(btrim(p_address), 2000), ''), end_accuracy_m = p_accuracy_m
    WHERE user_id = auth.uid() AND date = p_date;
END; $$;
REVOKE ALL ON FUNCTION public.end_attendance_day_with_location(date,double precision,double precision,text,double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_attendance_day_with_location(date,double precision,double precision,text,double precision) TO authenticated;
COMMENT ON COLUMN public.visits.check_in_address IS 'Address resolved from the actual arrival GPS, never the planned destination.';
COMMENT ON COLUMN public.visits.completion_accuracy_m IS 'GPS accuracy radius of the completion fix in metres; NULL when not recorded.';
NOTIFY pgrst, 'reload schema';
COMMIT;
