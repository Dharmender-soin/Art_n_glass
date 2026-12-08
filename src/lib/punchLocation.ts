import { validVisitCoordinates } from './visitLocation';

type PunchError = { code?: string; message?: string } | null;

/** Optional address/accuracy columns must not stop basic GPS on an older schema. */
export async function withPunchMetadataFallback<T extends { error: PunchError }>(
  fullQuery: () => PromiseLike<T>, basicQuery: () => PromiseLike<T>,
): Promise<T> {
  const result = await fullQuery();
  const error = result.error;
  const missing = !!error && ['42703', 'PGRST204'].includes(error.code || '')
    && /\b(check_in_address|check_in_accuracy_m|end_address|end_accuracy_m|completion_accuracy_m)\b/.test(error.message || '');
  return missing ? await basicQuery() : result;
}

export function punchAccuracy(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Request an uncached fix. Invalid or stale samples never become punch locations. */
export async function freshPunchPosition(): Promise<GeolocationPosition> {
  if (!navigator.geolocation) throw new Error('GPS is unavailable. Use a device with location access.');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject,
          { timeout: 20000, enableHighAccuracy: true, maximumAge: 0 }));
      if (!validVisitCoordinates(position.coords.latitude, position.coords.longitude)
        || !Number.isFinite(position.timestamp) || Math.abs(Date.now() - position.timestamp) > 60_000) {
        throw new Error('GPS returned an invalid or old location. Please try again in an open area.');
      }
      return position;
    } catch (error) {
      if ((error as GeolocationPositionError)?.code === 1) {
        throw new Error('Location permission is required. Enable location access and try again.');
      }
      if (attempt === 1) throw new Error('A fresh GPS location is required. Enable GPS, move to an open area, and try again.');
    }
  }
  throw new Error('A fresh GPS location is required.');
}
