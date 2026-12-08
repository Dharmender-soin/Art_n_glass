import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { format, addDays } from "date-fns";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Visits from "@/pages/Visits";

const mocks = vi.hoisted(() => ({
  from: vi.fn(), update: vi.fn(), insert: vi.fn(), distance: vi.fn(), success: vi.fn(), error: vi.fn(), gps: vi.fn(), address: vi.fn(),
  visit: {} as Record<string, any>, latest: null as Record<string, any> | null,
  missingMetadata: false, noSavedRows: false, hasConveyance: false,
  updateFilters: [] as Array<Array<[string, string, unknown]>>,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "employee" }, role: "executive", showroomIds: [], reportsTo: null }) }));
vi.mock("@/hooks/usePurposes", () => ({ usePurposes: () => ({ data: [] }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: async () => ({ data: [], error: null }) } }));
vi.mock("@/lib/notifications", () => ({ sendNotification: vi.fn() }));
vi.mock("@/lib/calculateConveyanceDistance", () => ({ calculateConveyanceDistance: mocks.distance }));
vi.mock("@/lib/visitLocation", async original => ({ ...(await original<any>()), resolveVisitAddress: mocks.address }));
vi.mock("@react-google-maps/api", () => ({ useJsApiLoader: () => ({ isLoaded: false }), Autocomplete: ({ children }: any) => children }));
vi.mock("@/components/TripMap", () => ({ TripMap: () => null }));
vi.mock("sonner", () => ({ toast: { error: mocks.error, success: mocks.success } }));

const clients: QueryClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.latest = null; mocks.missingMetadata = false; mocks.noSavedRows = false; mocks.hasConveyance = false; mocks.updateFilters = [];
  mocks.visit = {
    id: "visit", created_by: "employee", visit_date: format(new Date(), "yyyy-MM-dd"),
    status: "planned", check_in_at: null, address: "Client site", purpose: "Meeting", visit_with_type: "client", travel_mode: "own",
  };
  mocks.address.mockResolvedValue("Actual GPS address");
  mocks.gps.mockImplementation((success: PositionCallback) => success({
    coords: { latitude: 28.5, longitude: 77.2, accuracy: 12 }, timestamp: Date.now(),
  } as GeolocationPosition));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: mocks.gps } });
  mocks.from.mockImplementation((table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let payload: Record<string, any> | null = null;
    const rows = () => table === "visits" ? [mocks.visit] : table === "profiles"
      ? [{ user_id: "employee", full_name: "Employee", conveyance_type: mocks.hasConveyance ? "car" : null, conveyance_rate: 8 }]
      : table === "daily_attendance" && mocks.hasConveyance
        ? [{ user_id: "employee", date: mocks.visit.visit_date, check_in_lat: 28, check_in_lng: 77, created_at: new Date().toISOString(), ended_at: null }] : [];
    const matches = (row: Record<string, any>) => filters.every(([kind, key, value]) =>
      kind === "neq" ? row[key] !== value : kind === "in" ? (value as unknown[]).includes(row[key]) : row[key] === value);
    const result = async () => {
      if (!payload) return { data: rows().filter(matches), error: null };
      mocks.updateFilters.push([...filters]);
      if (mocks.missingMetadata && ("check_in_accuracy_m" in payload || "completion_accuracy_m" in payload)) {
        return { data: null, error: { code: "PGRST204", message: "Could not find the 'check_in_accuracy_m' column in the schema cache" } };
      }
      const saved = mocks.noSavedRows ? [] : rows().filter(matches);
      saved.forEach(row => Object.assign(row, payload));
      return { data: saved.map(row => ({ id: row.id })), error: null };
    };
    const chain = {
      select: () => chain, order: () => chain, range: () => chain, or: () => chain, limit: () => chain,
      in: (key: string, value: unknown[]) => { filters.push(["in", key, value]); return chain; },
      eq: (key: string, value: unknown) => { filters.push(["eq", key, value]); return chain; },
      is: (key: string, value: unknown) => { filters.push(["is", key, value]); return chain; },
      neq: (key: string, value: unknown) => { filters.push(["neq", key, value]); return chain; },
      update: (value: Record<string, any>) => { payload = value; mocks.update(value); return chain; },
      insert: async (value: Record<string, any>) => { mocks.insert(table, value); return { data: null, error: null }; },
      single: async () => ({ data: table === "visits" && mocks.latest ? mocks.latest : rows().filter(matches)[0] || null, error: null }),
      maybeSingle: async () => ({ data: rows().filter(matches)[0] || null, error: null }),
      then: (resolve: (value: unknown) => unknown) => result().then(resolve),
    };
    return chain;
  });
});
afterEach(() => { cleanup(); clients.splice(0).forEach(client => client.clear()); });

function open(preloadedVisits?: Record<string, any>[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: preloadedVisits ? Infinity : 0 } } });
  if (preloadedVisits) client.setQueryData(["visits", "employee", "executive"], preloadedVisits);
  clients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter><Visits /></MemoryRouter></QueryClientProvider>);
}

it("captures fresh arrival GPS, address and accuracy under an atomic owner/empty-arrival guard", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Check In/ }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Checked in! Timer started."));
  expect(mocks.gps).toHaveBeenCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ maximumAge: 0, enableHighAccuracy: true }));
  expect(mocks.address).toHaveBeenCalledWith(28.5, 77.2);
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
    status: "in_progress", check_in_at: expect.any(String), check_in_lat: 28.5, check_in_lng: 77.2,
    check_in_address: "Actual GPS address", check_in_accuracy_m: 12,
  }));
  expect(mocks.updateFilters[0]).toEqual(expect.arrayContaining([
    ["eq", "created_by", "employee"], ["eq", "status", "planned"], ["is", "check_in_at", null],
  ]));
});

it("preserves an arrival recorded on another device while this page was open", async () => {
  open();
  const checkIn = await screen.findByRole("button", { name: /Check In/ });
  mocks.latest = { ...mocks.visit, check_in_at: "2026-12-08T04:30:00Z" };
  fireEvent.click(checkIn);
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("already recorded")));
  expect(mocks.gps).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each([
  { created_by: "another-employee" },
  { visit_date: format(addDays(new Date(), 1), "yyyy-MM-dd") },
  { status: "done" },
])("rechecks the current owner/date/status before arrival: %j", async change => {
  open();
  const checkIn = await screen.findByRole("button", { name: /Check In/ });
  mocks.latest = { ...mocks.visit, ...change };
  fireEvent.click(checkIn);
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Only your own planned visits for today can be checked in."));
  expect(mocks.gps).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it("does not claim arrival succeeded when a concurrent check-in prevents the conditional update", async () => {
  mocks.noSavedRows = true;
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Check In/ }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("Arrival was not saved")));
  expect(mocks.success).not.toHaveBeenCalled();
});

it("retains basic arrival GPS and the same timestamp while optional metadata migration is pending", async () => {
  mocks.missingMetadata = true;
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Check In/ }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  expect(mocks.update).toHaveBeenCalledTimes(2);
  const [full, basic] = mocks.update.mock.calls.map(call => call[0]);
  expect(basic).toEqual({ status: "in_progress", check_in_at: full.check_in_at, check_in_lat: 28.5, check_in_lng: 77.2 });
  expect(mocks.gps).toHaveBeenCalledTimes(1);
});

it("rejects invalid GPS before saving an arrival", async () => {
  mocks.gps.mockImplementation((success: PositionCallback) => success({ coords: { latitude: NaN, longitude: 77.2 } } as GeolocationPosition));
  open();
  fireEvent.click(await screen.findByRole("button", { name: /Check In/ }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalled());
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each(["own", "pooled"])("records completion GPS separately from missing arrival for %s travel", async travel_mode => {
  mocks.visit.travel_mode = travel_mode;
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Mark Done" }));
  const dialog = await screen.findByRole("dialog", { name: "Mark Visit Done" });
  expect(dialog).toHaveTextContent("Arrival is not recorded");
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Meeting completed" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm Done" }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
    status: "done", gps_latitude: 28.5, gps_longitude: 77.2, actual_address: "Actual GPS address", completion_accuracy_m: 12,
  }));
  expect(mocks.update.mock.calls[0][0]).not.toHaveProperty("check_in_at");
  expect(mocks.updateFilters[0]).toEqual(expect.arrayContaining([
    ["eq", "created_by", "employee"], ["eq", "visit_date", mocks.visit.visit_date], ["in", "status", ["planned", "in_progress"]],
  ]));
  expect(await screen.findByText("Arrival not recorded — completion only.")).toBeInTheDocument();
});

it.each([
  { created_by: "another-employee" },
  { visit_date: format(addDays(new Date(), 1), "yyyy-MM-dd") },
  { status: "done" },
])("rechecks the current owner/date/status before completion: %j", async change => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Mark Done" }));
  const dialog = await screen.findByRole("dialog", { name: "Mark Visit Done" });
  mocks.latest = { ...mocks.visit, ...change };
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Meeting completed" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm Done" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Only your own pending visits for today can be marked done."));
  expect(mocks.gps).not.toHaveBeenCalled();
  expect(mocks.update).not.toHaveBeenCalled();
});

it.each(["own", "pooled"])("does not claim completion succeeded if a concurrent change prevents saving for %s travel", async travel_mode => {
  mocks.visit.travel_mode = travel_mode;
  mocks.noSavedRows = true;
  mocks.hasConveyance = true;
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Mark Done" }));
  const dialog = await screen.findByRole("dialog", { name: "Mark Visit Done" });
  fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Meeting completed" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm Done" }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("Visit completion was not saved")));
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.distance).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("keeps another employee's planning controls available without exposing personal GPS punch buttons", async () => {
  open([{ ...mocks.visit, id: "other", created_by: "another-employee", address: "Other employee site" }]);
  expect((await screen.findAllByText("Other employee site")).length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: /Check In/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Mark Done" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Reschedule" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
});
