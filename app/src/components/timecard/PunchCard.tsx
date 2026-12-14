import { VoiceInput } from "../voice/VoiceInput";
// One punch, Horizon style: card with a left accent rail, job on top, cost
// code under it, mono time range, duration flush right, amber break line
// nested below. All of Infinity's per-punch truth stays on the card — status,
// injury, crew time-flag, reject reason, edit history, runaway warning — and
// the per-punch Approve / Reject / Edit actions live at the bottom edge.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Coffee } from "lucide-react";
import { formatApiError } from "../../lib/errors";
import { useT, type TKey } from "../../lib/i18n";
import { getMyProfile } from "../../lib/install/api";
import { sendPush } from "../../lib/permissions/pushServer";
import {
  elapsedWorkSeconds,
  restoreShift,
  shiftHours,
  type TimeShift,
} from "../../lib/timeclock";
import { describeDuration, needsFinishTime, shiftGuard } from "../../lib/shiftGuard";
import { ShiftEditor, ShiftHistory, type CostOpt, type ProjectOpt } from "./ShiftEditor";
import { fmtHours, fmtTime } from "./format";

/** The raw DB status word, translated for display — never rendered as-is. */
const STATUS_KEY: Record<TimeShift["status"], TKey> = {
  open: "timecard.status.open",
  submitted: "timecard.status.submitted",
  approved: "timecard.status.approved",
  rejected: "timecard.status.rejected",
  needs_finish: "timecard.status.needsFinish",
  voided: "timecard.status.voided",
};

/**
 * The reason behind a "time needs review" mark (time_shifts.review_reason,
 * 20261028000000), translated. A code this screen has not been taught yet
 * gets the generic line — never the code itself.
 */
const REVIEW_REASON_KEY: Record<string, TKey> = {
  clock_unchecked: "timecard.review.clock_unchecked",
  clock_off: "timecard.review.clock_off",
  tap_after_arrival: "timecard.review.tap_after_arrival",
  tap_too_old: "timecard.review.tap_too_old",
  tap_out_of_order: "timecard.review.tap_out_of_order",
  overlaps_previous_shift: "timecard.review.overlaps_previous_shift",
  previous_shift_open: "timecard.review.previous_shift_open",
  break_end_without_break: "timecard.review.break_end_without_break",
};

function reviewReasonKey(code: string): TKey {
  return REVIEW_REASON_KEY[code] ?? "timecard.review.unknown";
}

interface PunchCardProps {
  shift: TimeShift;
  isLead: boolean;
  isSup: boolean;
  canEdit?: boolean;
  projects: ProjectOpt[];
  costCodes: CostOpt[];
  reject: { isPending: boolean; mutate: (args: { id: string; reason: string }) => void; error?: unknown };
}

export function PunchCard({ shift: s, isLead, isSup, canEdit = false, projects, costCodes, reject }: PunchCardProps) {
  const t = useT();
  const qc = useQueryClient();
  // Deleting and restoring a punch: supervisors, and since 2026-12-04 a
  // foreman wherever they can already edit the card (installers, themselves).
  const canVoid = isSup || (isLead && canEdit);
  const [editing, setEditing] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);

  // T3: the persistent restore path for the "Show removed" list, once the
  // five-second Undo toast on the delete itself has already expired.
  const me = useQuery({ queryKey: ["myProfile"], queryFn: getMyProfile });
  const isMine = Boolean(me.data?.id) && me.data?.id === s.profile_id;
  const restore = useMutation({
    mutationFn: () => restoreShift(s.id),
    onSuccess: () => {
      // K4: a punch coming BACK moves somebody's hours exactly as much as one
      // going away did, and the delete already pushed. Tell them both halves.
      if (!isMine) {
        // Same caller-language caveat as TimecardPanel's revert push — see
        // the comment there.
        void sendPush({
          profileIds: [s.profile_id],
          title: t("timecard.push.restoredTitle"),
          body: t("timecard.push.restoredBody"),
          tag: `timecard-restored-${s.id}`,
          url: "/timecard",
        });
      }
      qc.invalidateQueries({ queryKey: ["teamShifts"] });
      qc.invalidateQueries({ queryKey: ["timecardMine"] });
      qc.invalidateQueries({ queryKey: ["timecardPanel"] });
      qc.invalidateQueries({ queryKey: ["unfinishedShifts"] });
    },
  });

  const voided = s.status === "voided";
  const removedReason = s.voided_reason ?? s.edited_note;
  const open = !s.clock_out_at;
  const guard = shiftGuard(s, Date.now());
  const railClass = voided
    ? "tcx-punch voided"
    : s.status === "approved"
      ? "tcx-punch ok"
      : s.status === "rejected"
        ? "tcx-punch bad"
        : "tcx-punch";

  return (
    <div className={railClass}>
      <div className="tcx-punch-main">
        <div className="tcx-punch-head">
          <span className="tcx-punch-job">
            {s.projects?.job_code ?? t("timecard.noJob")}
            {voided && <span className="tcx-chip bad">{t("timecard.deleted")}</span>}
          </span>
          <span className={`tcx-dur${open && !voided ? " live" : ""}`}>
            {open && !voided
              ? describeDuration(elapsedWorkSeconds(s) | 0)
              : fmtHours(shiftHours(s))}
          </span>
        </div>
        {s.cost_codes && (
          <div className="tcx-punch-code">
            {s.cost_codes.code} · {s.cost_codes.label}
          </div>
        )}
        {!s.project_id && s.source_import?.original.Project && <p className="muted" style={{ fontSize: 13 }}>{t("timeexport.importedJob", { job: s.source_import.original.Project })}</p>}
        <div className="tcx-punch-times">
          {fmtTime(s.clock_in_at)} – {open ? t("timecard.active") : fmtTime(s.clock_out_at)}
        </div>
        {s.break_seconds > 0 && (
          <div className="tcx-break">
            <Coffee size={12} aria-hidden />
            {t("timecard.onBreaksExcluded", { h: fmtHours(s.break_seconds / 3600) })}
          </div>
        )}
        {/* T4: the server closed this one on its own, not the person. */}
        {!voided && s.closed_reason && (
          <div className="muted" style={{ fontSize: 11.5, fontStyle: "italic" }}>
            {s.closed_reason === "auto-closed by next clock-in"
              ? t("timecard.autoClosed")
              : s.closed_reason}
          </div>
        )}

        <div className="tcx-punch-status" style={{ fontSize: 11.5 }}>
          <span className={`tcx-status ${s.status}`}>
            {needsFinishTime(s) ? t("timecard.needsFinishTime") : t(STATUS_KEY[s.status])}
          </span>
          {s.injured && <span className="tcx-chip bad">{t("timecard.injury")}</span>}
          {s.injured && s.injury_note && (
            <span className="muted" style={{ fontSize: 12 }}>
              &ldquo;{s.injury_note}&rdquo;
            </span>
          )}
          {/* The crew member answered "No" to "is your time correct?" at
              clock-out — the day is theirs to dispute; the office sees it here. */}
          {s.time_confirmed === false && (
            <span className="tcx-chip bad">{t("timecard.timeFlagged")}</span>
          )}
          {/* Release 0 (K0.4/K0.5): the server's own mark — the phone's tap
              time could not be trusted so pay used the time the punch reached
              Forge, or a break end arrived with no break running. The code is
              translated here; one nobody has taught this screen yet still
              shows a plain line rather than the code itself. */}
          {s.review_reason && (
            <span className="tcx-chip bad">{t("timecard.needsReview")}</span>
          )}
          {/* Q3/T2: "edited by <name>" on the row itself, muted — not just a
              generic "adjusted" flag. Supervisors get the same line as a
              button that opens the full per-field history. */}
          {s.edited_by &&
            (isSup ? (
              <button
                className="tcx-chip link"
                onClick={() => setHistoryOpen((v) => !v)}
              >
                {t("timecard.editedByHistory", { name: s.editor?.display_name ?? t("timecard.someone") })}
              </button>
            ) : (
              // .tcx-chip is muted-colored by default (index.css) — exactly
              // the "edited by <name>" muted line T2 asked for.
              <span className="tcx-chip">
                {t("timecard.editedBy", { name: s.editor?.display_name ?? t("timecard.someone") })}
              </span>
            ))}
        </div>
        {/* The reason under the chip, in full: this is read on a phone, where
            a hover tooltip would never be seen. */}
        {!voided && s.review_reason && (
          <div className="warn-text" style={{ fontSize: 11.5 }}>
            {t(reviewReasonKey(s.review_reason))}
          </div>
        )}
        {historyOpen && isSup && <ShiftHistory shiftId={s.id} />}
        {voided && (
          <div className="muted" style={{ fontSize: 11.5 }}>
            <span style={{ fontStyle: "italic" }}>
              {s.voider?.display_name
                ? t("timecard.removedBy", { name: s.voider.display_name })
                : t("timecard.removed")}
              {removedReason && t("timecard.removedReason", { reason: removedReason })}
            </span>
            {canVoid && (
              <button
                className="button-like"
                style={{ marginLeft: 8, fontSize: 11, padding: "1px 8px" }}
                disabled={restore.isPending}
                onClick={() => restore.mutate()}
              >
                {restore.isPending ? t("timecard.restoring") : t("timecard.restore")}
              </button>
            )}
            {restore.isError && (
              <p className="error" style={{ margin: "2px 0 0" }}>
                {formatApiError(restore.error)}
              </p>
            )}
          </div>
        )}
        {!voided && guard.flagged && (
          <div className="warn-text" style={{ fontSize: 11.5 }}>
            {t("timecard.sinceClockInLong", { duration: describeDuration(guard.sinceClockInSeconds) })}
          </div>
        )}
        {/* The revert reason stays visible on the punch until re-approval,
            so a swiped-away push never loses the explanation. */}
        {s.status === "submitted" &&
          s.edited_note?.startsWith("Approval reverted:") && (
            <div className="warn-text" style={{ fontSize: 11.5 }}>
              {s.edited_note}
            </div>
          )}
        {s.status === "rejected" && s.reject_reason && (
          <div className="error" style={{ fontSize: 11.5 }}>
            “{s.reject_reason}”
          </div>
        )}
        {s.note && (
          <div className="muted tcx-punch-description" style={{ fontSize: 12 }}>
            {t("timecard.noteLabel", { note: s.note })}
          </div>
        )}

        {/* Approval is WEEKLY (owner call, 2026-08-11) — the Approve-week
            button lives on the panel's total card. Reject stays per punch:
            a bad punch is a specific punch. Foremen may edit self/installers;
            editing higher roles remains supervisor+ only. */}
        {(isLead || canEdit) && !voided && (
          <div className="row-gap tcx-punch-actions">
            {isLead && s.status !== "rejected" && (
              <button
                className="button-like"
                onClick={() => {
                  setRejecting((v) => !v);
                  setRejectReason("");
                }}
              >
                {t("timecard.reject")}
              </button>
            )}
            {canEdit && (
              <button
                className="button-like"
                onClick={() => setEditing((v) => !v)}
              >
                {editing ? t("timecard.close") : t("timecard.edit")}
              </button>
            )}
          </div>
        )}
        {rejecting && (
          <div className="row-gap" style={{ marginTop: 6 }}>
            <VoiceInput
              type="text"
              style={{ flex: 1 }}
              placeholder={t("timecard.reasonOptional")}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            <button
              className="button-like active-pill"
              disabled={reject.isPending}
              onClick={() => {
                reject.mutate({ id: s.id, reason: rejectReason });
                setRejecting(false);
              }}
            >
              {t("timecard.sendBack")}
            </button>
          </div>
        )}
        {reject.error != null && (
          <p className="error">{formatApiError(reject.error)}</p>
        )}
        {editing && canEdit && !voided && (
          <ShiftEditor
            mode="edit"
            shift={s}
            profileId={s.profile_id}
            projects={projects}
            costCodes={costCodes}
            canDelete={canVoid}
            onDone={() => setEditing(false)}
          />
        )}
      </div>
    </div>
  );
}
