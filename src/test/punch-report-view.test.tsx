import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import Reports from "@/pages/Reports";

const mocks = vi.hoisted(() => ({
  records: {} as Record<string, any[]>, attendanceError: false, historyError: false,
  write: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ role: "admin", user: { id: "admin" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn() } }));
vi.mock("@/components/LeadershipVisitReports", () => ({ LeadershipVisitReports: () => null }));
vi.mock("@tanstack/react-query", () => ({ useQuery: ({ queryKey }: { queryKey: string[] }) => ({
  data: mocks.records[queryKey[0]] || [], isLoading: false, isFetching: false,
  error: queryKey[0] === "dsr-attendance" && mocks.attendanceError ? new Error("Unavailable") : null,
  isError: queryKey[0] === "dsr-punch-history" && mocks.historyError,
  refetch: mocks.refetch,
}) }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.attendanceError = false;
  mocks.historyError = false;
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const date = `${month}-04`;
  mocks.records = {
    "executives-list-reports": [{ user_id: "employee", full_name: "Mr. Employee <script>alert(1)</script>" }],
    "dsr-attendance": [
      { date, user_id: "employee", created_at: `${date}T03:30:00Z`, check_in_lat: 28.5, check_in_lng: 77.1, check_in_address: "Day start GPS office", check_in_accuracy_m: 5,
        ended_at: `${date}T13:30:00Z`, end_latitude: 28.6, end_longitude: 77.2, end_address: "Day end GPS address" },
      { date: `${month}-05`, user_id: "employee", created_at: `${month}-05T03:30:00Z`, check_in_lat: 28.5, check_in_lng: 77.1 },
    ],
    "dsr-visits": [
      { id: "done", created_by: "employee", visit_date: date, status: "done", visit_with_type: "client", client_id: "client", clients: { name: "Client <svg onload=alert(1)>" },
        address: "PLANNED ADDRESS", purpose: "Meeting <script>alert(2)</script>", remarks: '<img src=x onerror="alert(3)">', created_at: `${date}T03:20:00Z`, done_at: `${date}T06:30:00Z`,
        gps_latitude: 28.8, gps_longitude: 77.4, actual_address: 'Actual exit <img src=x onerror="alert(4)">', completion_accuracy_m: 8 },
      { id: "active", created_by: "employee", visit_date: date, status: "in_progress", visit_with_type: "client", client_id: "active-client", clients: { name: "Active client" },
        address: "PENDING PLAN ADDRESS", created_at: `${date}T03:20:00Z`, check_in_at: `${date}T04:15:00Z`, check_in_lat: 28.7, check_in_lng: 77.3, check_in_address: "Actual arrival GPS" },
    ],
    "dsr-punch-history": [{ id: "sample", user_id: "employee", timestamp: `${date}T04:10:00Z`, lat: 28.55, lng: 77.15 }],
  };
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, value: () => false });
  Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, value: vi.fn() });
  vi.spyOn(window, "open").mockReturnValue({ document: { write: mocks.write, close: vi.fn() }, focus: vi.fn(), print: vi.fn() } as any);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function openDsr() {
  render(<Reports />);
  fireEvent.click(screen.getByRole("button", { name: "Employee DSR" }));
  fireEvent.click(screen.getByRole("combobox", { name: "DSR Employee" }));
  fireEvent.click(await screen.findByRole("option", { name: "Employee <script>alert(1)</script>" }));
}

it("shows real punches from an in-progress visit, attendance-only dates and separate actual exit location, including safe print output", async () => {
  await openDsr();
  expect(screen.getByText(/First recorded visit check-in: 09:45/i)).toBeInTheDocument();
  expect(screen.getByText("Day Start → first visit check-in: 45 min")).toBeInTheDocument();
  expect(screen.getByText(/Recorded GPS sample · 09:40.*5 min before check-in/i)).toBeInTheDocument();
  expect(screen.getAllByText("Actual arrival GPS").length).toBeGreaterThan(0);
  expect(screen.getByText("No visit check-in recorded", { exact: false })).toBeInTheDocument();
  expect(screen.getByText("No completed visits in this day’s table. Recorded attendance and punches are shown above.")).toBeInTheDocument();
  const row = screen.getByText("PLANNED ADDRESS").closest("tr")!;
  const cells = within(row).getAllByRole("cell");
  expect(cells[2]).toHaveTextContent("PLANNED ADDRESS");
  expect(cells[5]).toHaveTextContent("GPS not recorded");
  expect(cells[5]).not.toHaveTextContent("PLANNED ADDRESS");
  expect(cells[6]).toHaveTextContent("Actual exit <img");
  expect(cells[6]).toHaveTextContent("GPS accuracy: ±8 m");
  fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
  const html = mocks.write.mock.calls[0][0];
  const printed = new DOMParser().parseFromString(html, "text/html");
  expect(printed.querySelectorAll("script, img, svg")).toHaveLength(0);
  expect(printed.body.textContent).toContain("Client <svg onload=alert(1)>");
  expect(printed.body.textContent).toContain('Meeting <script>alert(2)</script>');
  expect(printed.body.textContent).toContain('Actual exit <img src=x onerror="alert(4)">');
  expect(printed.body.textContent).toContain("No visit check-in recorded");
  expect(printed.querySelectorAll('a[href^="https://www.google.com/maps/search/"]').length).toBeGreaterThan(0);
});

it("reports a failed attendance query instead of flagging employees as missing punches", async () => {
  mocks.attendanceError = true;
  await openDsr();
  expect(screen.getByRole("alert")).toHaveTextContent("Attendance or visit punches could not be loaded");
  expect(screen.queryByText(/Day Start not recorded/)).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Print / Save PDF" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry punch records" }));
  expect(mocks.refetch).toHaveBeenCalledTimes(2);
});

it("labels missing GPS history as incomplete evidence in the screen and exported report", async () => {
  mocks.historyError = true;
  await openDsr();
  expect(screen.getByRole("alert")).toHaveTextContent("previous-location evidence may be incomplete");
  fireEvent.click(screen.getByRole("button", { name: "Print / Save PDF" }));
  expect(mocks.write.mock.calls[0][0]).toContain("GPS history could not be loaded; previous-location evidence may be incomplete");
});
