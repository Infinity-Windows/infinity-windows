// Role-aware "app guide": a plain-English "what it is + how to use it" blurb for
// every tab/destination in the app, plus the minimum role that can reach it.
//
// This mirrors the canonical nav registry in app/src/lib/nav.ts (each NavDest's
// `to` + `minRole`). It is duplicated here — rather than imported — because the
// Edge Functions run under Deno and cannot import the React nav module (it pulls
// in lucide-react/JSX). A vitest guard (app/src/lib/appGuide.test.ts) cross-checks
// this table against the real NAV so the two can never silently drift.
//
// Like _shared/knowledge.ts, this module is intentionally import-free and touches
// no Deno / DOM / Node globals, so it type-checks and runs identically in every
// environment (Deno edge fn, Vite client, vitest) and stays testable.

export type GuideRole = "installer" | "foreman" | "supervisor" | "owner";

export interface AppGuideEntry {
  /** Registry path (matches nav `to`). */
  path: string;
  /** Human label as it appears in the menu/nav. */
  label: string;
  /** Minimum role that may see/reach this destination (matches nav `minRole`). */
  minRole: GuideRole;
  /** Short "what it is + how to use it" blurb for the AI to explain the tab. */
  blurb: string;
}

const RANK: Record<GuideRole, number> = {
  installer: 0,
  foreman: 1,
  supervisor: 2,
  owner: 3,
};

/**
 * Rank a role for a single `>=` access comparison. Mirrors `roleRank` in
 * app/src/lib/install/types.ts EXACTLY — including the legacy aliases
 * (lead→foreman, admin→supervisor, big_boss→owner) — so nav, route guards and
 * this guide can never disagree on an unknown/legacy role. Unknown/null → 0
 * (installer floor) so a missing/legacy profile can never over-expose.
 */
export function guideRank(role?: string | null): number {
  switch (role) {
    case "owner":
    case "big_boss":
      return 3;
    case "supervisor":
    case "admin":
      return 2;
    case "foreman":
    case "lead":
      return 1;
    case "installer":
      return 0;
    default:
      return 0;
  }
}

/**
 * The full app guide, one entry per navigable destination, ordered roughly by
 * how a crew member moves through the app (daily loop first, then manager and
 * office tools). `minRole` mirrors the nav registry so filtering here matches
 * what a role can actually reach in the UI.
 */
export const APP_GUIDE: AppGuideEntry[] = [
  { path: "/current-work", label: "Current Work", minRole: "installer", blurb: "Start custom units or prep time (job work that isn't on one unit) on your current job. Join helpers and capture dimensions, conditions, and accomplishments. Each job has a Custom Data tab." },
  // ---- Open to everyone (installer floor): the daily job loop -------------
  {
    path: "/",
    label: "Home",
    minRole: "installer",
    blurb:
      "Where everyone lands. On the new design this is the Workday (the menu calls it Work): Start your work day at the top, then Break and Clock out once on the clock; pick the job, pick the activity (RO checked, Flashing and the rest), and tap a unit to start its timer. Each unit shows the lead and crew the Plan put on it, and opening one shows its details. On the classic design it is the older Home: clock in/out, the term of the day, your active install, points and your jobs.",
  },
  {
    path: "/my-work",
    label: "My Work",
    minRole: "installer",
    blurb:
      "Your personal install queue — the next ready window/door is at the top. Tap an item to open it; finish one and the next moves up.",
  },
  {
    path: "/clock",
    label: "Time",
    minRole: "installer",
    blurb:
      "The classic design's clock screen. On the new design nobody starts a day here: the day starts on Work (sign today's toolbox talk, then choose the job), activities are picked on the Workday, and Break and Clock out are on the clock badge at the top of every screen. Send a person here only if they are on the classic design.",
  },
  {
    path: "/learn",
    label: "Learn",
    minRole: "installer",
    blurb:
      "The window/door glossary and daily practice drills. Look up a term or a type, or run a quick quiz to sharpen up between jobs.",
  },
  {
    path: "/learning/time",
    label: "Learning time",
    minRole: "supervisor",
    blurb:
      "How long each person has spent in Learn and on what, and which training videos they actually watched through. Read it to notice somebody going above and beyond; it counts only time the screen was in front of them.",
  },
  {
    path: "/points",
    label: "Points",
    minRole: "installer",
    blurb:
      "Your score and tier — check here to see where you stand.",
  },
  {
    path: "/safety",
    label: "Safety",
    minRole: "installer",
    blurb:
      "Toolbox talks and safety guidance. Read the current talk and acknowledge it; a foreman may ask the crew to review one before starting.",
  },
  {
    path: "/scan",
    label: "Scan",
    minRole: "installer",
    blurb:
      "Scan a window/door QR or slot label to pull up that unit or location. Use it to find a unit, confirm what's in a slot, or move/stage units in the warehouse.",
  },
  {
    path: "/studio",
    label: "Studio",
    minRole: "supervisor",
    blurb:
      "Design studio for building models: start a blank project or open a job's model, draw the planset in 2D (6-inch snap), and the 3D builds itself. Windows and doors come from the unit catalog; linked projects publish straight to the job's interactive map.",
  },
  {
    path: "/data",
    label: "Data",
    minRole: "supervisor",
    blurb:
      "In the new design, follow a job's recorded payroll back to original activity evidence, see classified/unknown/conflicted coverage and unit-area exclusions. General overhead stays separate. Classic keeps the existing reports here; the new design keeps those reports under Summary. Historical breaks, unverified dimensions and unaccepted final QC are disclosed rather than guessed.",
  },
  {
    path: "/activities",
    label: "Recent Activities",
    minRole: "foreman",
    blurb:
      "Review the crew's recorded work activities by day: who did what, on which job and unit, for how long, with machinery time marked. Filter by pay period, job, activity or person. Open a row to correct its times, outcome or notes with a reason, and to see its correction history. Corrections change the recorded activity only, not the timecard.",
  },
  {
    path: "/summary",
    label: "Summary",
    minRole: "supervisor",
    blurb:
      "The preserved company reports: blocks by reason, rework, job labor, estimating coverage and evidence health, crew on-tool time, and data quality, with all existing filters and source ledgers. Available through the new design's More menu and Data page.",
  },
  {
    path: "/storage",
    label: "Storage",
    minRole: "installer",
    blurb:
      "The old container-hub address. It redirects to Warehouse, where every conex, crate and the warehouse itself sit on one grid with what is inside each and how long it has sat there. Any crew member edits a container's details and checks packages in by ticking a list. Adding a container, archiving an empty one, turning a bay off and printing posters are for a foreman and up (ADR-0007, amended 2026-12-04). Every package keeps its full history.",
  },
    {
    path: "/warehouse",
    label: "Warehouse",
    minRole: "installer",
    blurb:
      "The warehouse hub — find units, see slot addresses, and pull per-job pick lists. Use it to locate units and see where stock lives.",
  },
  {
    path: "/projects",
    label: "Jobs",
    minRole: "installer",
    blurb:
      "The job list. Open a job to see its plan, its units and its details.",
  },
  {
    path: "/jobs/history",
    label: "Job history",
    minRole: "supervisor",
    blurb:
      "Finished and cancelled jobs, with everything they ever tracked. Open one to read it, reopen it if the site calls back; nothing about a finished job is deleted.",
  },
  {
    path: "/ask",
    label: "Ask",
    minRole: "installer",
    blurb:
      "That's me — Forge AI. Ask about jobs, schedules, a window type, where a unit is, or how to use any part of the app. I answer from company notes and live data you're allowed to see.",
  },
  {
    path: "/notifications",
    label: "Notifications",
    minRole: "installer",
    blurb:
      "Your alerts — schedule changes, mentions in job chat, and assignments. Check it to stay on top of what changed.",
  },
  {
    path: "/search",
    label: "Search",
    minRole: "installer",
    blurb:
      "Search across units, jobs and locations. Type a code or name to jump straight to what you're looking for.",
  },
  {
    path: "/review",
    label: "Memo review",
    minRole: "installer",
    blurb:
      "Review and confirm the voice memo transcribed after your install. Fix anything mis-heard so the install record and tips stay accurate.",
  },
  {
    path: "/my-schedule",
    label: "My Schedule",
    minRole: "installer",
    blurb:
      "Your published schedule — which job you're on which days, your start time, crewmates, and the truck/travel tied to it. Read-only; the office sets it.",
  },
  {
    path: "/travel",
    label: "Travel",
    minRole: "installer",
    blurb:
      "Out-of-town trip details tied to your jobs — destination, dates and who's going. Check it when a job needs travel.",
  },
  {
    path: "/photos",
    label: "Photos & receipts",
    minRole: "installer",
    blurb:
      "Job photos and receipts. Attach proof photos to an install or upload a receipt against a job.",
  },
  {
    path: "/toolbox-history",
    label: "Toolbox talk history",
    minRole: "installer",
    blurb: "Past safety toolbox talks and who acknowledged them.",
  },
  {
    path: "/daily-logs",
    label: "Daily logs",
    minRole: "installer",
    blurb:
      "Every job's daily log, across every day you reach — what the crew worked on, stage progress, photos, and how many units are done or remaining. Log today, or open a past one to review or edit.",
  },
  {
    path: "/values",
    label: "My values",
    minRole: "installer",
    blurb:
      "The monthly core-value review (20261106000000): score a few people you worked beside, 1-10 on each of the eight values, plus an optional comment. Confidential — the owner can see your name on it, the person you score never does. Also shows your own rolling and all-time numbers and any frozen quarterly rating.",
  },
  {
    path: "/values/owner",
    label: "Values review matrix",
    minRole: "owner",
    blurb:
      "Owner-only: named, raw monthly core-value review data for everyone — who scored whom, their comments, and the monthly scheduler on/off switch.",
  },
  {
    path: "/stuck",
    label: "Stuck writes",
    minRole: "installer",
    blurb:
      "Work this phone saved but could not send — a clock punch, a photo, packages checked out. Normally empty. When something is here you can try it again or throw it away. It only ever shows this device's own stuck items.",
  },
  {
    path: "/diagnostics",
    label: "Diagnostics",
    minRole: "installer",
    blurb:
      "What this phone knows about its connection: online, weak or no signal, when it last heard from the database, what is waiting to send, which jobs are saved on it, and what the connection did this session. Copy the report into a message when something didn't save.",
  },
  {
    path: "/suggestions",
    label: "Suggestions",
    minRole: "installer",
    blurb:
      "Your direct line about the app itself. Something broken, or something it should do — say it here and it lands on the owners' list. You keep your own reports and can watch them get resolved.",
  },
  {
    path: "/settings",
    label: "Settings",
    minRole: "installer",
    blurb: "App settings and preferences for your account and device.",
  },
  // ---- Foreman+ (managers): coordination, warehouse ops, quality ----------
  {
    path: "/team",
    label: "Team",
    minRole: "foreman",
    blurb:
      "Who is on which units across a job. Who works on what is set in the job's Plan and on Scheduling, not here.",
  },
  {
    path: "/timecard",
    label: "My timecard",
    minRole: "installer",
    blurb:
      "Your own hours — day, week or pay period, with overtime split out and a printable timesheet. Read-only; a lead fixes punches from Team timecards.",
  },
  {
    path: "/team-timecards",
    label: "Team timecards",
    minRole: "foreman",
    blurb:
      "The whole crew's time: who is on the clock right now, week hours per person, punches waiting for approval, and the payroll export. Tap a member to view and edit their timecard.",
  },
  {
    path: "/issues",
    label: "Issues",
    minRole: "foreman",
    blurb:
      "Open problems and blockers across jobs — damage, missing parts, site issues. Triage, assign, and close them as they're resolved.",
  },
  {
    path: "/service",
    label: "Servicing",
    minRole: "installer",
    blurb:
      "Repair visits for active or completed jobs. Choose a saved or custom unit, track unit/prep/travel time, capture voice/video/photos, and export the service report and hours. Supervisors review shared trip costs; lodging requests appear in the assigned supervisor’s chat mentions.",
  },
  {
    path: "/qc",
    label: "Quality",
    minRole: "foreman",
    blurb:
      "Quality-control sign-off on completed installs. Review the install and photos, then pass or flag it — points release to the installer on a pass.",
  },
  {
    path: "/analytics",
    label: "Analytics",
    minRole: "foreman",
    blurb:
      "Operational dashboards — install throughput, quality and productivity trends. Use it to spot where things are slowing down.",
  },
  {
    path: "/crew",
    label: "Roster",
    minRole: "supervisor",
    blurb:
      "The people roster — crew members, roles and skill levels. Use it to see who's available and how skilled they are.",
  },
  {
    path: "/receive",
    label: "Receive",
    minRole: "installer",
    blurb:
      "The old unit intake — retired. The address still works and walks you to where receiving lives now: labels plan and print from the job's Warehouse tab, and everything at the truck happens on Tag packages.",
  },
  {
    path: "/catalog",
    label: "Catalog",
    minRole: "foreman",
    blurb:
      "The window/door type catalog — codes, sizes, difficulty and saved install tips. Browse or edit type details here.",
  },
  {
    path: "/takeoffs",
    label: "Takeoffs",
    minRole: "installer",
    blurb:
      "A job's supplies, bundled by the warehouse for a named person. Foremen request or build them; the warehouse answers with a rough when and marks them ready; picking one up logs every line against the job — pickup IS the take.",
  },
  {
    path: "/warehouse/3d",
    label: "Container in 3D",
    minRole: "installer",
    blurb:
      "A container's shell in 3D — look, orbit, zoom. Coming from a package, the zone where it sits glows (front/middle/back of a conex, compass corner of the warehouse). The map, not the pen: nothing here can be moved.",
  },
  {
    path: "/projects/:projectId/model",
    label: "Walk the 3D model",
    minRole: "installer",
    blurb:
      "A job's building in 3D, read-only — look, orbit, zoom, and tap a window or door to see its mark and size. Opens from the job's Maps Interactive tab when a supervisor has built a Studio model. Works from a cached copy with no signal. The map, not the pen: nothing here can be moved.",
  },
  {
    path: "/unit",
    label: "Unit card",
    minRole: "installer",
    blurb:
      "One window or door on one job, its pieces as tiles, and every fact a chip you tap to change: job, window number, piece count, each piece's label, part number and note. A piece can be moved to another window or another job with a warning, never a refusal, and every change shows an Undo. The history at the bottom lists what happened to the unit; your own lines can be undone the same day, a foreman can undo any line (ADR-0008).",
  },
  {
    path: "/storage/tag",
    label: "Tag packages",
    minRole: "installer",
    blurb:
      "At the truck: stick a sticker on each package and say which window it belongs to, which piece it is (the label's \"#16 2/3\"), and which job. Until a package is tagged, nobody can be told where it is.",
  },
  {
    path: "/storage/out",
    label: "Set aside / check out",
    minRole: "installer",
    blurb:
      "Two endings for the same picker. Set aside puts a job's packages on its own shelf so they go out together; check out takes them to the job with a reason. Taking a package tagged for another job warns you and asks why.",
  },
  {
    path: "/warehouse/send",
    label: "Send a job to site",
    minRole: "installer",
    blurb:
      "Every unit of one job that is here, ticked to go to the job site; untick one to keep it back. Moving writes the same checked-out line a check-out does. Under it, Unit Movement Finalized closes the job's material story once nothing is left in a box (foreman and up), with the Boneyard as the way past any leftovers.",
  },
  {
    path: "/warehouse/history",
    label: "Warehouse history",
    minRole: "installer",
    blurb:
      "The jobs whose unit movement was finalized: off the warehouse page, kept here with every package and ledger line to read, and a foreman can reopen one if something comes back.",
  },
  {
    path: "/storage/arrive",
    label: "Arrival check",
    minRole: "installer",
    blurb:
      "What actually turned up at the job, and what turned up broken. Optional — only worth doing when something looks wrong. Marking a package damaged raises an urgent issue naming it, so a replacement gets ordered the same day.",
  },
  {
    path: "/supplies",
    label: "Supplies",
    minRole: "installer",
    blurb:
      "Consumable supplies (tape, shims, sealant). Each one has a home spot so you know where to go, and a rough count shown with the date it was last counted. Take what you need — how many and which job — in three taps. Foremen can also request material for a job ahead of time.",
  },
  // ---- Supervisor+ --------------------------------------------------------
  {
    path: "/knowledge",
    label: "AI Knowledge",
    minRole: "supervisor",
    blurb:
      "Manage what Forge AI knows — upload/refresh the company Obsidian vault notes that ground my answers. PIN-gated.",
  },
  {
    path: "/scheduling",
    label: "Scheduling",
    minRole: "foreman",
    blurb:
      "The crew board and calendar: who is on which job, day by day. Foremen see the week's plan; supervisors and up move people, seed the board from yesterday's crew, and publish changes to the crew's phones.",
  },
  {
    path: "/vehicles",
    label: "Vehicles",
    minRole: "supervisor",
    blurb:
      "The fleet — trucks and machinery, service due dates, and which vehicle is tied to which schedule. Use it to keep the fleet serviced and assigned.",
  },
  {
    path: "/heartbeat",
    label: "Heartbeat",
    minRole: "supervisor",
    blurb:
      "A company-wide health/status overview. Use it for a quick read on how the whole operation is running.",
  },
  {
    path: "/admin",
    label: "Admin",
    minRole: "supervisor",
    blurb:
      "Account administration — approve users, set roles, and manage access. Use it to onboard crew and control permissions.",
  },
  {
    path: "/access",
    label: "Crew access",
    minRole: "supervisor",
    blurb:
      "Add a new crew member yourself: pick their name and what they can do, then text them a one-time code that sets up their login. Also where you cancel a code, send someone a fresh one if they forget their password, and switch off access for anyone who leaves.",
  },
  {
    path: "/cost-codes",
    label: "Cost codes",
    minRole: "supervisor",
    blurb:
      "The cost-code library that time and costs are booked against. Manage the codes crews clock into.",
  },
  {
    path: "/receipts",
    label: "Receipts",
    minRole: "supervisor",
    blurb:
      "Every receipt the crew has snapped, machine-read then human-confirmed. Filter by month, job, or category, flip the bill-to-customer flag or the category, mark one reviewed, and export the filtered list as CSV plus a zip of the images.",
  },

  // ---- Owner only ---------------------------------------------------------
  {
    path: "/costing",
    label: "Cost",
    minRole: "owner",
    blurb:
      "Job costing and margin — bids/revenue, the cost ledger, change orders and computed margin per job. Owner-only financial view.",
  },
  {
    path: "/ai-spend",
    label: "AI spend",
    minRole: "owner",
    blurb:
      "What the AI assistant costs, and the limits that stop it running away — spend so far this month, who is using it, the per-person daily allowance and the company ceiling. Owner-editable.",
  },
  {
    path: "/account/builders",
    label: "Builder logins",
    minRole: "owner",
    blurb:
      "Invite a builder or GC to their own STG Windows & Doors login, and grant them the specific jobs they may see (job progress and calendar only — never a crew screen). Also where you revoke a not-yet-claimed invite. Owner-only.",
  },
];

/**
 * How the AI may surface open issues, matching the in-app Issues gate.
 * - "company": the whole open-issues list (foreman+, who can open the Issues tab).
 * - "own-jobs": only issues on jobs the user is on (installers — they can't open
 *   the tab, so they must never receive company-wide issues).
 * - "none": nothing to show (an installer who is on no jobs).
 */
export type IssuesScope = "company" | "own-jobs" | "none";

/** Decide an asking user's issues scope from their role and how many jobs
 * they're on. Foreman+ (rank ≥ 1) → company-wide; installers → own jobs only. */
export function issuesScopeForRole(
  role: string | null | undefined,
  onJobCount: number,
): IssuesScope {
  if (guideRank(role) >= 1) return "company";
  return onJobCount > 0 ? "own-jobs" : "none";
}

/**
 * Screens the assistant is no longer told about. Their routes still open (old
 * links must not break), so they stay in the table above, which mirrors the
 * nav registry. But a screen the crew was told is retired must not come back
 * as advice: on 2026-12-04 the assistant sent Matthew to "Scan" a unit's
 * label days after Release 1 took the Scan tile and links away. Retiring a
 * feature means adding its path here in the same change.
 */
// The 3D walk opened from the Maps Interactive tab, whose button went with
// the same release; nothing in the app leads to it now.
//
// The second row is not retired yet. The owner marked each of these "Delete"
// in his feature review (2026-12-02) because its work is moving into the job
// or into the Workday's activities, and Matthew's call (2026-12-04) is that
// the assistant stops describing them now rather than teach the crew screens
// that are on their way out. They still open for anyone who goes to them.
// When one is rebuilt inside the job, describe it there, not here.
export const RETIRED_FROM_AI: ReadonlySet<string> = new Set([
  "/scan", "/studio", "/review", "/projects/:projectId/model",
  "/issues", "/qc", "/photos", "/receipts", "/cost-codes",
]);

/** Filter the guide to the destinations a role can actually reach. */
export function appGuideForRole(role?: string | null): AppGuideEntry[] {
  const rank = guideRank(role);
  return APP_GUIDE.filter((e) => rank >= RANK[e.minRole] && !RETIRED_FROM_AI.has(e.path));
}

/**
 * Render a role-filtered guide as a compact, clearly-labelled text block for the
 * grounding context. One line per tab: "Label (path): blurb". Returns "" when the
 * list is empty so callers can omit the section entirely.
 */
export function renderAppGuide(entries: AppGuideEntry[]): string {
  if (entries.length === 0) return "";
  return entries.map((e) => `- ${e.label} (${e.path}): ${e.blurb}`).join("\n");
}
