import { serverNowIso } from "../../lib/clockSkew";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useDesign } from "../../lib/design/context";
import { useIsRestoring } from "@tanstack/react-query";
import { useFieldT as useT, type TKey } from "./fieldCatalog";
import { openClockGlobally, useClock } from "../../lib/clockContext";
import { ClockReadNotice } from "../clock/ClockReadNotice";
import { queryClient } from "../../lib/queryClient";
import { useTodayTalk, useToolboxToday } from "../../lib/useToolboxGate";
import { oneTapFits, runOneTap, type OneTapDeps, type OneTapOutcome } from "../../lib/clockOneTap";
import { useWork } from "../../lib/customWork/useWork";
import { nativeStartPayload } from "../../lib/installerWorkflow/nativeDay";
import type { ClockBreakType, ClockButton } from "../../../../supabase/functions/_shared/clockButtons";

/**
 * The one-tap buttons a reply offered (K2.4). Shown only when they fit the
 * person's REAL clock state — the AI cannot see whether a queued clock-out is
 * sitting on this phone, the clock context can. After a tap, the line under
 * the button is the receipt: saved in Forge, saved on this phone, or why
 * nothing happened.
 *
 * NOTHING IS SAID ABOUT THE CLOCK UNTIL IT IS KNOWN. While the shared clock
 * state is still being read — who is signed in, the open shift and this
 * phone's own queued punches (useClock().loading, #644), and the saved copy
 * of the app's data coming back off the phone, which react-query reports as
 * idle rather than loading — `shift` is null because it is not read yet, not
 * because nobody is clocked in. A reply restored when Ask opens lands in
 * exactly that moment, and used to say "You're not clocked in" to a person
 * on the clock. Until then: "Checking your clock…" and no button, the same
 * rule Start day follows (WorkScreen.tsx).
 */
/**
 * Clock in, done for the person (Ammon's capability map: "just do it" once
 * the toolbox talk is signed; Matthew, 2026-12-05). The assistant only named
 * the job. This hands it to the job clock exactly as choosing a job on the
 * Workday does, so the punch, the offline queue and the server's toolbox gate
 * are the ones every other clock-in uses.
 *
 * `fresh` is true only for a reply that just arrived. A reply restored from
 * history never clocks anyone in by itself: it shows a button instead.
 */
/** Tell the conversation, once, what the phone ended up doing. */
function useReport(done: boolean, line: string, onResult?: (line: string) => void) {
  const told = useRef(false);
  useEffect(() => { if (done && !told.current) { told.current = true; onResult?.(line); } });
}

function ClockInAction({ project, activity, unit, fresh, tapOnly, onResult }: { project: { id: string; label: string }; activity?: string | null; unit?: { id: string; label: string; activity: string } | null; fresh: boolean; tapOnly?: boolean; onResult?: (line: string) => void }) {
  const t = useT();
  const clock = useClock();
  const talk = useTodayTalk();
  const signed = useToolboxToday(clock.profileId, !clock.shift || !!activity || !!unit);
  const work = useWork(project.id);
  const [started, setStarted] = useState(false);
  const [activityOn, setActivityOn] = useState(false);
  const activityRan = useRef(false);
  const shift = clock.shift && clock.shift.status === "open" && !clock.shift.clock_out_at ? clock.shift : null;
  const known = talk.isSuccess && (talk.data === null || signed.isSuccess);
  const unsigned = known && talk.data !== null && !signed.data;
  const start = (autoClockIn: boolean) => {
    setStarted(true);
    openClockGlobally({
      projectId: project.id, costCodeId: null, note: null, mode: null, stayOnPage: true, switchToProject: true,
      workdayStart: { label: project.label, onReady: () => undefined, autoClockIn },
    });
  };
  // On another job: the same request is a job switch, done the same way.
  const elsewhere = !!shift && shift.project_id !== project.id;
  const switchJob = () => {
    setStarted(true);
    openClockGlobally({
      projectId: project.id, costCodeId: null, note: null, mode: null, stayOnPage: true, switchToProject: true, autoSwitch: true,
      workdayStart: { label: project.label, onReady: () => undefined },
    });
  };
  const go = fresh && !started && !shift && known && !unsigned;
  const goSwitch = fresh && !started && elsewhere && !shift?.break_started_at;
  useEffect(() => { if (go) start(true); else if (goSwitch) switchJob(); });  // once: both flip `started`
  // "Clock me in, I'm doing setup": the activity they named starts with the
  // clock, as choosing it on the Workday would (Matthew, 2026-12-06). Only
  // once the talk is signed, the server's own rule for any timer; never over
  // work that is already running.
  const startActivity = fresh && (!!activity || !!unit) && !!shift && shift.project_id === project.id && !shift.break_started_at
    && known && !unsigned && !work.loading && !work.active && !!clock.profileId;
  useEffect(() => {
    if (!startActivity || activityRan.current || !shift || !clock.profileId) return;
    activityRan.current = true;
    // A unit activity (R2 named the unit's work record) or the general one said with the clock-in.
    // Never before the clock-in itself: the phone's corrected clock can read a
    // fraction of a second behind the server's punch, and Forge refuses work
    // that starts before its shift (forge-dev, 2026-12-10).
    const now = serverNowIso(), at = Date.parse(shift.clock_in_at) >= Date.parse(now) ? shift.clock_in_at : now;
    const general = nativeStartPayload({ projectId: project.id, shiftId: shift.id, actorId: clock.profileId, active: null, general: activity ?? unit!.activity, id: crypto.randomUUID(), at });
    const data = unit ? { ...general, unit_id: unit.id, stage: unit.activity, description: "" } : general;
    void work.command("start", { ...data, preserve_unit_completion: true, workday_from_clock_in: true }).then(() => setActivityOn(true)).catch(() => undefined);
  });
  useReport(started && !!shift && !elsewhere, `clocked in to ${project.label}`, onResult);
  useReport(activityOn, unit ? `${unit.activity} started on unit ${unit.label}` : `${activity} started`, onResult);
  if (tapOnly) return unsigned && !shift ? <button type="button" className="primary" onClick={() => start(true)}>{t("field.clockIn.openTalk")}</button> : null;

  if (shift) {
    if (!elsewhere) return <span className="field-badge" role="status">✓ {t("field.clockIn.done", { job: project.label })}{activityOn && (unit || activity) ? ` · ${unit ? `${unit.activity} ${unit.label}` : activity}` : ""}</span>;
    return started
      ? <span className="field-badge is-pending" role="status">{t("field.clockIn.switching", { job: project.label })}</span>
      : <button type="button" className="primary" onClick={switchJob}>{t("field.clockIn.switchTap", { job: project.label })}</button>;
  }
  if (!known) return <span className="field-badge is-pending" role="status">{t("field.button.checking")}</span>;
  if (unsigned) return <button type="button" className="primary" title={t("field.clockIn.talk")} onClick={() => start(true)}>{t("field.clockIn.openTalk")}</button>;
  return started
    ? <span className="field-badge is-pending" role="status">{t("field.clockIn.working", { job: project.label })}</span>
    : <button type="button" className="primary" onClick={() => start(true)}>{t("field.clockIn.tap", { job: project.label })}</button>;
}

/**
 * Clock out, done for the person. The assistant asked the two clock-out
 * questions and the answers came with the reply; the job clock saves them
 * with the punch (ClockSheet's own clock-out, offline queue included).
 */
function ClockOutAction({ out, fresh, onResult }: { out: NonNullable<ClockButton["out"]>; fresh: boolean; onResult?: (line: string) => void }) {
  const t = useT();
  const clock = useClock();
  const [started, setStarted] = useState(false);
  const shift = clock.shift && clock.shift.status === "open" && !clock.shift.clock_out_at ? clock.shift : null;
  const start = () => {
    setStarted(true);
    openClockGlobally({
      projectId: null, costCodeId: null, note: null, mode: null, stayOnPage: true,
      autoClockOut: { injured: out.injured, injuryNote: out.injury_note, timeConfirmed: out.hours_right },
    });
  };
  const go = fresh && !started && !!shift;
  useEffect(() => { if (go) start(); });  // once: start() flips `started`
  useReport(started && !shift, "clocked out", onResult);
  if (!shift) return started
    ? <span className="field-badge" role="status">✓ {t("field.badge.clock_out")}</span>
    : <span className="field-badge is-warn" role="status">{t("field.clockOut.notIn")}</span>;
  return started
    ? <span className="field-badge is-pending" role="status">{t("field.clockOut.working")}</span>
    : <button type="button" className="primary" onClick={start}>{t("field.clockOut.tap")}</button>;
}

/**
 * What Forge already did before the reply was written (a break started or
 * ended on the server): a badge above the reply, nothing to tap. The clock on
 * this phone is read again once so the page shows it.
 */
export function ClockBadges({ buttons, fresh = false }: { buttons: ClockButton[]; fresh?: boolean }) {
  const t = useT();
  const clock = useClock();
  const done = buttons.filter((b) => b.result === "done");
  const ran = useRef(false);
  useEffect(() => {
    if (!fresh || !done.length || ran.current) return;
    ran.current = true;
    clock.refresh();
    void queryClient.invalidateQueries({ queryKey: ["myActivePhases"] });
  });
  if (!done.length) return null;
  return <div className="field-badges">{done.map((b) => <span key={b.action} className="field-badge" role="status">✓ {t(`field.badge.${b.action}` as TKey)}</span>)}</div>;
}

/** The reply blurb over the phone's bar: only what still needs a tap. */
export function BlurbActions({ buttons }: { buttons: ClockButton[] }) {
  const b = buttons.find((x) => x.action === "clock_in" && x.project);
  return b?.project ? <ClockInAction project={b.project} fresh={false} tapOnly /> : null;
}

export function ClockButtons({ buttons: all, deps, fresh = false, onResult, onDailyLog }: { buttons: ClockButton[]; deps?: OneTapDeps; fresh?: boolean; onResult?: (line: string) => void; onDailyLog?: () => void }) {
  // Already done by Forge: those are badges above the reply (ClockBadges).
  const buttons = all.filter((b) => b.result !== "done");
  const t = useT();
  const clock = useClock();
  const restoring = useIsRestoring();
  const { design } = useDesign();
  const clockKnown = Boolean(clock.profileId) && !clock.loading && !restoring && !clock.verification?.recoveryRequired;
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<OneTapOutcome | null>(null);

  const tap = async (button: ClockButton, breakType: ClockBreakType | null) => {
    if (!clockKnown) return;
    setBusy(true);
    try {
      const result = await runOneTap(button, clock.shift, breakType, deps);
      setOutcome(result);
      if (result.kind === "done") onResult?.(result.action === "start_break" ? `${breakType ?? button.break_type ?? "a"} break started` : "break ended, back on the clock");
      if (result.kind === "refused") onResult?.(`${button.action} did not happen (${result.reason})`);
      if (result.kind === "open_clock") openClockGlobally();
      if (result.kind === "done") {
        clock.refresh();
        // The server paused or resumed this person's unit timers with the
        // break (the sessions trigger): re-read them, as the clock sheet does.
        void queryClient.invalidateQueries({ queryKey: ["myActivePhases"] });
      }
    } finally {
      setBusy(false);
    }
  };

  // A break whose kind was said, or the end of one, is done for the person as
  // the reply arrives (the capability map: "just do it"). Once, and only for a
  // reply that just came in; a restored reply keeps its button.
  const auto = fresh && clockKnown && !busy && !outcome
    ? buttons.find((b) => (b.action === "end_break" || (b.action === "start_break" && b.break_type)) && !oneTapFits(b.action, clock.shift))
    : undefined;
  // Decided once, when this reply first sees the clock. An "I'm back" that
  // found no break must not end the NEXT break the moment it starts: that
  // ended a lunch after half a second (forge-dev, 2026-12-10).
  const autoRan = useRef(false);
  useEffect(() => {
    if (!fresh || !clockKnown || busy || autoRan.current) return;
    autoRan.current = true;
    if (auto) void tap(auto, null);
  });
  if (!buttons.length) return null;

  const outcomeText = (o: OneTapOutcome): string => {
    if (o.kind === "done") return t(`field.button.done.${o.action}.${o.queued ? "queued" : "saved"}` as TKey);
    if (o.kind === "open_clock") return t("field.button.openedClock");
    return t(`field.button.refused.${o.reason}` as TKey);
  };

  if (!clockKnown) {
    return (
      <section className="field-actions" aria-label={t("field.button.title")} aria-busy="true">
        <span className="field-badge is-pending" role="status">{t("field.button.checking")}</span>
      </section>
    );
  }

  if (clock.verification?.status === "saved" && !clock.shift) {
    return <section className="field-card field-buttons" aria-label={t("field.button.title")}>
      <ClockReadNotice state={clock.verification} onRetry={clock.recheck} savedOffClock />
      <button type="button" onClick={() => openClockGlobally()}>{t("field.openClock")}</button>
    </section>;
  }

  return (
    <section className="field-actions" aria-label={t("field.button.title")}>
      <div className="field-options">
        {buttons.map((b) => {
          // Done: the line below is the receipt; the button has nothing left to do.
          if (outcome?.kind === "done" && outcome.action === b.action) return null;
          // Held for the day's log: the tap starts the log here; nobody is clocked out.
          if (b.result === "log_first") return onDailyLog ? <button key="log" type="button" onClick={onDailyLog}>{t("field.button.dailyLog")}</button> : null;
          if (b.action === "clock_out" && b.out) return <ClockOutAction key={b.action} out={b.out} fresh={fresh} onResult={onResult} />;
          const unfit = oneTapFits(b.action, clock.shift);
          if (unfit?.kind === "refused") {
            return (
              <span key={b.action} className="field-options field-button-unfit">
                <span className="field-badge is-warn" role="status">{t(`field.button.refused.${unfit.reason}` as TKey)}</span>
                <button type="button" onClick={() => openClockGlobally()}>{t("field.openClock")}</button>
              </span>
            );
          }
          // On the new design a day does not start on the old clock sheet (its job
          // list and cost codes are on their way out): it starts on the Workday,
          // after today's toolbox talk (Matthew, 2026-12-05).
          if (b.action === "clock_in" && design === "new" && b.project) return <ClockInAction key={b.action} project={b.project} activity={b.activity} unit={b.unit} fresh={fresh} onResult={onResult} />;
          if (b.action === "clock_in" && design === "new" && !clock.shift) {
            return <Link key={b.action} className="chip primary" to="/">{t("field.button.start_day")}</Link>;
          }
          if (b.action === "start_break" && !b.break_type) {
            // The person did not say which break: offer the two common ones.
            return (
              <span key={b.action} className="field-options">
                <button type="button" className="primary" disabled={busy} onClick={() => void tap(b, "lunch")}>{t("field.button.start_lunch")}</button>
                <button type="button" className="primary" disabled={busy} onClick={() => void tap(b, "rest")}>{t("field.button.start_rest")}</button>
              </span>
            );
          }
          return (
            <button key={b.action} type="button" className="primary" disabled={busy} onClick={() => void tap(b, null)}>
              {t(`field.button.${b.action}` as TKey)}
            </button>
          );
        })}
      </div>
      {outcome && <span role="status" className={outcome.kind === "refused" ? "field-badge is-warn" : outcome.kind === "open_clock" ? "field-badge is-pending" : "field-badge"}>{outcome.kind === "done" ? (outcome.queued ? outcomeText(outcome) : `✓ ${t(`field.badge.${outcome.action}` as TKey)}`) : outcomeText(outcome)}</span>}
    </section>
  );
}
