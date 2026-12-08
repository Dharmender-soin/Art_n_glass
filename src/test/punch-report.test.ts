import { describe, expect, it } from "vitest";
import {
  buildPunchDays, recordedLocation, visitInLocation, visitOutLocation,
  punchDate, punchTime, punchGap, punchLocationHtml, escapePunchHtml,
  type PunchAttendance, type PunchVisit, type PunchHistory,
} from "@/lib/punchReport";

const attendance: PunchAttendance = {
  user_id: "employee", date: "2026-12-04", created_at: "2026-12-04T03:30:00Z",
  ended_at: "2026-12-04T13:30:00Z", check_in_lat: 28.5, check_in_lng: 77.1,
  check_in_address: "Actual day start", end_latitude: 28.6, end_longitude: 77.2,
};
const completed: PunchVisit = {
  id: "completed", created_by: "employee", status: "done", visit_date: "2026-12-04",
  done_at: "2026-12-04T06:30:00Z", gps_latitude: 28.7, gps_longitude: 77.3, actual_address: "Actual exit",
};
const active: PunchVisit = {
  id: "active", created_by: "employee", status: "in_progress", visit_date: "2026-12-03",
  check_in_at: "2026-12-04T04:15:00Z", check_in_lat: 28.55, check_in_lng: 77.15, check_in_address: "Actual arrival",
};
const sample = (time: string, extra: Partial<PunchHistory> = {}): PunchHistory => ({ user_id: "employee", lat: 28.52, lng: 77.12, timestamp: time, ...extra });
const build = (input: Partial<Parameters<typeof buildPunchDays>[0]> = {}) => buildPunchDays({
  employeeId: "employee", visibleVisits: [], sourceVisits: [], attendance: [attendance], history: [],
  from: "2026-12-04", to: "2026-12-04", ...input,
});

describe("Punch report evidence", () => {
  it("includes attendance-only days with missing-check-in flags, without inventing a visit", () => {
    const [day] = build();
    expect(day.date).toBe("2026-12-04");
    expect(day.firstVisitIn).toBeNull();
    expect(day.startToFirstMinutes).toBeNull();
    expect(day.flags).toContain("No visit check-in recorded");
    expect(day.events.map(event => event.kind)).toEqual(["day_start", "day_end"]);
  });

  it("uses an in-progress arrival for first punch even while pending plans are hidden", () => {
    const [day] = build({ sourceVisits: [completed, active], visibleVisits: [completed] });
    expect(day.firstVisitIn?.visitId).toBe("active");
    expect(day.firstVisitIn?.location.address).toBe("Actual arrival");
    expect(day.startToFirstMinutes).toBe(45);
    expect(day.flags).toContain("1 completed visit without a recorded check-in");
  });

  it("never substitutes completion or booking time for a missing arrival", () => {
    const [day] = build({ sourceVisits: [completed], visibleVisits: [completed] });
    expect(day.firstVisitIn).toBeNull();
    expect(day.previousLocation).toBeNull();
    expect(day.startToFirstMinutes).toBeNull();
    expect(day.events.find(event => event.kind === "visit_out")?.time).toBe(completed.done_at);
    expect(day.flags).toContain("No visit check-in recorded");
  });

  it("chooses the most recent strictly earlier same-duty-day location and exposes its age", () => {
    const [day] = build({ sourceVisits: [active], history: [
      sample("2026-12-03T04:14:00Z"),
      sample("2026-12-04T03:00:00Z"), // before duty
      sample("2026-12-04T04:10:00Z"),
      sample(active.check_in_at!), // same timestamp is not previous
      sample("2026-12-04T04:16:00Z"), // after arrival is not previous
      sample("2026-12-04T04:14:00Z", { user_id: "other" }),
    ] });
    expect(day.previousLocation?.event.time).toBe("2026-12-04T04:10:00Z");
    expect(day.previousLocation?.event.kind).toBe("gps_sample");
    expect(day.previousLocation?.ageMinutes).toBe(5);
    expect(day.events.filter(event => event.kind === "gps_sample")).toHaveLength(3);
  });

  it("uses Day Start as previous evidence when no intermediate sample is recorded, without hiding the gap", () => {
    const [day] = build({ sourceVisits: [{ ...active, check_in_at: "2026-12-04T06:30:00Z" }] });
    expect(day.previousLocation?.event.kind).toBe("day_start");
    expect(day.previousLocation?.ageMinutes).toBe(180);
    expect(punchGap(day.previousLocation!.ageMinutes)).toBe("3 hr 0 min");
  });

  it("excludes off-duty history and cannot establish a history window without Day Start", () => {
    const history = [sample("2026-12-04T03:00:00Z"), sample("2026-12-04T14:00:00Z")];
    expect(build({ sourceVisits: [active], history })[0].events.filter(event => event.kind === "gps_sample")).toEqual([]);
    const [noStart] = build({ attendance: [], sourceVisits: [active], history: [sample("2026-12-04T04:10:00Z")] });
    expect(noStart.previousLocation).toBeNull();
    expect(noStart.flags).toContain("Day Start not recorded");
  });

  it("flags a punch preceding attendance without reporting a negative duration", () => {
    const [day] = build({ sourceVisits: [{ ...active, check_in_at: "2026-12-04T03:00:00Z" }] });
    expect(day.startToFirstMinutes).toBeNull();
    expect(day.flags).toContain("Visit check-in precedes Day Start");
  });

  it("keeps employee and selected date boundaries and deduplicates visit evidence", () => {
    const original = structuredClone(completed);
    const days = build({ visibleVisits: [completed], sourceVisits: [completed, completed, { ...active, created_by: "other" }],
      attendance: [attendance, { ...attendance, user_id: "other" }, { ...attendance, date: "2026-12-03" }] });
    expect(days).toHaveLength(1);
    expect(days[0].events.filter(event => event.kind === "visit_out")).toHaveLength(1);
    expect(days[0].firstVisitIn).toBeNull();
    expect(completed).toEqual(original);
  });
});

describe("Actual punch locations and print safety", () => {
  it("keeps arrival and exit locations independent and never accepts a planned address as actual", () => {
    const visit = { ...completed, address: "Planned customer site" };
    expect(visitInLocation(visit).address).toBe("GPS not recorded");
    expect(visitOutLocation(visit).address).toBe("Actual exit");
    expect(visitOutLocation({ ...visit, actual_address: null }).address).toBe("28.7, 77.3");
    expect(visitInLocation({ ...active, check_in_accuracy_m: 8 }).accuracyM).toBe(8);
  });

  it("falls back to GPS/map and handles invalid coordinates, failed address lookup and absent accuracy", () => {
    expect(recordedLocation(0, 77).mapUrl).toContain("query=0,77");
    expect(recordedLocation(0, 0).address).toBe("GPS not recorded");
    expect(recordedLocation(200, 77).mapUrl).toBeNull();
    expect(recordedLocation(NaN, 77, "", Infinity).accuracyM).toBeNull();
    expect(recordedLocation(28.5, 77.1, "", -1).accuracyM).toBeNull();
  });

  it("uses IST calendar/time boundaries and does not format invalid timestamps as punches", () => {
    expect(punchDate("2026-12-03T20:00:00Z")).toBe("2026-12-04");
    expect(punchTime("2026-12-04T03:30:00Z")).toMatch(/09:00\s?am/i);
    expect(punchTime("invalid")).toBe("Not recorded");
    expect(punchGap(null)).toBe("Not recorded");
    expect(punchGap(-2)).toBe("Not recorded");
  });

  it("escapes saved address text and only prints validated coordinate map links", () => {
    const html = punchLocationHtml(recordedLocation(28.5, 77.1, '<img src=x onerror="alert(1)"> & Office', 9.4));
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Office");
    expect(html).not.toContain("<img");
    expect(html).toContain('href="https://www.google.com/maps/search/?api=1&amp;query=28.5,77.1"');
    expect(html).toContain("GPS accuracy: ±9 m");
    expect(escapePunchHtml("<>&\"' ")).toBe("&lt;&gt;&amp;&quot;&#39; ");
  });
});
