import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Check, CheckCircle2, CircleX, ChevronDown, Clock3, Plus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { getMyProfile, getRealProfile } from "../../lib/install/api";
import { useEffectiveRole } from "../../lib/useEffectiveRole";
import { isSupervisorPlus } from "../../lib/install/types";
import { useLanguage } from "../../lib/i18n";
import {
  listTimeOff,
  requestTimeOff,
  reviewTimeOff,
} from "../../lib/timeOff/api";
import {
  localDay,
  type TimeOffKind,
  type TimeOffRequest,
} from "../../lib/timeOff/model";
import { rangeLengthDays } from "../../lib/schedule/dates";
import { QueryError } from "../ui/States";
import "./timeOff.css";

function dismissalKey(r: TimeOffRequest) {
  return `forge:leave-dismissed:${r.profile_id}:${r.id}:${r.reviewed_at ?? r.created_at}`;
}

function wasDismissed(key: string) {
  try { return localStorage.getItem(key) === "1"; }
  catch { return false; }
}

export function TimeOffPanel({
  team = false,
  compact = false,
  requestSlot,
}: {
  team?: boolean;
  compact?: boolean;
  requestSlot?: HTMLElement | null;
}) {
  const { t, lang } = useLanguage();
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(() => new Set<string>());
  function dismiss(r: TimeOffRequest) {
    const key = dismissalKey(r);
    setDismissed(previous => new Set(previous).add(key));
    try { localStorage.setItem(key, "1"); } catch { /* Session only when storage is unavailable. */ }
  }
  const qc = useQueryClient();
  const [today, setToday] = useState(localDay);
  useEffect(() => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    const updateDay = () => setToday(localDay());
    const timer = window.setTimeout(updateDay, midnight.getTime() - Date.now() + 100);
    window.addEventListener("focus", updateDay);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", updateDay);
    };
  }, [today]);
  const { effectiveRole } = useEffectiveRole();
  const real = useQuery({
    queryKey: ["myRealProfile"],
    queryFn: getRealProfile,
  });
  const me = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });
  const canAct = Boolean(me.data?.id && me.data.id === real.data?.id);
  const manager = team && canAct && isSupervisorPlus(effectiveRole);
  const rows = useQuery({
    queryKey: ["timeOff", team ? "team" : me.data?.id],
    refetchInterval: 60_000,
    queryFn: () => listTimeOff(team ? undefined : me.data!.id),
    enabled: !!me.data,
  });
  const [form, setForm] = useState(false);
  const [kind, setKind] = useState<TimeOffKind>("vacation");
  const [start, setStart] = useState(today),
    [end, setEnd] = useState(today);
  const [saved, setSaved] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const refresh = () => {
    for (const root of [
      "timeOff",
      "mySchedule",
      "workSchedule",
      "scheduleAssignments",
      "scheduleCoverage",
      "scheduleDrafts",
    ])
      void qc.invalidateQueries({ queryKey: [root] });
  };
  const save = useMutation({
    mutationFn: async () => {
      const key = JSON.stringify([kind, start, end]);
      if (request.current?.key !== key)
        request.current = { key, id: crypto.randomUUID() };
      await requestTimeOff(request.current.id, kind, start, end);
    },
    onSuccess: () => {
      setForm(false);
      setSaved(true);
      request.current = null;
      refresh();
    },
  });
  const review = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: "approved" | "declined" | "canceled";
    }) => reviewTimeOff(id, status),
    onSuccess: () => { setCancelId(null); setSaved(false); refresh(); },
  });
  const visible = rows.data ?? [];
  const current = visible.filter(
    (r) =>
      r.status === "approved" && r.start_date <= today && r.end_date >= today,
  );
  const pending = visible.filter((r) => r.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at));
  const openForm = () => {
    setKind("vacation");
    setStart(today);
    setEnd(today);
    setCancelId(null);
    setForm(true);
    setSaved(false);
    save.reset();
  };
  const personal = !team && !compact;
  const active = personal ? visible.filter(r => {
    if (r.status === "pending") return true;
    if (r.end_date < today) return false;
    if (r.status === "approved") return true;
    if (r.status !== "declined") return false;
    const key = dismissalKey(r);
    return !dismissed.has(key) && !wasDismissed(key);
  }).sort((a, b) => a.start_date.localeCompare(b.start_date)) : [];
  const overlap = form && start && end && end >= start && visible.some(r =>
    (r.status === "pending" || r.status === "approved") && r.start_date <= end && r.end_date >= start);
  function dateRange(r: { start_date: string; end_date: string }) {
    const format = new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", {
      month: "short", day: "numeric",
      year: r.start_date.slice(0, 4) !== today.slice(0, 4) || r.end_date.slice(0, 4) !== today.slice(0, 4) ? "numeric" : undefined,
    });
    return format.formatRange(new Date(r.start_date + "T12:00:00"), new Date(r.end_date + "T12:00:00"));
  }

  if (team) {
    if (!pending.length) {
      return rows.error ? <QueryError error={rows.error} onRetry={() => void rows.refetch()} /> : null;
    }
    return (
      <section className="time-off time-off-team">
        <details>
          <summary className="time-off-toggle">
            <CalendarDays size={18} aria-hidden />
            {t("timeOff.teamTitle")}
            <span className="time-off-badge">{t("timeOff.pendingCount", { n: pending.length })}</span>
            <ChevronDown size={17} aria-hidden />
          </summary>
          <div className="time-off-requests">
            {pending.map((r) => (
              <article key={r.id} className="time-off-row">
                <div>
                  <strong>
                    {r.profiles?.display_name ?? t("timeOff.person")}
                  </strong>
                  <p>
                    {t(`timeOff.kind.${r.kind}`)} · {dateRange(r)}
                  </p>
                </div>
                {manager && (
                  <div className="leave-review">
                    <button
                      className="leave-approve"
                      disabled={review.isPending}
                      onClick={() =>
                        review.mutate({ id: r.id, status: "approved" })
                      }
                    >
                      <Check size={15} aria-hidden />{t("timeOff.approve")}
                    </button>
                    <button
                      disabled={review.isPending}
                      onClick={() =>
                        review.mutate({ id: r.id, status: "declined" })
                      }
                    >
                      <X size={15} aria-hidden />{t("timeOff.decline")}
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </details>
        {rows.error && <QueryError error={rows.error} onRetry={() => void rows.refetch()} />}
        {review.error && <QueryError error={review.error} />}
      </section>
    );
  }
  const action = canAct && !form && (compact || rows.data) ? (
    <div className="time-off-actions">
      <button type="button" className="button-like" onClick={openForm}>
        <Plus size={17} aria-hidden />
        {t(compact ? "timeOff.add" : "timeOff.submit")}
      </button>
    </div>
  ) : null;
  const requestButton = requestSlot && action ? createPortal(action, requestSlot) : action;
  if (personal && !active.length && !form && !saved && !rows.error && !review.error) {
    return requestButton;
  }
  return (
    <section className={compact ? "time-off card time-off-compact" : "time-off time-off-personal"}>
      {compact && <h2><CalendarDays size={20} aria-hidden />{t("timeOff.title")}</h2>}
      {requestButton}
      {!form && active.length > 0 && (
        <div className="leave-list">
          {active.map(r => {
            const dates = dateRange(r);
            const waiting = r.status === "pending";
            const declined = r.status === "declined";
            const StatusIcon = declined ? CircleX : waiting ? Clock3 : CheckCircle2;
            return (
              <article key={r.id} className="time-off-notice">
                <div>
                  <strong>{dates}</strong>
                  <span className="leave-kind"> · {t(`timeOff.kind.${r.kind}`)}</span>
                  <span className={`leave-state is-${r.status}`}>
                    <StatusIcon size={14} aria-hidden />
                    {t(declined ? "timeOff.status.declined" : waiting ? "timeOff.status.pending" : "timeOff.approved")}
                  </span>
                </div>
                {canAct && (declined ? (
                  <button className="leave-cancel" aria-label={t("timeOff.dismissFor", { dates })}
                    onClick={() => dismiss(r)}>
                    {t("timeOff.dismiss")}
                  </button>
                ) : cancelId === r.id ? (
                  <div className="leave-decision">
                    <button disabled={review.isPending} onClick={() => setCancelId(null)}>{t("timeOff.keep")}</button>
                    <button disabled={review.isPending} className="leave-confirm"
                      onClick={() => review.mutate({ id: r.id, status: "canceled" })}>
                      {t("timeOff.confirmCancel")}
                    </button>
                  </div>
                ) : (
                  <button className="leave-cancel" aria-label={t("timeOff.cancelFor", { dates })}
                    disabled={review.isPending} onClick={() => setCancelId(r.id)}>
                    {t("timeOff.cancelShort")}
                  </button>
                ))}
              </article>
            );
          })}
        </div>
      )}
      {rows.error && (
        <QueryError error={rows.error} onRetry={() => void rows.refetch()} />
      )}
      {saved && (
        <p role="status" className="time-off-success">
          {t(kind === "sick" ? "timeOff.sickSaved" : "timeOff.requestSaved")}
        </p>
      )}
      {!personal && current.length > 0 && (
        <div className="time-off-away">
          {current.map((r) => (
            <p key={r.id}>
              <strong>
                {t(`timeOff.kind.${r.kind}`)}
              </strong>{" "}
              · {r.start_date} – {r.end_date}
            </p>
          ))}
        </div>
      )}
      {form && canAct && (
        <form
          className="time-off-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!overlap) save.mutate();
          }}
        >
          <div className="time-off-heading">
            <h3>{t(compact ? "timeOff.add" : "timeOff.submit")}</h3>
            <button
              type="button"
              aria-label={t("timeOff.close")}
              onClick={() => setForm(false)}
            >
              <X size={20} />
            </button>
          </div>
          <label>
            {t("timeOff.type")}
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as TimeOffKind)}
            >
              {(["sick", "vacation", "other"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`timeOff.kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="time-off-dates">
            <label>
              {t("timeOff.start")}
              <input
                type="date"
                required
                value={start}
                onChange={(e) => {
                  setStart(e.target.value);
                  if (end < e.target.value) setEnd(e.target.value);
                }}
              />
            </label>
            <label>
              {t("timeOff.end")}
              <input
                type="date"
                required
                min={start}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </div>
          <p className="muted">
            {t("timeOff.calendarDays", {
              n: start && end && end >= start ? rangeLengthDays(start, end) : 0,
            })}
          </p>
          <p>
            {t(kind === "sick" ? "timeOff.sickHelp" : "timeOff.approvalHelp")}
          </p>
          {overlap && <p role="alert">{t("timeOff.overlap")}</p>}
          {save.error && <QueryError error={save.error} />}
          <button
            className="primary"
            disabled={
              save.isPending || !!overlap ||
              !start ||
              !end ||
              end < start ||
              rangeLengthDays(start, end) > 366
            }
          >
            {t(
              save.isPending
                ? "timeOff.saving"
                : kind === "sick"
                  ? "timeOff.report"
                  : "timeOff.submit",
            )}
          </button>
        </form>
      )}
      {review.error && <QueryError error={review.error} />}
      {compact && <Link to="/my-schedule">{t("mySchedule.title")}</Link>}
    </section>
  );
}
