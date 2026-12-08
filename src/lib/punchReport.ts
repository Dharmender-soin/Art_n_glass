import { dsrActivityDate } from "./dsrReport";
import { validVisitCoordinates, visitMapUrl } from "./visitLocation";

export type PunchAttendance = {
  user_id?: string;
  date: string;
  created_at: string;
  ended_at?: string | null;
  check_in_lat?: number | null;
  check_in_lng?: number | null;
  check_in_address?: string | null;
  check_in_accuracy_m?: number | null;
  end_latitude?: number | null;
  end_longitude?: number | null;
  end_address?: string | null;
  end_accuracy_m?: number | null;
};

export type PunchVisit = {
  id: string;
  created_by?: string;
  status: string;
  visit_date: string;
  check_in_at?: string | null;
  check_in_lat?: number | null;
  check_in_lng?: number | null;
  check_in_address?: string | null;
  check_in_accuracy_m?: number | null;
  done_at?: string | null;
  gps_latitude?: number | null;
  gps_longitude?: number | null;
  actual_address?: string | null;
  completion_accuracy_m?: number | null;
};

export type PunchHistory = {
  id?: string;
  user_id?: string;
  timestamp: string;
  lat: number;
  lng: number;
  accuracy_m?: number | null;
};

export function recordedLocation(lat?: number | null, lng?: number | null, address?: string | null, accuracy?: number | null) {
  const mapUrl = visitMapUrl(lat, lng);
  return {
    address: address?.trim() || (mapUrl ? `${lat}, ${lng}` : "GPS not recorded"),
    coordinates: mapUrl ? `${lat}, ${lng}` : null,
    mapUrl,
    accuracyM: typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    recorded: !!address?.trim() || !!mapUrl,
  };
}
export type RecordedLocation = ReturnType<typeof recordedLocation>;
export const attendanceStartLocation = (row?: PunchAttendance) => recordedLocation(row?.check_in_lat, row?.check_in_lng, row?.check_in_address, row?.check_in_accuracy_m);
export const attendanceEndLocation = (row?: PunchAttendance) => recordedLocation(row?.end_latitude, row?.end_longitude, row?.end_address, row?.end_accuracy_m);
export const visitInLocation = (row: PunchVisit) => recordedLocation(row.check_in_lat, row.check_in_lng, row.check_in_address, row.check_in_accuracy_m);
export const visitOutLocation = (row: PunchVisit) => recordedLocation(row.gps_latitude, row.gps_longitude, row.actual_address, row.completion_accuracy_m);

const dateFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const timeFormatter = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
export function punchDate(time?: string | null) {
  return time && Number.isFinite(Date.parse(time)) ? dateFormatter.format(new Date(time)) : null;
}
export function punchTime(time?: string | null) {
  return punchDate(time) ? timeFormatter.format(new Date(time!)) : "Not recorded";
}
export function punchGap(minutes: number | null) {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return "Not recorded";
  if (minutes < 1) return "<1 min";
  const whole = Math.floor(minutes);
  return whole >= 60 ? `${Math.floor(whole / 60)} hr ${whole % 60} min` : `${whole} min`;
}

export type PunchEvent = {
  key: string;
  kind: "day_start" | "visit_in" | "visit_out" | "day_end" | "gps_sample";
  time: string;
  label: string;
  visitId?: string;
  location: RecordedLocation;
};
export type PunchDay = {
  date: string;
  attendance?: PunchAttendance;
  events: PunchEvent[];
  firstVisitIn: PunchEvent | null;
  startToFirstMinutes: number | null;
  previousLocation: { event: PunchEvent; ageMinutes: number } | null;
  flags: string[];
};

/** Recorded evidence only: no plan/creation time is an arrival, and no route/activity is inferred between samples. */
export function buildPunchDays({ employeeId, visibleVisits, sourceVisits, attendance, history, from, to }: {
  employeeId: string;
  visibleVisits: PunchVisit[];
  sourceVisits: PunchVisit[];
  attendance: PunchAttendance[];
  history: PunchHistory[];
  from: string;
  to: string;
}): PunchDay[] {
  const days = new Map<string, PunchDay>();
  const get = (date: string | null) => {
    if (!date || date < from || date > to) return null;
    if (!days.has(date)) days.set(date, { date, events: [], firstVisitIn: null, startToFirstMinutes: null, previousLocation: null, flags: [] });
    return days.get(date)!;
  };
  const owned = (row: { created_by?: string; user_id?: string }) => (!row.created_by || row.created_by === employeeId) && (!row.user_id || row.user_id === employeeId);
  attendance.filter(owned).forEach(row => {
    const day = get(row.date);
    if (!day) return;
    day.attendance = row;
    if (punchDate(row.created_at) === row.date) day.events.push({ key: `start:${row.date}`, kind: "day_start", time: row.created_at, label: "Day Start", location: attendanceStartLocation(row) });
    if (row.ended_at && punchDate(row.ended_at) === row.date) day.events.push({ key: `end:${row.date}`, kind: "day_end", time: row.ended_at, label: "Day End", location: attendanceEndLocation(row) });
  });
  visibleVisits.filter(owned).forEach(visit => get(dsrActivityDate(visit)));
  const uniqueVisits = [...new Map(sourceVisits.filter(owned).map(visit => [visit.id, visit])).values()];
  for (const visit of uniqueVisits) {
    if (punchDate(visit.check_in_at)) get(punchDate(visit.check_in_at))?.events.push({ key: `in:${visit.id}`, kind: "visit_in", time: visit.check_in_at!, label: "Visit In", visitId: visit.id, location: visitInLocation(visit) });
    if (visit.status === "done" && punchDate(visit.done_at)) get(punchDate(visit.done_at))?.events.push({ key: `out:${visit.id}`, kind: "visit_out", time: visit.done_at!, label: "Visit Out / Completed", visitId: visit.id, location: visitOutLocation(visit) });
  }
  // Only include history in an established duty window. Missing Start Day cannot establish a duty period.
  for (const row of history.filter(owned)) {
    const day = days.get(punchDate(row.timestamp) || "");
    const start = day?.attendance?.created_at;
    if (!day || !punchDate(start) || Date.parse(row.timestamp) < Date.parse(start!)) continue;
    if (punchDate(day.attendance?.ended_at) && Date.parse(row.timestamp) > Date.parse(day.attendance!.ended_at!)) continue;
    if (!validVisitCoordinates(row.lat, row.lng)) continue;
    day.events.push({ key: `gps:${row.id || row.timestamp}`, kind: "gps_sample", time: row.timestamp, label: "Recorded GPS sample", location: recordedLocation(row.lat, row.lng, null, row.accuracy_m) });
  }
  for (const day of days.values()) {
    day.events.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.key.localeCompare(b.key));
    day.firstVisitIn = day.events.find(event => event.kind === "visit_in") || null;
    const first = day.firstVisitIn;
    const start = day.events.find(event => event.kind === "day_start");
    if (first && start && Date.parse(first.time) >= Date.parse(start.time)) day.startToFirstMinutes = (Date.parse(first.time) - Date.parse(start.time)) / 60_000;
    if (first) {
      const previous = day.events.filter(event => event.location.recorded && event.kind !== "day_end" && Date.parse(event.time) < Date.parse(first.time)).at(-1);
      if (previous) day.previousLocation = { event: previous, ageMinutes: (Date.parse(first.time) - Date.parse(previous.time)) / 60_000 };
    }
    if (!start) day.flags.push("Day Start not recorded");
    if (!day.events.some(event => event.kind === "day_end")) day.flags.push("Day End not recorded");
    if (!first) day.flags.push("No visit check-in recorded");
    if (first && start && Date.parse(first.time) < Date.parse(start.time)) day.flags.push("Visit check-in precedes Day Start");
    const missingIn = uniqueVisits.filter(visit => visit.status === "done" && dsrActivityDate(visit) === day.date && !punchDate(visit.check_in_at)).length;
    if (missingIn) day.flags.push(`${missingIn} completed visit${missingIn === 1 ? "" : "s"} without a recorded check-in`);
    if (day.events.some(event => event.kind !== "gps_sample" && !event.location.recorded)) day.flags.push("Some punch locations were not recorded");
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function escapePunchHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
}
export function punchLocationHtml(location: RecordedLocation) {
  const address = escapePunchHtml(location.address);
  const coordinates = location.mapUrl && location.address !== location.coordinates ? `<br/>GPS: ${escapePunchHtml(location.coordinates)}` : "";
  const map = location.mapUrl ? ` <a href="${escapePunchHtml(location.mapUrl)}" target="_blank" rel="noopener noreferrer">Map</a>` : "";
  const accuracy = location.accuracyM !== null ? `<br/>GPS accuracy: ±${escapePunchHtml(Math.round(location.accuracyM))} m` : "";
  return `${address}${coordinates}${map}${accuracy}`;
}
