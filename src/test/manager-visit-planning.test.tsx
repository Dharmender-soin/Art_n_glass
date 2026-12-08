import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Clients from "@/pages/Clients";
import Partners from "@/pages/Partners";
import Visits from "@/pages/Visits";

const mocks = vi.hoisted(() => ({
  from: vi.fn(), insert: vi.fn(), ownerFilter: vi.fn(), success: vi.fn(), error: vi.fn(),
  failTable: "", waitForClients: null as Promise<void> | null,
  records: {} as Record<string, any[]>,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({
  user: { id: "manager", user_metadata: { full_name: "Manager" } },
  role: "manager", showroomIds: ["room-a", "room-b"], showroomId: "room-a", reportsTo: null,
}) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from, rpc: async () => ({ data: [], error: null }) } }));
vi.mock("@/hooks/useAssignableUsers", () => ({ useAssignableUsers: () => ({ data: [], isSuccess: true }) }));
vi.mock("@/hooks/usePurposes", () => ({ usePurposes: () => ({ data: [{ id: "meeting", purpose_name: "Meeting" }] }) }));
vi.mock("@/lib/notifications", () => ({ sendNotification: vi.fn() }));
vi.mock("@/components/WorkScopeSection", () => ({ default: () => null }));
vi.mock("@/components/VisitHistoryList", () => ({ default: () => null }));
vi.mock("@/components/TripMap", () => ({ TripMap: () => null }));
vi.mock("@react-google-maps/api", () => ({ useJsApiLoader: () => ({ isLoaded: false }), Autocomplete: ({ children }: any) => children }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

const queryClients: QueryClient[] = [];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.failTable = "";
  mocks.waitForClients = null;
  const records = [
    { id: "own", name: "Same Name", mobile: "+91 90000-00001", address: "Lake Road", city: "Delhi", created_by: "manager", secondary_owner_id: null },
    { id: "team", name: "Same Name", mobile: "9000000002", address: "Hill Road", city: "Gurgaon", created_by: "employee", secondary_owner_id: null },
    { id: "shared", name: "Shared Record", mobile: "9000000003", address: "Park Road", city: "Noida", created_by: "employee", secondary_owner_id: "manager" },
  ];
  mocks.records = {
    clients: records.map(row => ({ ...row, status: "new", architect_name: "Architect", created_at: "2026-12-01T08:00:00Z" })),
    partners: records.map(row => ({ ...row, type: "architect", company_name: "Design Office" })),
    profiles: [{ user_id: "manager", full_name: "Mr. Manager" }, { user_id: "employee", full_name: "Mr. Employee" }],
    user_roles: [{ user_id: "employee", showroom_id: "room-b", role: "executive" }],
    showrooms: [{ id: "room-a", name: "Gurgaon", city: "Gurgaon" }],
  };
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, value: () => false });
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, value: vi.fn() });
  mocks.from.mockImplementation((table: string) => {
    let rows = [...(mocks.records[table] || [])];
    let start = 0, end = 999;
    const result = async () => {
      if (table === "clients" && mocks.waitForClients) await mocks.waitForClients;
      return { data: rows.slice(start, end + 1), error: mocks.failTable === table ? { message: "Temporary query failure" } : null };
    };
    const chain = {
      select: () => chain, order: () => chain, not: () => chain, neq: () => chain, is: () => chain,
      eq: (key: string, value: unknown) => { rows = rows.filter(row => row[key] === value); return chain; },
      in: (key: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[key])); return chain; },
      or: (filter: string) => { mocks.ownerFilter(table, filter); return chain; },
      range: (from: number, to: number) => { start = from; end = to; return chain; },
      limit: (limit: number) => { end = limit - 1; return chain; },
      maybeSingle: async () => ({ data: null, error: null }),
      insert: async (value: unknown) => { mocks.insert(table, value); return { error: null }; },
      then: (resolve: (value: unknown) => unknown) => result().then(resolve),
    };
    return chain;
  });
});
afterEach(() => { cleanup(); queryClients.splice(0).forEach(client => client.clear()); });

function Location() { return <p data-testid="location">{useLocation().pathname}{useLocation().search}</p>; }
function open(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  queryClients.push(client);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><Location /><Routes>
    <Route path="/clients" element={<Clients />} /><Route path="/partners" element={<Partners />} /><Route path="/visits" element={<Visits />} />
  </Routes></MemoryRouter></QueryClientProvider>);
}

describe.each(["clients", "partners"])("Manager %s workspace", page => {
  it("finds records by address, city and a formatted mobile and separates primary/shared ownership", async () => {
    open(`/${page}`);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Plan Visit" })).toHaveLength(3));
    const search = screen.getByPlaceholderText("Search name, mobile, address or city...");
    for (const query of ["  LAKE ROAD ", "Delhi", "90000 00001"]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getAllByRole("link", { name: "Plan Visit" })).toHaveLength(1);
    }
    fireEvent.change(search, { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Record ownership"), { target: { value: "mine" } });
    expect(screen.getAllByRole("link", { name: "Plan Visit" })).toHaveLength(2);
    expect(screen.getByText("Shared Record")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Record ownership"), { target: { value: "team" } });
    expect(screen.getAllByRole("link", { name: "Plan Visit" })).toHaveLength(1);
    expect(screen.queryByText("Shared Record")).not.toBeInTheDocument();
    expect(mocks.ownerFilter).toHaveBeenCalledWith(page, expect.stringContaining("manager,employee"));
  });

  it("opens a linked visit from the card, prefills its address and saves under the manager", async () => {
    open(`/${page}`);
    const links = await screen.findAllByRole("link", { name: "Plan Visit" });
    fireEvent.click(links[0]);
    const dialog = await screen.findByRole("dialog", { name: "Plan Visit" });
    await waitFor(() => expect(within(dialog).getByPlaceholderText("Auto-filled from client/partner")).toHaveValue("Lake Road"));
    expect(mocks.insert).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Purpose" }));
    fireEvent.click(screen.getByRole("option", { name: "Meeting" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save Visit" }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Visit planned!"));
    expect(mocks.insert).toHaveBeenCalledExactlyOnceWith("visits", expect.objectContaining({
      created_by: "manager", address: "Lake Road", purpose_id: "meeting",
      visit_with_type: page === "clients" ? "client" : "partner",
      [page === "clients" ? "client_id" : "partner_id"]: "own",
    }));
  });

  it("shows a retry instead of an empty list when the team query fails", async () => {
    mocks.failTable = "user_roles";
    open(`/${page}`);
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByText(/No (clients|partners) found/)).not.toBeInTheDocument();
    mocks.failTable = "";
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Plan Visit" })).toHaveLength(3));
  });
});

it("searches the planning picker by mobile, shows owner/address and resets search when changing type", async () => {
  open("/visits?action=new");
  const dialog = await screen.findByRole("dialog", { name: "Plan Visit" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Select client" }));
  const search = within(dialog).getByRole("textbox", { name: "Search visit destination" });
  fireEvent.change(search, { target: { value: "90000 00002" } });
  expect(await within(dialog).findByRole("button", { name: /Same Name Hill Road, Gurgaon 9000000002 Owner · Employee/ })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("combobox", { name: "Visit With" }));
  fireEvent.click(screen.getByRole("option", { name: "Partner" }));
  fireEvent.click(within(dialog).getByRole("button", { name: "Select partner" }));
  expect(within(dialog).getByRole("textbox", { name: "Search visit destination" })).toHaveValue("");
  fireEvent.change(within(dialog).getByLabelText("Record ownership"), { target: { value: "mine" } });
  await waitFor(() => expect(within(dialog).getAllByRole("button", { name: /Owner ·/ })).toHaveLength(2));
  fireEvent.change(within(dialog).getByLabelText("Record ownership"), { target: { value: "team" } });
  expect(within(dialog).getAllByRole("button", { name: /Owner ·/ })).toHaveLength(1);
});

it("waits for a direct-link record before allowing save and retains unrelated URL parameters", async () => {
  let release: () => void;
  mocks.waitForClients = new Promise<void>(resolve => { release = resolve; });
  open("/visits?visit_with_type=client&client_id=own&keep=1");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Save Visit" })).toBeDisabled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Select client" }));
  expect(within(dialog).getByRole("status")).toHaveTextContent("Loading destinations");
  expect(within(dialog).queryByText("No results found")).not.toBeInTheDocument();
  release!();
  await waitFor(() => expect(within(dialog).getByPlaceholderText("Auto-filled from client/partner")).toHaveValue("Lake Road"));
  expect(screen.getByTestId("location")).toHaveTextContent("/visits?keep=1");
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("retains a failed direct-link selection for retry and prevents saving it as an unlinked visit", async () => {
  mocks.failTable = "clients";
  open("/visits?visit_with_type=client&client_id=own");
  const dialog = await screen.findByRole("dialog");
  const retry = await within(dialog).findByRole("button", { name: "Retry" });
  expect(within(dialog).getByRole("button", { name: "Save Visit" })).toBeDisabled();
  mocks.failTable = "";
  fireEvent.click(retry);
  await waitFor(() => expect(within(dialog).getByPlaceholderText("Auto-filled from client/partner")).toHaveValue("Lake Road"));
});

it("rejects an unavailable record from a direct link without creating a visit", async () => {
  open("/visits?visit_with_type=client&client_id=unavailable");
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByRole("alert")).toHaveTextContent("no longer available");
  expect(within(dialog).getByRole("button", { name: "Save Visit" })).toBeDisabled();
  expect(mocks.insert).not.toHaveBeenCalled();
});
