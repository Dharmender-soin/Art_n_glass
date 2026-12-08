import { employeeName } from "@/lib/employeeDisplay";
import { dsrActivityDate, dsrRows, dsrPlanTotals } from "@/lib/dsrReport";
import { progressLabels } from "@/components/WosProgress";
import { LeadershipVisitReports } from "@/components/LeadershipVisitReports";
import { visitDisplayName, isCountedVisit } from "@/lib/visitDisplay";
import React, { useState, useMemo, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { format, parseISO, startOfMonth, getDaysInMonth, eachDayOfInterval, startOfMonth as som, endOfMonth, subDays } from "date-fns";
import { CalendarCheck, Users, Building2, CheckCircle, Clock, Package, Filter, ArrowUpRight, Download, Navigation, FileText, Printer, ChevronDown } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { motion, AnimatePresence } from "framer-motion";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { Database } from "@/integrations/supabase/types";
import { fetchAllRows } from "@/lib/fetchAllRows";
import {
  buildPunchDays, attendanceStartLocation, attendanceEndLocation, visitInLocation, visitOutLocation,
  punchTime, punchGap, punchLocationHtml, escapePunchHtml,
  type PunchAttendance, type PunchHistory, type PunchVisit, type RecordedLocation, type PunchDay,
} from "@/lib/punchReport";

type VisitWithRelations = Database["public"]["Tables"]["visits"]["Row"] & PunchVisit & {
  clients: { name: string; address?: string | null } | null;
  partners: { name: string; address?: string | null } | null;
};

type WorkScopeItemWithJoins = Database["public"]["Tables"]["work_scope_items"]["Row"] & {
  master_work_types: { type_of_work: string; sub_work: string | null } | null;
  clients: { name: string } | null;
};

const MONTHS = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December"
];
const safeFormatTime = (str: string | null | undefined, fmtStr: string = "hh:mm a"): string => {
  if (!str) return "—";
  try {
    const d = parseISO(str);
    return isNaN(d.getTime()) ? "—" : format(d, fmtStr);
  } catch {
    return "—";
  }
};

const safeFormatDate = (str: string | null | undefined, fmtStr: string = "dd MMM yyyy"): string => {
  if (!str) return "—";
  try {
    const d = parseISO(str);
    return isNaN(d.getTime()) ? "—" : format(d, fmtStr);
  } catch {
    return "—";
  }
};

function PunchLocationView({ location }: { location: RecordedLocation }) {
  return <div className="text-xs font-normal text-muted-foreground whitespace-normal break-words space-y-0.5">
    <p>{location.address}</p>
    {location.mapUrl && <p>{location.address !== location.coordinates && <span>GPS: {location.coordinates} · </span>}<a href={location.mapUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">Map</a></p>}
    {location.accuracyM !== null && <p>GPS accuracy: ±{Math.round(location.accuracyM)} m</p>}
  </div>;
}

function PunchDayEvidence({ day, visits }: { day: PunchDay; visits: VisitWithRelations[] }) {
  const previous = day.previousLocation;
  const punches = day.events.filter(event => event.kind !== "gps_sample");
  const samples = day.events.length - punches.length;
  return <div className="space-y-3 pt-2 text-xs">
    <div className="grid gap-3 sm:grid-cols-2">
      <div><p className="font-semibold">Day Start: {punchTime(day.attendance?.created_at)} IST</p><PunchLocationView location={attendanceStartLocation(day.attendance)} /></div>
      <div><p className="font-semibold">Day End: {punchTime(day.attendance?.ended_at)} IST</p><PunchLocationView location={attendanceEndLocation(day.attendance)} /></div>
      <div><p className="font-semibold">First recorded visit check-in: {punchTime(day.firstVisitIn?.time)} IST</p>
        {day.firstVisitIn && <PunchLocationView location={day.firstVisitIn.location} />}
        <p className="mt-1">Day Start → first visit check-in: {punchGap(day.startToFirstMinutes)}</p>
      </div>
      <div><p className="font-semibold">Previous known location before first visit check-in</p>
        {previous ? <><p>{previous.event.label} · {punchTime(previous.event.time)} IST · {punchGap(previous.ageMinutes)} before check-in</p><PunchLocationView location={previous.event.location} /><p className="mt-1 text-muted-foreground">Activity between these recorded points is not established.</p></>
          : <p className="text-muted-foreground">No earlier recorded location available{day.firstVisitIn ? "." : ": visit check-in is missing."}</p>}
      </div>
    </div>
    {day.flags.length > 0 && <p className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-800 dark:text-amber-300">{day.flags.join(" · ")}</p>}
    <details className="rounded border border-border bg-background/50 p-2">
      <summary className="cursor-pointer font-medium">Recorded punches ({punches.length}) · duty GPS samples ({samples})</summary>
      <p className="my-2 text-muted-foreground">Recorded points only; missing intervals do not establish location, work or inactivity. GPS history is limited to the recorded duty window.</p>
      <ol className="space-y-2">
        {punches.map(event => <li key={event.key} className="border-l-2 border-primary/30 pl-2">
          <p className="font-medium">{event.label} · {punchTime(event.time)} IST{event.visitId && ` · ${visitDisplayName(visits.find(visit => visit.id === event.visitId) || {})}`}</p>
          <PunchLocationView location={event.location} />
        </li>)}
      </ol>
    </details>
  </div>;
}

class ReportsErrorBoundary extends React.Component<{ children: React.ReactNode }, { hasError: boolean; error: string }> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: "" };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error: error?.message || "Render Error" };
  }
  componentDidCatch(error: Error, errorInfo: any) {
    console.error("Reports Error:", error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 text-center bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl my-4">
          <p className="text-sm font-bold text-rose-600 dark:text-rose-400">Something went wrong loading DSR Reports.</p>
          <p className="text-xs text-rose-500 mt-1">{this.state.error}</p>
          <button onClick={() => this.setState({ hasError: false })} className="mt-3 px-3 py-1 bg-rose-600 text-white rounded text-xs font-bold">
            Retry Loading
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const Reports = () => {
  const { role, user } = useAuth();
  const [activeTab, setActiveTab] = useState<"overview" | "dsr" | "leadership">("overview");
  const [dateFrom, setDateFrom] = useState(format(startOfMonth(new Date()), "yyyy-MM-dd"));
  const [dateTo, setDateTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [filterExecutive, setFilterExecutive] = useState<string>("all");
  const initialEvrExecutive = new URLSearchParams(window.location.search).get("executive") || (role === "executive" ? user?.id || "all" : "all");
  const [evrExecutive, setEvrExecutive] = useState<string>(initialEvrExecutive);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const period = params.get("period");
    if (params.get("report") !== "evr") return;
    const today = new Date();
    if (period === "weekly") setDateFrom(format(subDays(today, 6), "yyyy-MM-dd"));
    if (period === "15_days") setDateFrom(format(subDays(today, 14), "yyyy-MM-dd"));
    if (period === "monthly") setDateFrom(format(startOfMonth(today), "yyyy-MM-dd"));
    setDateTo(format(today, "yyyy-MM-dd"));
  }, []);

  // DSR Tab state
  const [dsrEmployee, setDsrEmployee] = useState<string>("");
  const [dsrMonth, setDsrMonth] = useState<number>(new Date().getMonth());
  const [dsrYear, setDsrYear] = useState<number>(new Date().getFullYear());
  type DsrFilterMode = "weekly" | "15_days" | "this_month" | "custom";
  const [dsrFilterMode, setDsrFilterMode] = useState<DsrFilterMode>("this_month");
  const [dsrCustomFrom, setDsrCustomFrom] = useState<string>(format(startOfMonth(new Date()), "yyyy-MM-dd"));
  const [dsrCustomTo, setDsrCustomTo] = useState<string>(format(new Date(), "yyyy-MM-dd"));
  const [isReportDialogOpen, setIsReportDialogOpen] = useState(false);
  const [dsrIncludePlanned, setDsrIncludePlanned] = useState(false);

  // Fetch WON & LOST clients for Report Dialog
  const { data: reportClients = [] } = useQuery({
    queryKey: ["report-clients-won-lost"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clients")
        .select("id, name, status, created_at, phone")
        .in("status", ["converted", "lost"])
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data || [];
    },
  });

  const { data: visits = [], isLoading: isLoadingVisits } = useQuery({
    queryKey: ["report-visits", dateFrom, dateTo],
    queryFn: async () => {
      return fetchAllRows<VisitWithRelations>((from, to) => supabase
        .from("visits")
        .select("*, clients(name), partners(name)")
        .gte("visit_date", dateFrom)
        .lte("visit_date", dateTo)
        .order("visit_date", { ascending: false })
        .range(from, to) as any);
    },
  });

  // Work scope report for managers/admins
  const isManager = role === "admin" || role === "manager" || role === "md" || role === "accountant";

  const { data: workScopeItems = [], isLoading: isLoadingWork } = useQuery({
    queryKey: ["report-work-scope", dateFrom, dateTo],
    enabled: isManager,
    queryFn: async () => {
      return fetchAllRows<WorkScopeItemWithJoins>((from, to) => supabase
        .from("work_scope_items")
        .select("*, master_work_types(type_of_work, sub_work), clients(name)")
        .gte("created_at", dateFrom)
        .lte("created_at", dateTo + "T23:59:59")
        .order("created_at", { ascending: false })
        .range(from, to) as any);
    },
  });

  const planned = visits.filter((v) => v.status === "planned").length;
  const done = visits.filter((v) => v.status === "done").length;
  const uniqueClients = new Set(visits.filter((v) => v.client_id).map((v) => v.client_id)).size;
  const uniquePartners = new Set(visits.filter((v) => v.partner_id).map((v) => v.partner_id)).size;

  const totalWorkAmount = workScopeItems.reduce((sum, i) => sum + (i.amount_in_lac || 0), 0);
  const verifiedWorkAmount = workScopeItems.filter((i) => i.is_verified).reduce((sum, i) => sum + (i.amount_in_lac || 0), 0);
  const verifiedCount = workScopeItems.filter((i) => i.is_verified).length;

  const { data: conveyanceRecords = [] } = useQuery({
    queryKey: ["report-conveyance", dateFrom, dateTo],
    enabled: isManager,
    queryFn: async () => {
      return fetchAllRows<any>((from, to) => supabase
        .from("conveyance_records")
        .select("*")
        .gte("date", dateFrom)
        .lte("date", dateTo)
        .order("date", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to) as any);
    },
  });

  const totalConveyanceAmount = conveyanceRecords.reduce((sum, r) => sum + (r.amount || 0), 0);

  // Fetch all executives for the filter dropdown
  const { data: executivesList = [] } = useQuery({
    queryKey: ["executives-list-reports"],
    enabled: isManager,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .order("full_name");
      if (error) throw error;
      return (data || []) as { user_id: string; full_name: string }[];
    },
  });

  // DSR — fetch visits for selected employee + month/range
  const { dsrFrom, dsrTo } = useMemo(() => {
    const today = new Date();
    if (dsrFilterMode === "weekly") {
      const from = format(subDays(today, 6), "yyyy-MM-dd");
      const to = format(today, "yyyy-MM-dd");
      return { dsrFrom: from, dsrTo: to };
    }
    if (dsrFilterMode === "15_days") {
      const from = format(subDays(today, 14), "yyyy-MM-dd");
      const to = format(today, "yyyy-MM-dd");
      return { dsrFrom: from, dsrTo: to };
    }
    if (dsrFilterMode === "custom") {
      return { dsrFrom: dsrCustomFrom, dsrTo: dsrCustomTo };
    }
    // Default: 'this_month'
    const from = `${dsrYear}-${String(dsrMonth + 1).padStart(2, "0")}-01`;
    const to = `${dsrYear}-${String(dsrMonth + 1).padStart(2, "0")}-${String(getDaysInMonth(new Date(dsrYear, dsrMonth))).padStart(2, "0")}`;
    return { dsrFrom: from, dsrTo: to };
  }, [dsrFilterMode, dsrMonth, dsrYear, dsrCustomFrom, dsrCustomTo]);

  const { data: dsrSourceVisits = [], isLoading: dsrLoading, error: dsrVisitsError, refetch: refetchDsrVisits } = useQuery({
    queryKey: ["dsr-visits", user?.id, dsrEmployee, dsrFrom, dsrTo],
    enabled: isManager && !!dsrEmployee,
    queryFn: async () => {
      return fetchAllRows<VisitWithRelations>((from, to) => supabase
        .from("visits")
        .select("*, clients(name, address), partners(name, address)")
        .eq("created_by", dsrEmployee)
        .or(`and(visit_date.gte.${dsrFrom},visit_date.lte.${dsrTo}),and(done_at.gte.${dsrFrom}T00:00:00+05:30,done_at.lt.${new Date(Date.parse(dsrTo+'T00:00:00+05:30')+86400000).toISOString()}),and(check_in_at.gte.${dsrFrom}T00:00:00+05:30,check_in_at.lt.${new Date(Date.parse(dsrTo+'T00:00:00+05:30')+86400000).toISOString()})`)
        .order("visit_date", { ascending: true })
        .order("created_at", { ascending: true })
        .range(from, to) as any);
    },
  });

  const dsrVisits = useMemo(()=>dsrRows(dsrSourceVisits,dsrFrom,dsrTo,dsrIncludePlanned),[dsrSourceVisits,dsrFrom,dsrTo,dsrIncludePlanned]);
  const {data: dsrAttendance = [], isLoading: dsrAttendanceLoading, error: dsrAttendanceError, refetch: refetchDsrAttendance} = useQuery({
    queryKey:['dsr-attendance',user?.id,dsrEmployee,dsrFrom,dsrTo],enabled:isManager&&!!dsrEmployee,
    queryFn:()=>fetchAllRows<PunchAttendance>((from,to)=>supabase.from('daily_attendance').select('*').eq('user_id',dsrEmployee).gte('date',dsrFrom).lte('date',dsrTo).order('date').range(from,to) as any)});
  const dsrHistoryQuery = useQuery({
    queryKey: ['dsr-punch-history', user?.id, dsrEmployee, dsrFrom, dsrTo],
    enabled: isManager && !!dsrEmployee && activeTab === 'dsr',
    queryFn: () => fetchAllRows<PunchHistory>((from, to) => supabase.from('location_history').select('*')
      .eq('user_id', dsrEmployee).gte('timestamp', `${dsrFrom}T00:00:00+05:30`)
      .lt('timestamp', new Date(Date.parse(`${dsrTo}T00:00:00+05:30`) + 86400000).toISOString())
      .order('timestamp').order('id').range(from, to) as any),
  });
  const dsrEmployeeName = employeeName(executivesList.find(e => e.user_id === dsrEmployee)?.full_name) || "";
  const dsrPunchDays = useMemo(() => buildPunchDays({ employeeId: dsrEmployee, visibleVisits: dsrVisits,
    sourceVisits: dsrSourceVisits, attendance: dsrAttendance, history: dsrHistoryQuery.data || [], from: dsrFrom, to: dsrTo }),
    [dsrEmployee, dsrVisits, dsrSourceVisits, dsrAttendance, dsrHistoryQuery.data, dsrFrom, dsrTo]);
  const dsrPunchMap = new Map(dsrPunchDays.map(day => [day.date, day]));

  // Group DSR visits by date
  const dsrByDate = useMemo(() => {
    const map = new Map<string, typeof dsrVisits>(dsrPunchDays.map(day => [day.date, []]));
    dsrVisits.forEach(v => {
      const d = dsrActivityDate(v);
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(v);
    });
    return new Map([...map.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }, [dsrVisits, dsrPunchDays]);

  const {planned:dsrTotalPlanned,done:dsrTotalDone,rate:dsrSuccessRate}=dsrPlanTotals(dsrSourceVisits,dsrFrom,dsrTo);

  const printDSR = () => {
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) return;

    const monthLabel = dsrFilterMode === "weekly" ? "LAST 7 DAYS"
                     : dsrFilterMode === "15_days" ? "LAST 15 DAYS"
                     : dsrFilterMode === "custom" ? `${format(parseISO(dsrFrom), "dd-MMM-yyyy")} TO ${format(parseISO(dsrTo), "dd-MMM-yyyy")}`
                     : `${MONTHS[dsrMonth].toUpperCase()} ${dsrYear}`;
    const generatedAt = format(new Date(), "dd-MMM-yyyy, hh:mm a");
    const esc = escapePunchHtml;

    const daysHtml = Array.from(dsrByDate.entries()).map(([date, dayVisits]) => {
      const plannedCount = dsrSourceVisits.filter(v=>v.visit_date===date&&isCountedVisit(v)).length;
      const doneCount = dayVisits.filter((v: VisitWithRelations) => v.status === "done").length;
      const dateLabel = format(parseISO(date), "EEEE, dd MMM yyyy");
      const punchDay = dsrPunchMap.get(date)!;

      const dayKm = conveyanceRecords
        .filter((r) => r.user_id === dsrEmployee && r.date === date)
        .reduce((sum, r) => sum + (Number(r.distance_km) || 0), 0);

      const rowsHtml = dayVisits.map((v: VisitWithRelations, idx: number) => {
        const name = visitDisplayName(v);
        const addr = v.address || v.clients?.address || v.partners?.address || "\u2014";
        const purpose = v.purpose || "\u2014";
        const remarks = v.remarks || "\u2014";
        const type = v.visit_with_type || "solo";
        const planningDate = v.created_at ? format(parseISO(v.created_at), "dd-MMM-yyyy") : format(parseISO(v.visit_date), "dd-MMM-yyyy");
        const statusColor = v.status === "done" ? "#16a34a" : v.status === "cancelled" ? "#dc2626" : "#d97706";
        const statusLabel = v.status === "done" ? "\u2713 Done" : v.status === "cancelled" ? "\u2717 Cancelled" : v.status === "in_progress" ? "In Progress" : "\u23f3 Planned";
        return `<tr style="border-bottom:1px solid #e5e7eb;">
          <td style="padding:5px 7px;border:1px solid #e5e7eb;color:#888;font-size:10px;">${idx + 1}</td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;color:#374151;white-space:nowrap;">${esc(planningDate)}</td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;"><strong style="font-size:11px;">${esc(name)}</strong><br/><span style="font-size:9px;color:#888;text-transform:capitalize;">${esc(type)}</span></td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;color:#555;">${esc(addr)}</td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;">${esc(purpose)}</td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;"><span style="font-size:10px;font-weight:bold;color:${statusColor};">${statusLabel}</span></td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;">
            <strong>${esc(punchTime(v.check_in_at))} IST</strong><br/>${punchLocationHtml(visitInLocation(v))}
          </td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;">
            ${v.status === 'done' ? `<strong>${esc(punchTime(v.done_at))} IST</strong><br/>${punchLocationHtml(visitOutLocation(v))}` : 'Not completed'}
          </td>
          <td style="padding:5px 7px;border:1px solid #e5e7eb;font-size:10px;color:#555;">${esc(remarks)}</td>
        </tr>`;
      }).join("");

      // Day-level start/end time
      const dayStartTime = punchTime(punchDay.attendance?.created_at);
      const dayEndTime = punchTime(punchDay.attendance?.ended_at);
      const previous = punchDay.previousLocation;

      return `<div style="border:1px solid #d1d5db;margin-bottom:12px;page-break-inside:avoid;">
        <div style="background:#f3f4f6;padding:7px 12px;border-bottom:1px solid #d1d5db;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div><strong style="font-size:12px;">${esc(dateLabel)}</strong><span style="font-size:10px;color:#6b7280;margin-left:8px;">${plannedCount} planned \u2022 ${doneCount} done</span></div>
            <div style="text-align:right;">
              <span style="font-size:10px;font-weight:bold;color:#16a34a;margin-right:10px;">${doneCount} completed</span>
              <span style="font-size:10px;font-weight:bold;color:#2563eb;background:#dbeafe;padding:2px 6px;border-radius:4px;">🚗 ${dayKm.toFixed(1)} KM</span>
            </div>
          </div>
          <div style="margin-top:6px;font-size:10px;color:#374151;display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div><strong>Day Start: ${esc(dayStartTime)} IST</strong><br/>${punchLocationHtml(attendanceStartLocation(punchDay.attendance))}</div>
            <div><strong>Day End: ${esc(dayEndTime)} IST</strong><br/>${punchLocationHtml(attendanceEndLocation(punchDay.attendance))}</div>
            <div><strong>First recorded visit check-in: ${esc(punchTime(punchDay.firstVisitIn?.time))} IST</strong><br/>
              ${punchDay.firstVisitIn ? punchLocationHtml(punchDay.firstVisitIn.location) + '<br/>' : ''}Day Start → first visit check-in: ${esc(punchGap(punchDay.startToFirstMinutes))}</div>
            <div><strong>Previous known location before first visit check-in</strong><br/>
              ${previous ? `${esc(previous.event.label)} · ${esc(punchTime(previous.event.time))} IST · ${esc(punchGap(previous.ageMinutes))} before check-in<br/>${punchLocationHtml(previous.event.location)}<br/>Activity between these recorded points is not established.` : 'No earlier recorded location available.'}</div>
          </div>
          ${punchDay.flags.length ? `<p style="font-size:10px;color:#92400e;">${esc(punchDay.flags.join(' · '))}</p>` : ''}
          <p style="font-size:9px;color:#6b7280;">Recorded duty GPS samples: ${punchDay.events.filter(event => event.kind === 'gps_sample').length}. Recorded points do not establish activity between samples.</p>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:11px;">
          <thead><tr style="background:#f9fafb;">
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;width:28px;">#</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Planning Date</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Customer / Partner</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Planned Address</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Purpose</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Status</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Visit In · Actual Location</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Visit Out / Completed · Actual Location</th>
            <th style="padding:5px 7px;border:1px solid #e5e7eb;text-align:left;font-size:10px;">Remarks</th>
          </tr></thead>
          <tbody>${rowsHtml || '<tr><td colspan="9" style="padding:10px;">No completed visits in this day’s table. Recorded attendance and punches are shown above.</td></tr>'}</tbody>
        </table>
      </div>`;
    }).join("");

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/>
    <title>DSR \u2014 ${esc(dsrEmployeeName)} \u2014 ${esc(monthLabel)}</title>
    <style>*{box-sizing:border-box;}body{font-family:Arial,sans-serif;margin:0;padding:18px 20px;color:#111;background:#fff;}table{table-layout:fixed;}th,td{overflow-wrap:anywhere;word-break:normal;}a{color:#1d4ed8;}@media print{body{padding:0;}@page{size:A4 landscape;margin:10mm;}}</style>
    </head><body>
    <div style="text-align:center;border-bottom:2px solid #222;padding-bottom:10px;margin-bottom:18px;">
      <h1 style="margin:0;font-size:18px;font-weight:bold;">DAILY VISIT REPORT \u2014 ${esc(monthLabel)}</h1>
      <p style="margin:4px 0 0;font-size:11px;"><strong>Employee:</strong> ${esc(dsrEmployeeName)} &nbsp;|&nbsp; <strong>Generated:</strong> ${esc(generatedAt)}</p>
      <p style="margin:3px 0 0;font-size:11px;">Planned: <strong>${dsrTotalPlanned}</strong> &nbsp;|&nbsp; Done: <strong>${dsrTotalDone}</strong> &nbsp;|&nbsp; Plan Completion: <strong>${dsrSuccessRate}%</strong></p>
    </div>
    <p style="font-size:10px;">Punch times are IST. Planned addresses are separate from recorded GPS locations. Missing punches and unrecorded intervals do not establish arrival, work or inactivity.</p>
    ${dsrHistoryQuery.isError ? '<p style="font-size:10px;color:#92400e;">GPS history could not be loaded; previous-location evidence may be incomplete.</p>' : ''}
    ${daysHtml}
    </body></html>`;

    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => { win.print(); }, 400);
  };


  // Filtered conveyance records
  const filteredConveyance = filterExecutive === "all"
    ? conveyanceRecords
    : conveyanceRecords.filter((r) => r.user_id === filterExecutive);

  const filteredTotalKm = filteredConveyance.reduce((s, r) => s + (r.distance_km || 0), 0);
  const filteredTotalAmount = filteredConveyance.reduce((s, r) => s + (r.amount || 0), 0);

  // Executive summary map (for the per-person breakdown)
  const execSummaryMap = new Map<string, { name: string; km: number; amount: number; trips: number }>();
  conveyanceRecords.forEach((r) => {
    const matchedExec = executivesList.find(e => e.user_id === r.user_id);
    const name = matchedExec ? employeeName(matchedExec.full_name) : "Unknown";
    const existing = execSummaryMap.get(r.user_id);
    if (existing) {
      existing.km += (r.distance_km || 0);
      existing.amount += (r.amount || 0);
      existing.trips += 1;
    } else {
      execSummaryMap.set(r.user_id, { name, km: r.distance_km || 0, amount: r.amount || 0, trips: 1 });
    }
  });
  const execSummaryList = Array.from(execSummaryMap.values()).sort((a, b) => b.amount - a.amount);

  // EVR Reports Processing
  const evrVisits = evrExecutive === "all" ? visits : visits.filter((visit) => visit.created_by === evrExecutive);
  const processVisits = (type: 'partner' | 'client') => {
    const map = new Map<string, { name: string; address: string; count: number }>();
    evrVisits.filter((v) => type === 'partner' ? v.partner_id : v.client_id).forEach((v) => {
      const id = type === 'partner' ? v.partner_id : v.client_id;
      const split = type === 'partner' ? v.partners : v.clients;
      if (!id || !split) return;

      const existing = map.get(id);
      if (existing) {
        existing.count++;
      } else {
        map.set(id, {
          name: split.name,
          address: v.address || "—",
          count: 1,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  };

  const locationVisitList = Object.values(evrVisits.filter(v => !v.client_id && !v.partner_id).reduce((groups, visit) => {
    const key = visit.showroom_id || visit.visit_with_type + ':' + (visit.address || visit.id);
    groups[key] ||= { name: visitDisplayName(visit), address: visit.address || '—', count: 0 };
    groups[key].count++;
    return groups;
  }, {} as Record<string, { name: string; address: string; count: number }>));
  const partnerVisitList = processVisits('partner');
  const clientVisitList = processVisits('client');
  const evrExecutiveName = evrExecutive === "all"
    ? "All Executives"
    : employeeName(executivesList.find((item) => item.user_id === evrExecutive)?.full_name) || (role === "executive" ? "My" : "Executive");

  const applyEvrRange = (range: "weekly" | "15_days" | "monthly") => {
    const today = new Date();
    setDateTo(format(today, "yyyy-MM-dd"));
    setDateFrom(range === "weekly"
      ? format(subDays(today, 6), "yyyy-MM-dd")
      : range === "15_days"
        ? format(subDays(today, 14), "yyyy-MM-dd")
        : format(startOfMonth(today), "yyyy-MM-dd"));
  };

  const printEVR = () => {
    const win = window.open("", "_blank", "width=900,height=700");
    if (!win) return;
    const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[char] || char));
    const rows = (title: string, data: { name: string; address: string; count: number }[]) => `
      <h2>${title}</h2>
      <table><thead><tr><th>#</th><th>Name</th><th>Address</th><th>Visits</th></tr></thead><tbody>
      ${data.map((item, index) => `<tr><td>${index + 1}</td><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.address || "—")}</td><td>${item.count}</td></tr>`).join("") || '<tr><td colspan="4">No visits found</td></tr>'}
      </tbody></table>`;
    win.document.write(`<!doctype html><html><head><title>EVR - ${evrExecutiveName}</title><style>
      body{font-family:Arial,sans-serif;color:#111;padding:18px}h1{text-align:center;font-size:20px;margin:0}p{text-align:center;color:#555;font-size:11px;margin:6px 0 18px}h2{font-size:14px;margin:18px 0 6px}table{width:100%;border-collapse:collapse;font-size:11px}th,td{border:1px solid #d1d5db;padding:6px;text-align:left}th{background:#f3f4f6}@page{margin:10mm}
    </style></head><body><h1>EXECUTIVE VISIT REPORT</h1><p><strong>${escapeHtml(evrExecutiveName)}</strong> | ${escapeHtml(dateFrom)} to ${escapeHtml(dateTo)} | ${evrVisits.length} total visits</p>${rows("Partner Visits", partnerVisitList)}${rows("Client Visits", clientVisitList)}${rows("Showroom / Other Location Visits", locationVisitList)}</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 350);
  };

  const exportToCSV = (data: { name: string; address: string; count: number }[], filename: string, isPartner: boolean) => {
    const headers = [isPartner ? "Partner Name" : "Client Name", "Address", "Visit Count"];
    const csvContent = [
      headers.join(","),
      ...data.map(row => `"${(row.name || '').replace(/"/g, '""')}","${(row.address || '').replace(/"/g, '""')}",${row.count}`)
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `${filename}_${format(new Date(), "yyyy-MM-dd")}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.1 }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    show: { opacity: 1, y: 0 }
  };

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="space-y-8 pb-20"
    >
      {/* Page Header - hidden on print */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 print:hidden">
        <div className="space-y-1 hidden md:block">
          <motion.h1
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            className="text-2xl md:text-3xl font-bold tracking-tight bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent"
          >
            Reports & Analytics
          </motion.h1>
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2 }}
            className="text-sm text-muted-foreground"
          >
            Comprehensive overview of performance and activities
          </motion.p>
        </div>
        <Button
          onClick={() => setIsReportDialogOpen(true)}
          className="w-full md:w-auto gap-2 bg-gradient-to-r from-emerald-600 via-teal-600 to-indigo-600 text-white font-bold shadow-lg hover:brightness-110"
        >
          <FileText className="h-4 w-4" /> Open Report Summary Dialog 📊
        </Button>
      </div>

      {/* Tabs - hidden on print */}
      {(isManager || role === "tl") && (
        <div className="flex flex-wrap gap-1 bg-muted/40 p-1 rounded-xl border border-border/50 w-fit print:hidden">
          <button
            onClick={() => setActiveTab("overview")}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 flex items-center gap-2 ${
              activeTab === "overview"
                ? "bg-background shadow-sm text-foreground border border-border/60"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <BarChart3Icon className="h-4 w-4" />
            Overview
          </button>
          {isManager && <button
            onClick={() => setActiveTab("dsr")}
            className={`px-5 py-2 rounded-lg text-sm font-semibold transition-all duration-200 flex items-center gap-2 ${
              activeTab === "dsr"
                ? "bg-background shadow-sm text-foreground border border-border/60"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FileText className="h-4 w-4" />
            Employee DSR
          </button>}
          {["admin", "md", "manager", "tl"].includes(role || "") && <button onClick={() => setActiveTab("leadership")} className={`px-5 py-2 rounded-lg text-sm font-semibold ${activeTab === "leadership" ? "bg-background shadow-sm" : "text-muted-foreground"}`}>TL &amp; Manager Reports</button>}
        </div>
      )}

      {activeTab === "leadership" && ["admin", "md", "manager", "tl"].includes(role || "") && <LeadershipVisitReports />}

      {/* ───────── DSR TAB ───────── */}
      {activeTab === "dsr" && isManager && (
        <AnimatePresence mode="wait">
          <motion.div
            key="dsr-tab"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="space-y-6"
          >
            {/* DSR Filters - hidden on print */}
            <Card className="border-none shadow-sm print:hidden">
              <CardContent className="p-4">
                <div className="flex flex-wrap gap-4 items-end">
                  <div className="space-y-1.5">
                    <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">Employee</Label>
                    <Select value={dsrEmployee} onValueChange={setDsrEmployee}>
                      <SelectTrigger aria-label="DSR Employee" className="w-[200px] h-9">
                        <SelectValue placeholder="Select Employee" />
                      </SelectTrigger>
                      <SelectContent>
                        {executivesList.map(e => (
                          <SelectItem key={e.user_id} value={e.user_id}>{employeeName(e.full_name)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">Range Mode</Label>
                    <Select value={dsrFilterMode} onValueChange={(v) => setDsrFilterMode(v as DsrFilterMode)}>
                      <SelectTrigger className="w-[180px] h-9">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="this_month">This Month</SelectItem>
                        <SelectItem value="weekly">Weekly (Last 7 Days)</SelectItem>
                        <SelectItem value="15_days">Last 15 Days</SelectItem>
                        <SelectItem value="custom">Custom Range</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {dsrFilterMode === "this_month" && (
                    <>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">Month</Label>
                        <Select value={String(dsrMonth)} onValueChange={v => setDsrMonth(Number(v))}>
                          <SelectTrigger className="w-[140px] h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {MONTHS.map((m, i) => <SelectItem key={i} value={String(i)}>{m}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">Year</Label>
                        <Select value={String(dsrYear)} onValueChange={v => setDsrYear(Number(v))}>
                          <SelectTrigger className="w-[100px] h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {[2024,2025,2026,2027].map(y => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                    </>
                  )}
                  {dsrFilterMode === "custom" && (
                    <>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">From Date</Label>
                        <Input type="date" value={dsrCustomFrom} onChange={(e) => setDsrCustomFrom(e.target.value)} className="w-[150px] h-9 bg-background" />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">To Date</Label>
                        <Input type="date" value={dsrCustomTo} onChange={(e) => setDsrCustomTo(e.target.value)} className="w-[150px] h-9 bg-background" />
                      </div>
                    </>
                  )}
                  {dsrEmployee && (
                    <Button onClick={printDSR} disabled={dsrLoading || dsrAttendanceLoading || dsrHistoryQuery.isFetching || !!dsrVisitsError || !!dsrAttendanceError} variant="outline" size="sm" className="h-9 gap-2 ml-auto print:hidden">
                      <Printer className="h-4 w-4" />
                      Print / Save PDF
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* DSR Summary - hidden on print */}
            <div className="space-y-1 print:hidden"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={dsrIncludePlanned} onChange={event=>setDsrIncludePlanned(event.target.checked)}/>Include pending plans in the table</label><p className="text-xs text-muted-foreground">Actual DSR shows completed visits on their completion date (IST). Planning alone does not count as a completed visit. Older completed records without a completion timestamp retain their recorded visit date. First visit check-in and recorded punches include visits still in progress.</p><p className="text-xs text-muted-foreground">All punch times are IST. Planned addresses are separate from recorded GPS locations. Missing intervals do not establish arrival, work or inactivity.</p></div>
            {dsrEmployee && dsrHistoryQuery.isFetching && <p role="status" className="text-xs text-muted-foreground">Loading recorded GPS history… Previous-location evidence is still loading.</p>}
            {dsrEmployee && dsrHistoryQuery.isError && <div role="alert" className="rounded border border-amber-500/30 p-3 text-sm"><p>GPS history could not be loaded. Punch records are shown; previous-location evidence may be incomplete.</p><Button size="sm" variant="outline" className="mt-2" onClick={() => dsrHistoryQuery.refetch()}>Retry GPS history</Button></div>}
            {dsrEmployee && !dsrLoading && (
              <div className="grid grid-cols-3 gap-4 print:hidden">
                {[
                  { label: "Total Planned", value: dsrTotalPlanned, color: "text-blue-500", bg: "bg-blue-500/10" },
                  { label: "Total Done", value: dsrTotalDone, color: "text-emerald-500", bg: "bg-emerald-500/10" },
                  { label: "Plan Completion", value: `${dsrSuccessRate}%`, color: "text-amber-500", bg: "bg-amber-500/10" },
                ].map(s => (
                  <Card key={s.label} className="border-none shadow-sm">
                    <CardContent className="p-4 flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-full ${s.bg} flex items-center justify-center`}>
                        <span className={`text-sm font-bold ${s.color}`}>{s.value}</span>
                      </div>
                      <p className="text-sm text-muted-foreground font-medium">{s.label}</p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}

            {/* DSR Report Table */}
            {!dsrEmployee ? (
              <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
                <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
                  <FileText className="h-7 w-7 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground font-medium">Select an employee to generate their DSR</p>
              </div>
            ) : dsrVisitsError || dsrAttendanceError ? (
              <div role="alert" className="rounded border border-destructive/30 p-4 text-sm"><p>Attendance or visit punches could not be loaded. Retry before assessing missing punches.</p><Button variant="outline" size="sm" className="mt-2" onClick={() => { refetchDsrVisits(); refetchDsrAttendance(); }}>Retry punch records</Button></div>
            ) : dsrLoading || dsrAttendanceLoading ? (
              <div className="flex items-center justify-center py-16">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
              </div>
            ) : dsrByDate.size === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 text-center space-y-3">
                <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center">
                  <CalendarCheck className="h-7 w-7 text-muted-foreground" />
                </div>
                <p className="text-muted-foreground font-medium">
                  No attendance or recorded visit activity found for {dsrEmployeeName} in {
                    dsrFilterMode === "weekly" ? "Last 7 Days"
                    : dsrFilterMode === "15_days" ? "Last 15 Days"
                    : dsrFilterMode === "custom" ? `${format(parseISO(dsrFrom), "dd MMM yyyy")} - ${format(parseISO(dsrTo), "dd MMM yyyy")}`
                    : `${MONTHS[dsrMonth]} ${dsrYear}`
                  }
                </p>
              </div>
            ) : (
              <div id="dsr-printable">
                {/* Print Header - visible ONLY when printing */}
                <div className="dsr-print-header hidden print:block text-center mb-4 pb-3" style={{borderBottom: "2px solid #222"}}>
                  <h1 style={{fontSize: "16px", fontWeight: "bold", margin: 0}}>
                    DAILY VISIT REPORT — {
                      dsrFilterMode === "weekly" ? "LAST 7 DAYS"
                      : dsrFilterMode === "15_days" ? "LAST 15 DAYS"
                      : dsrFilterMode === "custom" ? `${format(parseISO(dsrFrom), "dd-MMM-yyyy")} TO ${format(parseISO(dsrTo), "dd-MMM-yyyy")}`
                      : `${MONTHS[dsrMonth].toUpperCase()} ${dsrYear}`
                    }
                  </h1>
                  <p style={{fontSize: "11px", marginTop: "4px"}}>Employee: <strong>{dsrEmployeeName}</strong> &nbsp;|&nbsp; Generated: {format(new Date(), "dd-MMM-yyyy, hh:mm a")}</p>
                  <p style={{fontSize: "11px"}}>Planned: <strong>{dsrTotalPlanned}</strong> &nbsp;|&nbsp; Done: <strong>{dsrTotalDone}</strong> &nbsp;|&nbsp; Plan Completion: <strong>{dsrSuccessRate}%</strong></p>
                </div>

                <div className="space-y-4">
                  {Array.from(dsrByDate.entries()).map(([date, dayVisits]) => {
                    const planned = dsrSourceVisits.filter(v=>v.visit_date===date&&isCountedVisit(v));
                    const done = dayVisits.filter(v => v.status === "done");
                    return (
                      <div key={date} className="dsr-day-card overflow-hidden rounded-xl border border-border shadow-md">
                        <div className="dsr-day-header flex flex-col gap-1 bg-muted/40 border-b py-2.5 px-4">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                              <div className="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center print:hidden">
                                <span className="text-xs font-bold text-primary">{format(parseISO(date), "dd")}</span>
                              </div>
                              <div>
                                <p className="font-bold text-sm">{safeFormatDate(date, "EEEE, dd MMM yyyy")}</p>
                                <p className="text-[11px] text-muted-foreground">{planned.length} planned &bull; {done.length} done</p>
                              </div>
                            </div>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 print:hidden">
                              {done.length} completed
                            </span>
                            <span className="hidden print:inline text-[11px] font-bold text-green-700">
                              {done.length} completed
                            </span>
                          </div>
                          <PunchDayEvidence day={dsrPunchMap.get(date)!} visits={dsrSourceVisits} />
                        </div>
                        <div className="p-0 overflow-x-auto">
                          <table className="w-full border-collapse text-xs">
                            <thead>
                              <tr className="bg-muted/20">
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b w-[28px]">#</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Customer / Partner</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Planned Address</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Purpose</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Status</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Visit In · Actual Location</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Visit Out / Completed · Actual Location</th>
                                <th className="text-[11px] py-2 px-3 text-left font-semibold border-b">Remarks</th>
                              </tr>
                            </thead>
                            <tbody>
                              {dayVisits.map((v, idx) => {
                                const name = visitDisplayName(v);
                                const addr = v.address || v.clients?.address || v.partners?.address || "—";
                                const statusClass = v.status === "done" ? "dsr-status-done" : v.status === "cancelled" ? "dsr-status-cancelled" : "dsr-status-planned";
                                const statusLabel = v.status === "done" ? "✓ Done" : v.status === "cancelled" ? "✗ Cancelled" : v.status === "in_progress" ? "In Progress" : "⏳ Planned";
                                return (
                                  <tr key={v.id} className="border-b hover:bg-muted/10">
                                    <td className="text-[11px] py-2 px-3 text-muted-foreground font-mono">{idx + 1}</td>
                                    <td className="py-2 px-3">
                                      <p className="font-semibold text-sm">{name}</p>
                                      <span className="text-[9px] text-muted-foreground capitalize">{v.visit_with_type || "solo"}</span>
                                    </td>
                                    <td className="text-xs text-muted-foreground py-2 px-3 max-w-[120px]">{addr}</td>
                                    <td className="text-xs py-2 px-3 max-w-[160px]">{v.purpose}</td>
                                    <td className="py-2 px-3">
                                      <span className={`text-[10px] font-bold ${statusClass}`}>{statusLabel}</span>
                                    </td>
                                    <td className="py-2 px-3 min-w-[180px] text-xs">
                                      <p className="font-semibold">{punchTime(v.check_in_at)} IST</p>
                                      <PunchLocationView location={visitInLocation(v)} />
                                    </td>
                                    <td className="py-2 px-3 min-w-[180px] text-xs">
                                      {v.status === 'done' ? <><p className="font-semibold">{punchTime(v.done_at)} IST</p><PunchLocationView location={visitOutLocation(v)} /></> : <p className="text-muted-foreground">Not completed</p>}
                                    </td>
                                    <td className="text-xs text-muted-foreground py-2 px-3 max-w-[160px]">{v.remarks || "—"}</td>
                                  </tr>
                                );
                              })}
                              {dayVisits.length === 0 && <tr><td colSpan={8} className="p-4 text-sm text-muted-foreground">No completed visits in this day’s table. Recorded attendance and punches are shown above.</td></tr>}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      )}

      {/* ───────── OVERVIEW TAB ───────── */}
      {(activeTab === "overview" || (!isManager && role !== "tl")) && (
      <div className="space-y-8">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ delay: 0.1 }}
        className="flex items-center gap-3 bg-card p-2 rounded-xl border shadow-sm"
      >
        <div className="flex items-center gap-2 px-2 border-r pr-4">
          <Filter className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">Filter Range</span>
        </div>
        <div className="flex gap-2">
          <div className="space-y-0.5">
            <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">From</Label>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-8 w-36 bg-background border-none shadow-none text-xs focus-visible:ring-0 px-0" />
          </div>
          <div className="h-8 w-px bg-border mx-1 self-end mb-1" />
          <div className="space-y-0.5">
            <Label className="text-[10px] uppercase text-muted-foreground font-bold tracking-wider">To</Label>
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-8 w-36 bg-background border-none shadow-none text-xs focus-visible:ring-0 px-0" />
          </div>
        </div>
      </motion.div>

      {/* Visit Stats */}
      <motion.div variants={containerVariants} className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {[
          { label: "Planned Visits", value: planned, icon: Clock, color: "text-[hsl(var(--status-new))]", bg: "bg-[hsl(var(--status-new))]/10" },
          { label: "Completed Visits", value: done, icon: CheckCircle, color: "text-[hsl(var(--status-converted))]", bg: "bg-[hsl(var(--status-converted))]/10" },
          { label: "Active Clients", value: uniqueClients, icon: Users, color: "text-blue-500", bg: "bg-blue-500/10" },
          { label: "Active Partners", value: uniquePartners, icon: Building2, color: "text-purple-500", bg: "bg-purple-500/10" },
        ].map((stat, i) => (
          <motion.div key={stat.label} variants={itemVariants} whileHover={{ y: -5 }} transition={{ type: "spring", stiffness: 300 }}>
            <Card className="border-none shadow-sm hover:shadow-lg transition-all duration-300 overflow-hidden relative">
              <div className={`absolute top-0 right-0 p-3 opacity-20 ${stat.color}`}>
                <stat.icon className="h-16 w-16 -mr-4 -mt-4 transform rotate-12" />
              </div>
              <CardContent className="p-6 relative z-10">
                <div className={`w-10 h-10 rounded-full ${stat.bg} ${stat.color} flex items-center justify-center mb-4`}>
                  <stat.icon className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-3xl font-bold tracking-tighter">{stat.value}</p>
                  <p className="text-sm font-medium text-muted-foreground">{stat.label}</p>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </motion.div>

      {/* Work Scope Summary */}
      {isManager && (
        <motion.div variants={containerVariants} className="space-y-6">

          <motion.div variants={itemVariants} className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="h-8 w-1 bg-primary rounded-full" />
              <h2 className="text-xl font-bold">Work Scope Performance</h2>
            </div>
            <Badge variant="outline" className="px-3 py-1">Manager View</Badge>
          </motion.div>

          <motion.div variants={containerVariants} className="grid grid-cols-2 gap-4 md:grid-cols-2">
            <motion.div variants={itemVariants}>
              <Card className="bg-gradient-to-br from-card to-muted border-none shadow-sm">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center space-y-2">
                  <span className="text-[10px] uppercase font-bold tracking-widest text-muted-foreground">Total Items</span>
                  <span className="text-3xl font-bold">{workScopeItems.length}</span>
                </CardContent>
              </Card>
            </motion.div>
            <motion.div variants={itemVariants}>
              <Card className="bg-gradient-to-br from-primary/5 to-primary/10 border-none shadow-sm">
                <CardContent className="p-4 flex flex-col items-center justify-center text-center space-y-2">
                  <span className="text-[10px] uppercase font-bold tracking-widest text-primary/80">Verified Count</span>
                  <span className="text-3xl font-bold text-primary">{verifiedCount}</span>
                </CardContent>
              </Card>
            </motion.div>
          </motion.div>

          {/* Work scope detail list */}
          <motion.div variants={itemVariants}>
            <Card className="overflow-hidden border-none shadow-md">
              <CardHeader className="bg-muted/30 border-b pb-4">
                <div className="flex items-center justify-between">
                  <div className="space-y-1">
                    <CardTitle className="text-lg flex items-center gap-2">
                      <Package className="h-5 w-5 text-primary" />
                      Work Scope Details
                    </CardTitle>
                    <CardDescription>Detailed breakdown of logged work items</CardDescription>
                  </div>
                  <Badge variant="secondary" className="font-mono text-xs">{workScopeItems.length} Records</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0 bg-card/50">
                <ScrollArea className="h-[500px]">
                  <div className="p-4 space-y-3">
                    <AnimatePresence>
                      {workScopeItems.length === 0 ? (
                        <p className="text-center text-muted-foreground py-10">No items found.</p>
                      ) : (
                        workScopeItems.map((item, index) => {
                          const wt = item.master_work_types;
                          const client = item.clients;
                          const verified = item.is_verified;
                          const amt = item.amount_in_lac;
                          return (
                            <motion.div
                              key={item.id}
                              initial={{ opacity: 0, x: -20 }}
                              animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: index * 0.05 }}
                              whileHover={{ scale: 1.01, backgroundColor: "hsl(var(--muted)/0.6)" }}
                              className="group flex flex-col sm:flex-row sm:items-center justify-between rounded-xl border p-4 bg-background shadow-sm hover:shadow-md transition-all cursor-default"
                            >
                              <div className="space-y-1.5 flex-1">
                                <div className="flex items-center gap-2">
                                  <div className={`w-2 h-2 rounded-full ${verified ? 'bg-[hsl(var(--status-converted))]' : 'bg-orange-400'}`} />
                                  <span className="font-semibold text-sm">{client?.name || "—"}</span>
                                  <Badge variant="outline">{item.execution_status ? progressLabels[item.execution_status] : "Progress unavailable"}</Badge>
                                  <ArrowUpRight className="h-3 w-3 text-muted-foreground" />
                                  <span className="font-medium text-sm text-foreground/80">{wt?.sub_work || "Unknown"}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground pl-4">
                                  <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-5 font-normal bg-muted/50 border-muted-foreground/20 text-muted-foreground">{wt?.type_of_work}</Badge>
                                  <span>Qty: <span className="font-mono font-medium text-foreground">{item.quantity || "—"}</span></span>
                                  <span className="w-1 h-1 bg-muted-foreground/30 rounded-full" />
                                  <span>{format(parseISO(item.created_at), "dd MMM, hh:mm a")}</span>
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-4 mt-3 sm:mt-0 pl-4 sm:pl-0 border-t sm:border-0 pt-3 sm:pt-0">
                                <div className="min-w-[80px] text-right">
                                  {verified ? (
                                    <Badge className="bg-[hsl(var(--status-converted))/15] text-[hsl(var(--status-converted))] hover:bg-[hsl(var(--status-converted))/25] border-0">Verified</Badge>
                                  ) : (
                                    <Badge variant="secondary" className="bg-orange-500/10 text-orange-600 hover:bg-orange-500/20">Pending</Badge>
                                  )}
                                </div>
                              </div>
                            </motion.div>
                          );
                        })
                      )}
                    </AnimatePresence>
                  </div>
                </ScrollArea>
              </CardContent>
            </Card>
          </motion.div>
        </motion.div>
      )}

      <Separator className="my-8 opacity-50" />

      <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-lg font-bold">Executive Visit Report (EVR)</h2>
            <p className="text-xs text-muted-foreground">Executive-wise report for {dateFrom} to {dateTo}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isManager && (
              <Select value={evrExecutive} onValueChange={setEvrExecutive}>
                <SelectTrigger className="h-9 w-[180px]"><SelectValue placeholder="All Executives" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Executives</SelectItem>
                  {executivesList.map((executive) => <SelectItem key={executive.user_id} value={executive.user_id}>{employeeName(executive.full_name)}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" onClick={() => applyEvrRange("weekly")}>Weekly</Button>
            <Button size="sm" variant="outline" onClick={() => applyEvrRange("15_days")}>15 Days</Button>
            <Button size="sm" variant="outline" onClick={() => applyEvrRange("monthly")}>Monthly</Button>
            <Button size="sm" onClick={printEVR} className="gap-2"><Printer className="h-4 w-4" />Print / Save PDF</Button>
          </div>
        </div>
      </div>

      <motion.div variants={containerVariants} className="grid gap-6 md:grid-cols-2">
        {/* EVR Report — Partner Visits */}
        <motion.div variants={itemVariants} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Building2 className="h-5 w-5 text-purple-500" />
              Partner Visits
            </h2>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono">{partnerVisitList.length}</Badge>
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => exportToCSV(partnerVisitList, "Partner_EVR", true)} title="Export to CSV">
                <Download className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <Card className="overflow-hidden h-full border-none shadow-md">
            <CardContent className="p-0">
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader className="bg-muted/50 sticky top-0 z-10 backdrop-blur-sm">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-[50%]">Partner</TableHead>
                      <TableHead className="text-right">Visits</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {partnerVisitList.map((p, i) => (
                      <motion.tr
                        key={i}
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: i * 0.03 }}
                        className="group border-b transition-colors hover:bg-muted/30"
                      >
                        <TableCell className="py-3">
                          <div className="font-medium">{p.name}</div>
                          <div className="text-xs text-muted-foreground truncate max-w-[200px]">{p.address}</div>
                        </TableCell>
                        <TableCell className="text-right font-bold py-3 text-primary">{p.count}</TableCell>
                      </motion.tr>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </motion.div>

        {/* EVR Report — Client Visits */}
        <motion.div variants={itemVariants} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Users className="h-5 w-5 text-blue-500" />
              Client Visits
            </h2>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="font-mono">{clientVisitList.length}</Badge>
              <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => exportToCSV(clientVisitList, "Client_EVR", false)} title="Export to CSV">
                <Download className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <Card className="overflow-hidden h-full border-none shadow-md">
            <CardContent className="p-0">
              <ScrollArea className="h-[400px]">
                <Table>
                  <TableHeader className="bg-muted/50 sticky top-0 z-10 backdrop-blur-sm">
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="w-[50%]">Client</TableHead>
                      <TableHead className="text-right">Visits</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clientVisitList.map((c, i) => (
                      <motion.tr
                        key={i}
                        initial={{ opacity: 0, x: -10 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ delay: i * 0.03 }}
                        className="group border-b transition-colors hover:bg-muted/30"
                      >
                        <TableCell className="py-3">
                          <div className="font-medium">{c.name}</div>
                          <div className="text-xs text-muted-foreground truncate max-w-[200px]">{c.address}</div>
                        </TableCell>
                        <TableCell className="text-right font-bold py-3 text-primary">{c.count}</TableCell>
                      </motion.tr>
                    ))}
                  </TableBody>
                </Table>
              </ScrollArea>
            </CardContent>
          </Card>
        </motion.div>
      </motion.div>

      <Card><CardHeader><CardTitle>Showroom / Other Location Visits</CardTitle></CardHeader><CardContent>
        <Table><TableHeader><TableRow><TableHead>Visit</TableHead><TableHead>Address</TableHead><TableHead>Count</TableHead></TableRow></TableHeader><TableBody>
          {locationVisitList.map((visit,index) => <TableRow key={index}><TableCell>{visit.name}</TableCell><TableCell>{visit.address}</TableCell><TableCell>{visit.count}</TableCell></TableRow>)}
          {!locationVisitList.length && <TableRow><TableCell colSpan={3}>No location visits in this period.</TableCell></TableRow>}
        </TableBody></Table>
      </CardContent></Card>
      {/* Conveyance Audit Report */}
      {isManager && (
      <motion.div variants={containerVariants} className="space-y-6 mt-16 pt-8 border-t border-border/40">
          {/* Header */}
          <motion.div variants={itemVariants} className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <div className="h-8 w-1 bg-primary rounded-full" />
              <h2 className="text-xl font-bold">Conveyance Audit Report</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterExecutive}
                onChange={(e) => setFilterExecutive(e.target.value)}
                className="text-sm bg-card border border-border rounded-lg px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="all">All Executives</option>
                {executivesList.map((ex) => (
                  <option key={ex.user_id} value={ex.user_id}>{employeeName(ex.full_name)}</option>
                ))}
              </select>
              <Badge variant="outline" className="px-3 py-1 bg-green-500/10 text-green-600 border-none whitespace-nowrap">
                ₹{filteredTotalAmount.toFixed(2)} | {filteredTotalKm.toFixed(1)} km
              </Badge>
            </div>
          </motion.div>

          {/* Per-Executive Summary Cards (only when showing all) */}
          {filterExecutive === "all" && execSummaryList.length > 0 && (
            <motion.div variants={itemVariants} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {execSummaryList.map((exec) => (
                <button
                  key={exec.name}
                  onClick={() => {
                    const found = executivesList.find((e) => employeeName(e.full_name) === exec.name);
                    if (found) setFilterExecutive(found.user_id);
                  }}
                  className="bg-card border border-border rounded-xl p-4 text-left hover:border-primary/40 hover:shadow-md transition-all group"
                >
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                      <span className="text-sm font-bold text-primary">{exec.name.charAt(0)}</span>
                    </div>
                    <p className="font-semibold text-sm truncate group-hover:text-primary transition-colors">{exec.name}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">Trips</p>
                      <p className="font-bold text-base font-mono">{exec.trips}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">Distance</p>
                      <p className="font-bold text-base font-mono">{exec.km.toFixed(1)}<span className="text-xs text-muted-foreground ml-0.5">km</span></p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">Amount</p>
                      <p className="font-bold text-base font-mono text-green-500">₹{exec.amount.toFixed(0)}</p>
                    </div>
                  </div>
                </button>
              ))}
            </motion.div>
          )}

          {/* Trip-by-trip table */}
          <motion.div variants={itemVariants}>
              <Card className="overflow-hidden border-none shadow-md">
                <CardHeader className="bg-muted/30 border-b pb-4">
                  <div className="flex items-center justify-between">
                     <div className="space-y-1">
                         <CardTitle className="text-lg flex items-center gap-2">
                             <Navigation className="h-5 w-5 text-primary" />
                             Trip by Trip Breakdown
                             {filterExecutive !== "all" && (
                               <Badge variant="secondary" className="ml-1 text-[10px]">
                                 {employeeName(executivesList.find(e => e.user_id === filterExecutive)?.full_name)}
                               </Badge>
                             )}
                         </CardTitle>
                         <CardDescription>Auditable records of sequenced distance tracking</CardDescription>
                     </div>
                     <div className="flex gap-2 items-center">
                       {filterExecutive !== "all" && (
                         <Button size="sm" variant="ghost" onClick={() => setFilterExecutive("all")} className="text-xs h-7 px-2">Clear filter</Button>
                       )}
                       <Badge variant="secondary" className="font-mono text-xs">{filteredConveyance.length} Records</Badge>
                     </div>
                  </div>
                </CardHeader>
                <CardContent className="p-0 bg-card/50">
                   <ScrollArea className="h-[400px]">
                      <Table>
                        <TableHeader className="bg-muted/50 sticky top-0 z-10 backdrop-blur-sm">
                            <TableRow>
                               <TableHead>Date</TableHead>
                               <TableHead>Executive</TableHead>
                               <TableHead>Journey</TableHead>
                               <TableHead>Mode / Rate</TableHead>
                               <TableHead className="text-right">Distance</TableHead>
                               <TableHead className="text-right">Amount</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {filteredConveyance.map((r) => {
                               const matchedExec = executivesList.find(e => e.user_id === r.user_id);
                               const execName = matchedExec ? employeeName(matchedExec.full_name) : "Unknown";
                               return (
                               <TableRow key={r.id}>
                                   <TableCell className="whitespace-nowrap font-medium text-xs">{format(parseISO(r.date), "dd MMM yyyy")}</TableCell>
                                   <TableCell className="text-sm font-semibold text-primary/80">{execName}</TableCell>
                                   <TableCell>
                                       <div className="text-xs truncate max-w-[220px]"><span className="text-muted-foreground mr-1">From:</span> {r.from_location_name}</div>
                                       <div className="text-xs truncate max-w-[220px] mt-1"><span className="text-muted-foreground mr-1">To:</span> {r.to_location_name}</div>
                                   </TableCell>
                                   <TableCell className="text-xs">
                                       <Badge variant="outline" className="capitalize text-[10px] mb-1">{r.vehicle_type}</Badge>
                                       <div className="text-muted-foreground">₹{r.rate_per_km}/km</div>
                                   </TableCell>
                                   <TableCell className="text-right font-mono text-sm">{r.distance_km} km</TableCell>
                                   <TableCell className="text-right font-mono text-green-500 font-bold tracking-tight">₹{r.amount}</TableCell>
                               </TableRow>
                             );
                            })}
                            {filteredConveyance.length === 0 && (
                                <TableRow><TableCell colSpan={6} className="text-center py-10 text-muted-foreground">No conveyance records found for this selection.</TableCell></TableRow>
                            )}
                        </TableBody>
                      </Table>
                   </ScrollArea>
                </CardContent>
              </Card>
          </motion.div>
      </motion.div>
      )}

      </div>
      )}

      {/* 📊 Executive & Sales Report Dialog Box for MD / Management */}
      <Dialog open={isReportDialogOpen} onOpenChange={setIsReportDialogOpen}>
        <DialogContent className="max-w-3xl bg-slate-950 border border-slate-800 text-white rounded-3xl shadow-2xl p-6 overflow-y-auto max-h-[90vh]">
          <DialogHeader>
            <div className="flex items-center gap-3 mb-2">
              <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 font-bold">
                📊
              </div>
              <div>
                <DialogTitle className="text-xl font-extrabold text-white">
                  Executive Performance & Deals Report
                </DialogTitle>
                <DialogDescription className="text-slate-400 text-xs mt-0.5">
                  Summary of WON Deals, LOST Deals, and Field Visit activity for MD & Management.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-6 mt-4">
            {/* Quick Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-emerald-950/40 border border-emerald-500/20 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block">Deals Won ✅</span>
                <span className="text-2xl font-black text-emerald-300 mt-1 block">
                  {reportClients.filter((c: any) => c.status === "converted").length}
                </span>
              </div>
              <div className="bg-rose-950/40 border border-rose-500/20 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-rose-400 uppercase tracking-wider block">Deals Lost ❌</span>
                <span className="text-2xl font-black text-rose-300 mt-1 block">
                  {reportClients.filter((c: any) => c.status === "lost").length}
                </span>
              </div>
              <div className="bg-blue-950/40 border border-blue-500/20 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider block">Completed Visits</span>
                <span className="text-2xl font-black text-blue-300 mt-1 block">{done}</span>
              </div>
              <div className="bg-purple-950/40 border border-purple-500/20 rounded-2xl p-3.5 text-center">
                <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wider block">Planned Visits</span>
                <span className="text-2xl font-black text-purple-300 mt-1 block">{planned}</span>
              </div>
            </div>

            {/* WON Deals List */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
                  <CheckCircle className="h-4 w-4" /> WON Deals Breakdown
                </h3>
                <span className="text-[10px] text-slate-400">
                  {reportClients.filter((c: any) => c.status === "converted").length} total won
                </span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {reportClients.filter((c: any) => c.status === "converted").length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">No WON deals recorded yet.</p>
                ) : (
                  reportClients.filter((c: any) => c.status === "converted").map((client: any) => (
                    <div key={client.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs">
                      <div>
                        <p className="font-bold text-slate-200">{client.name}</p>
                        <p className="text-[10px] text-slate-400">{client.phone || "No phone"}</p>
                      </div>
                      <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]">
                        WON ✅
                      </Badge>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* LOST Deals List */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-rose-400 flex items-center gap-2">
                  <Clock className="h-4 w-4" /> LOST Deals Summary
                </h3>
                <span className="text-[10px] text-slate-400">
                  {reportClients.filter((c: any) => c.status === "lost").length} total lost
                </span>
              </div>
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {reportClients.filter((c: any) => c.status === "lost").length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">No LOST deals recorded.</p>
                ) : (
                  reportClients.filter((c: any) => c.status === "lost").map((client: any) => (
                    <div key={client.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs">
                      <div>
                        <p className="font-bold text-slate-200">{client.name}</p>
                        <p className="text-[10px] text-slate-400">{client.phone || "No phone"}</p>
                      </div>
                      <Badge className="bg-rose-500/20 text-rose-300 border-rose-500/30 text-[10px]">
                        LOST ❌
                      </Badge>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </motion.div>
  );
};

// Local icon to avoid extra import
const BarChart3Icon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="14" />
  </svg>
);

export default function WrappedReports() {
  return (
    <ReportsErrorBoundary>
      <Reports />
    </ReportsErrorBoundary>
  );
}
