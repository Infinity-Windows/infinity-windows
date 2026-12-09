import { VoiceInput } from "../voice/VoiceInput";
// One person's timecard, Horizon style: Day / Week / Pay-period tabs, an
// arrow stepper with a "this week" reset, one big mono total card carrying
// the Regular · Overtime · break split, then collapsible per-day cards —
// empty days included, today open by default — of PunchCards. Each person's
// whole week has one approval action. Shared by personal and crew views.

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, Coffee, Download } from "lucide-react";
import { QueryError, SkeletonList } from "../ui/States";
import { useT } from "../../lib/i18n";
import { listInstallEventsForProfile } from "../../lib/install/api";
import {
  addDays,
  unapproveShift,
  currentBreakSeconds,
  elapsedWorkSeconds,
  formatClock,
  listOvertimeRules,
  listShiftsForProfile,
  punchDay,
  rangeDays,
  rejectShift,
  shiftHours,
  shiftsToExportRows,
  timecardRange,
  stepTimecardAnchor,
  timecardWeeks,
  weekRange,
  type TimecardRangeMode,
  type TimeShift,
} from "../../lib/timeclock";
import { describeDuration, shiftGuard } from "../../lib/shiftGuard";
import {
  overtimeRuleFromRow,
  pickOvertimeRule,
} from "../../lib/overtime";
import { splitOvertimeByPerson } from "../../lib/overtimeRollup";
import { buildTimecardCsv, buildTimecardTsv } from "../../lib/timecardExport";
import { PunchCard } from "./PunchCard";
import { ShiftEditor, type CostOpt, type ProjectOpt } from "./ShiftEditor";
import { PeriodSignOffStrip } from "./SignOffCard";
import { fmtHours, fmtTime } from "./format";
import { printTimesheet } from "./printTimesheet";
import { sendPush } from "../../lib/permissions/pushServer";
import { WeeklyApproval } from "./WeeklyApproval";
import { TimeEntryExportDialog } from "./TimeEntryExportDialog";
import { dateFieldValue } from "../../lib/timeReportFilters";

function downloadText(text: string, filename: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Big-card total: 38.5h style reads faster on a phone than H:MM:SS. */
function fmtTotal(hours: number): string {
  return `${hours.toFixed(1)}h`;
}

interface TimecardPanelProps {
  personId: string;
  personName: string;
  isLead: boolean;
  isSup: boolean;
  canEdit: boolean;
  canApprove?: boolean;
  /** False hides Export. A foreman looking at someone else's hours has none (2026-12-04). */
  canExport?: boolean;
  initialRangeMode?: TimecardRangeMode;
  initialAnchor?: Date;
  projects: ProjectOpt[];
  costCodes: CostOpt[];
  /** The person's currently-open shift, if any — powers the live hero card. */
  openShift: TimeShift | null;
}

export function TimecardPanel({
  personId,
  personName,
  isLead,
  isSup,
  canEdit,
  canApprove = false,
  canExport = true,
  initialRangeMode = "week",
  initialAnchor,
  projects,
  costCodes,
  openShift,
}: TimecardPanelProps) {
  const t = useT();
  const qc = useQueryClient();
  const [mode, setMode] = useState<TimecardRangeMode>(initialRangeMode);
  const [anchor, setAnchor] = useState<Date>(() => initialAnchor ?? new Date());
  const [showRemoved, setShowRemoved] = useState(false);
  const [adding, setAdding] = useState<string | null>(null); // ISO prefill or "now"
  const [exportOpen, setExportOpen] = useState(false);
  const [entriesExportOpen, setEntriesExportOpen] = useState(false);
  const today = punchDay(new Date().toISOString());
  const [openDays, setOpenDays] = useState<Set<string>>(() => new Set([today]));

  const range = useMemo(() => timecardRange(mode, anchor), [mode, anchor]);

  const shifts = useQuery({
    queryKey: ["timecardPanel", personId, range.startIso, range.endIso, showRemoved],
    queryFn: () =>
      listShiftsForProfile(personId, range.startIso, range.endIso, showRemoved),
  });
  const calendarWeeks = useMemo(() => timecardWeeks(range), [range]);
  const contextStart = calendarWeeks[0].startIso;
  const contextEnd = calendarWeeks[calendarWeeks.length - 1].endIso;
  const payWeekShifts = useQuery({
    queryKey: ["timecardPanel", personId, "payWeeks", contextStart, contextEnd, showRemoved],
    queryFn: () => listShiftsForProfile(personId, contextStart, contextEnd, showRemoved),
    enabled: mode === "pay",
  });
  const otRules = useQuery({
    queryKey: ["overtimeRules"],
    queryFn: listOvertimeRules,
  });
  // The person's filed installs, keyed by the same local day as the punch
  // groups — so a day card can say what the hours actually built.
  const events = useQuery({
    queryKey: ["timecardInstalls", personId, range.startIso, range.endIso],
    queryFn: () =>
      listInstallEventsForProfile(personId, range.startIso, range.endIso),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["timecardPanel"] });
    qc.invalidateQueries({ queryKey: ["teamShifts"] });
    qc.invalidateQueries({ queryKey: ["unfinishedShifts"] });
  };
  // The escape hatch (supervisor+): revert the week's approval with a
  // required reason. Hours untouched; punches return to submitted, the
  // person gets a push carrying the reason, and the amber "Approval
  // reverted" line stays on each punch until re-approval.
  const [unapproving, setUnapproving] = useState(false);
  const [unapproveReason, setUnapproveReason] = useState("");
  const unapproveWeek = useMutation({
    mutationFn: async (args: { ids: string[]; reason: string }) => {
      for (const id of args.ids) await unapproveShift(id, args.reason);
      return args.ids.length;
    },
    onSuccess: () => {
      // The push renders in the SUPERVISOR's own language (t here), not
      // necessarily the punch owner's — the profile a push is bound for isn't
      // loaded on this screen. Same gap as everywhere else pushes are built
      // client-side; not new to this sweep.
      void sendPush({
        profileIds: [personId],
        title: t("timecard.push.revertedTitle"),
        body: t("timecard.push.revertedBody", { reason: unapproveReason.trim() }),
        tag: `timecard-unapproved-${personId}-${range.startIso.slice(0, 10)}`,
        url: "/timecard",
      });
      setUnapproving(false);
      setUnapproveReason("");
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: (args: { id: string; reason: string }) =>
      rejectShift(args.id, args.reason),
    onSuccess: refresh,
  });

  // Live tick while the hero card is showing a running timer.
  const [, setNowTick] = useState(0);
  const heroLive = Boolean(openShift && !openShift.clock_out_at);
  useEffect(() => {
    if (!heroLive) return;
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [heroLive]);

  const rows = useMemo(() => shifts.data ?? [], [shifts.data]);
  const paidRows = useMemo(
    () => rows.filter((s) => s.status !== "voided"),
    [rows],
  );
  const byDay = useMemo(() => {
    const m = new Map<string, TimeShift[]>();
    for (const s of rows) {
      const d = punchDay(s.clock_in_at);
      const arr = m.get(d);
      if (arr) arr.push(s);
      else m.set(d, [s]);
    }
    return m;
  }, [rows]);
  const eventsByDay = useMemo(() => {
    const m = new Map<string, NonNullable<typeof events.data>>();
    for (const ev of events.data ?? []) {
      const d = punchDay(ev.created_at);
      const arr = m.get(d);
      if (arr) arr.push(ev);
      else m.set(d, [ev]);
    }
    return m;
  }, [events.data]);

  const total = paidRows.reduce((t, s) => t + shiftHours(s), 0);
  const breakHours = paidRows.reduce((t, s) => t + (s.break_seconds ?? 0), 0) / 3600;

  /**
   * Weekly overtime follows full calendar weeks, including the period edges.
   */
  const split = useMemo(() => {
    const row = pickOvertimeRule(otRules.data ?? [], personId);
    const rule = row ? overtimeRuleFromRow(row) : null;
    const contextRows = (mode === "pay" ? payWeekShifts.data ?? [] : paidRows)
      .filter((s) => s.status !== "voided")
      .map((s) => ({ profileId: personId, employee: personName,
        day: punchDay(s.clock_in_at), week: weekRange(new Date(s.clock_in_at)).startIso, hours: shiftHours(s) }));
    const result = splitOvertimeByPerson(contextRows, () => rule,
      mode === "pay" ? { start: punchDay(range.startIso), end: punchDay(range.endIso) } : undefined)[0]
      ?? { regular: 0, overtime: 0, doubleTime: 0 };
    return { regular: result.regular, overtime: result.overtime, doubleTime: result.doubleTime };
  }, [paidRows, payWeekShifts.data, otRules.data, personId, personName, mode, range]);
  const payrollReady = shifts.isSuccess && otRules.isSuccess && (mode !== "pay" || payWeekShifts.isSuccess);

  const approvedIds = useMemo(
    () => paidRows.filter((s) => s.status === "approved").map((s) => s.id),
    [paidRows],
  );
  // "Approved" only when every closed punch made it through — open shifts
  // and rejected punches keep the week honest instead of green.
  const weekApproved =
    paidRows.length > 0 && paidRows.every((s) => s.status === "approved");

  const totalLabel =
    mode === "day"
      ? t("timecard.totalToday")
      : mode === "pay"
        ? t("timecard.totalPayPeriod")
        : t("timecard.totalWeek");

  // T7: shiftsToExportRows (lib/timeclock.ts) is the one shared mapping —
  // see its comment for why it lives there instead of timecardExport.ts.
  const exportPayload = () => ({
    periodLabel: `${personName} · ${range.label}`,
    shifts: shiftsToExportRows(paidRows, personName),
    overtime: [{ employee: personName, ...split }],
  });

  const onBreak = Boolean(openShift?.break_started_at);
  /**
   * `elapsedWorkSeconds` formatted with `toISOString().slice(11, 19)` reads
   * off a calendar date, so anything past 24h silently wraps back to
   * "00:00:00" — a shift open since last week can look freshly clocked in.
   * `shiftGuard` is the same check ClockSheet.tsx runs before it shows this
   * person's own live timer, so a shift nobody closed says so in words
   * instead of rendering a number that only looks trustworthy.
   */
  const openGuard = openShift ? shiftGuard(openShift) : null;
  const openNeedsRealFinish =
    openGuard?.state === "over-cap" || openGuard?.state === "needs-finish";

  return (
    <div className="tcx-panel">
      {/* Live hero: this person is on the clock right now. */}
      {openShift && heroLive && (
        <div className={`tcx-hero${onBreak ? " break" : ""}`}>
          <div>
            <div className="tcx-label">
              {onBreak ? t("timecard.onBreak") : t("timecard.onClock")}
              {openShift.projects?.job_code && ` · ${openShift.projects.job_code}`}
            </div>
            {openNeedsRealFinish ? (
              <>
                <div className="tcx-hero-timer">{t("timecard.notClockedOut")}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {t("timecard.tooLongToTotal", {
                    duration: describeDuration(openGuard!.sinceClockInSeconds),
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="tcx-hero-timer">
                  {formatClock(elapsedWorkSeconds(openShift))}
                </div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {t("timecard.since", { time: fmtTime(openShift.clock_in_at) })}
                  {currentBreakSeconds(openShift) > 0 &&
                    ` · ${t("timecard.onBreaksHours", { h: fmtHours(currentBreakSeconds(openShift) / 3600) })}`}
                </div>
              </>
            )}
          </div>
          <span className={`tcx-dot${onBreak ? " amber" : ""}`} aria-hidden />
        </div>
      )}

      {/* Range tabs */}
      <div className="seg tcx-tabs" role="tablist" aria-label={t("timecard.rangeAria")}>
        {(["day", "week", "pay"] as const).map((m) => (
          <button
            key={m}
            role="tab"
            aria-selected={mode === m}
            className={mode === m ? "active-pill button-like" : "button-like"}
            onClick={() => setMode(m)}
          >
            {m === "day" ? t("timecard.tab.day") : m === "week" ? t("timecard.tab.week") : t("timecard.tab.pay")}
          </button>
        ))}
      </div>

      {/* Stepper */}
      <div className="row-gap" style={{ alignItems: "center" }}>
        <button
          className="button-like"
          onClick={() => setAnchor((d) => stepTimecardAnchor(mode, d, -1))}
          aria-label={t("timecard.previous")}
        >
          <ChevronLeft size={18} />
        </button>
        <button
          className="button-like"
          style={{ flex: 1 }}
          onClick={() => setAnchor(new Date())}
          title={t("timecard.jumpToNow")}
        >
          {range.label}
        </button>
        <button
          className="button-like"
          onClick={() => setAnchor((d) => stepTimecardAnchor(mode, d, 1))}
          aria-label={t("timecard.next")}
        >
          <ChevronRight size={18} />
        </button>
      </div>

      {/* Big total card */}
      <div className="tcx-total">
        <div>
          <div className="tcx-label">{totalLabel}</div>
          <div className="tcx-total-num">{fmtTotal(total)}</div>
          <div className="tcx-split">
            {payrollReady ? t("timecard.regular", { h: fmtHours(split.regular) }) : t("timecard.loadingPayroll")}
            <span className={split.overtime > 0 ? "tcx-ot" : ""}>
              {" "}· {t("timecard.overtime", { h: fmtHours(split.overtime) })}
            </span>
            {split.doubleTime > 0 && ` · ${t("timecard.doubleTime", { h: fmtHours(split.doubleTime) })}`}
          </div>
          {breakHours > 0 && (
            <div className="tcx-breakline">
              <Coffee size={12} aria-hidden /> {t("timecard.onBreaksExcluded", { h: fmtHours(breakHours) })}
            </div>
          )}
        </div>
        {mode !== "day" && <div className="tcx-week-reviews">
          {(mode === "pay" ? timecardWeeks(range) : [range]).map((week) => (
            <WeeklyApproval key={week.startIso} personId={personId} range={week} shifts={mode === "pay" ? payWeekShifts.data ?? [] : paidRows} canApprove={canApprove} showRange={mode === "pay"} />
          ))}
        </div>}
        {mode === "week" && weekApproved && isSup && (
                <button
                  className="button-like"
                  style={{ fontSize: 12 }}
                  onClick={() => setUnapproving((v) => !v)}
                >
                  {unapproving ? t("timecard.keepApproved") : t("timecard.unapproveWeek")}
                </button>
        )}
        {unapproving && isSup && weekApproved && (
          <div style={{ marginTop: 8, flexBasis: "100%" }}>
            <p className="muted" style={{ margin: "0 0 6px", fontSize: 12 }}>
              {t("timecard.unapproveExplain", { name: personName })}
            </p>
            <div className="row-gap">
              <VoiceInput
                type="text"
                style={{ flex: 1 }}
                placeholder={t("timecard.unapproveReasonPlaceholder")}
                value={unapproveReason}
                onChange={(e) => setUnapproveReason(e.target.value)}
              />
              <button
                className="button-like active-pill"
                disabled={unapproveWeek.isPending || unapproveReason.trim() === ""}
                onClick={() =>
                  unapproveWeek.mutate({ ids: approvedIds, reason: unapproveReason.trim() })
                }
              >
                {unapproveWeek.isPending ? t("timecard.reverting") : t("timecard.revertApproval")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* T8: nothing shows until the worker signs, then a status line plus
          a Countersign button for supervisors. */}
      {mode === "pay" && (
        <PeriodSignOffStrip periodStartIso={range.startIso} profileId={personId} isSup={isSup} />
      )}

      {mode === "pay" && payWeekShifts.isError && <QueryError error={payWeekShifts.error} />}
      {otRules.isError && <QueryError error={otRules.error} />}
      {/* Entries strip */}
      {entriesExportOpen && <TimeEntryExportDialog person={{ id: personId, display_name: personName }} fromDate={dateFieldValue(range.start)} throughDate={dateFieldValue(addDays(range.end, -1))} onClose={() => setEntriesExportOpen(false)} />}
      <div className="tcx-entries-strip">
        <span className="tcx-label">{t("timecard.entries")}</span>
        <div className="row-gap" style={{ marginLeft: "auto", position: "relative" }}>
          {canExport && <button
            className="button-like"
            disabled={!payrollReady} onClick={() => setExportOpen((v) => !v)}
          >
            <Download size={14} aria-hidden /> {t("timecard.export")} <ChevronDown size={12} aria-hidden />
          </button>}
          {canExport && exportOpen && (
            <div className="tcx-menu" onClick={() => setExportOpen(false)}>
              <button className="button-like" onClick={() => setEntriesExportOpen(true)}>{t("timeexport.title")}</button>
              <button
                className="button-like"
                disabled={!payrollReady || paidRows.length === 0}
                onClick={() =>
                  downloadText(
                    buildTimecardCsv(exportPayload()),
                    `timecard-${personName.toLowerCase().replace(/\s+/g, "-")}-${range.startIso.slice(0, 10)}.csv`,
                    "text/csv;charset=utf-8",
                  )
                }
              >
                {t("timecard.exportCsv")}
              </button>
              <button
                className="button-like"
                disabled={!payrollReady || paidRows.length === 0}
                onClick={() =>
                  void navigator.clipboard.writeText(buildTimecardTsv(exportPayload()))
                }
              >
                {t("timecard.copyForSheets")}
              </button>
              <button
                className="button-like"
                disabled={!payrollReady || paidRows.length === 0}
                onClick={() =>
                  printTimesheet({
                    personName,
                    periodLabel: range.label,
                    shifts: paidRows,
                    ...split,
                  })
                }
              >
                {t("timecard.printPdf")}
              </button>
            </div>
          )}
          {canEdit && (
            <button
              className="button-like active-pill"
              onClick={() => setAdding((v) => (v == null ? "now" : null))}
            >
              {adding != null ? t("timecard.close") : t("timecard.addEntry")}
            </button>
          )}
        </div>
      </div>

      {isLead && (
        <label className="tcx-removed-toggle">
          <input
            type="checkbox"
            checked={showRemoved}
            onChange={(e) => setShowRemoved(e.target.checked)}
          />
          {t("timecard.showRemoved")}
        </label>
      )}

      {adding != null && canEdit && (
        <ShiftEditor
          mode="add"
          shift={null}
          profileId={personId}
          projects={projects}
          costCodes={costCodes}
          defaultInAt={adding === "now" ? undefined : adding}
          onDone={() => setAdding(null)}
        />
      )}

      {shifts.isError && (
        <QueryError
          error={shifts.error}
          onRetry={() => void shifts.refetch()}
          label={t("timecard.loadError")}
        />
      )}
      {shifts.isLoading && <SkeletonList rows={3} />}

      {/* Day cards — every day in the range, empty ones included. */}
      {!shifts.isLoading &&
        rangeDays(range).map((day) => {
          const list = byDay.get(day) ?? [];
          const paid = list.filter((s) => s.status !== "voided");
          const dayTotal = paid.reduce((t, s) => t + shiftHours(s), 0);
          const isOpen = openDays.has(day) || mode === "day";
          const evs = eventsByDay.get(day) ?? [];
          const label = new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
            weekday: "short",
            month: "numeric",
            day: "numeric",
          });
          return (
            <div key={day} className={`tcx-day${list.length === 0 ? " empty" : ""}`}>
              <button
                type="button"
                className="tcx-day-head"
                aria-expanded={isOpen}
                onClick={() =>
                  setOpenDays((prev) => {
                    const next = new Set(prev);
                    if (next.has(day)) next.delete(day);
                    else next.add(day);
                    return next;
                  })
                }
              >
                <span>{label}</span>
                <span className="tcx-day-total">
                  {list.length > 0 ? fmtHours(dayTotal) : "—"}
                  <ChevronDown
                    size={14}
                    aria-hidden
                    style={{
                      transform: isOpen ? "rotate(180deg)" : "none",
                      transition: "transform .15s",
                    }}
                  />
                </span>
              </button>
              {isOpen && (
                <div className="tcx-day-body">
                  {evs.length > 0 && (
                    <p className="muted" style={{ fontSize: 11.5, margin: "0 0 6px" }}>
                      {evs.length === 1
                        ? t("timecard.windowsInstalled.one")
                        : t("timecard.windowsInstalled.many", { count: evs.length })}{" "}
                      {evs
                        .map(
                          (ev) =>
                            `${ev.opening?.opening_code ?? "?"}` +
                            (ev.minutes != null ? ` ${ev.minutes}m` : "") +
                            (ev.quality_grade != null ? ` · G${ev.quality_grade}` : ""),
                        )
                        .join(", ")}
                    </p>
                  )}
                  {list.map((s) => (
                    <PunchCard
                      key={s.id}
                      shift={s}
                      isLead={canApprove}
                      isSup={isSup}
                      canEdit={canEdit}
                      projects={projects}
                      costCodes={costCodes}
                      reject={{ ...reject, error: reject.error }}
                    />
                  ))}
                  {list.length === 0 && (
                    <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                      {t("timecard.noEntries")}
                      {canEdit && (
                        <button
                          className="button-like"
                          style={{ marginLeft: 8, fontSize: 11.5, padding: "2px 8px" }}
                          onClick={() => setAdding(`${day}T07:00:00`)}
                        >
                          {t("timecard.add")}
                        </button>
                      )}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
    </div>
  );
}
