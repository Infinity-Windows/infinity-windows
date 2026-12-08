import type { ComponentType } from "react";
import type { TKey } from "./i18n/catalog";
import {
  Activity,
  AlertTriangle,
  Lightbulb,
  BarChart3,
  Bell,
  BookOpen,
  BrainCircuit,
  Camera,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  Database,
  DollarSign,
  Hash,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Package,
  Plane,
  Receipt as ReceiptIcon,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Truck,
  Users,
  Warehouse as WarehouseIcon,
  Wrench,
  LifeBuoy,
  UserRound,
} from "lucide-react";
import { roleRank, type CrewRole } from "./install/types";
import type { UiDesign } from "./design/design";

// Re-exported so existing importers (Layout, tests) keep a single source of
// truth: roleRank now lives in install/types and nav/pages share it.
export { roleRank };

/**
 * ONE registry drives navigation, route guards, the living access doc, and the
 * screenshot suite. Change a role's access in one line here and the nav, the
 * `<RequireRole>` guards in App.tsx, docs/role-access.md, and its snapshot test
 * all move together — nav and guards can never drift.
 */

/** Every navigable app path (nav `to` and route `path` share these literals). */
export type RoutePath =
  | "/"
  | "/my-work"
  | "/current-work"
  | "/projects"
  | "/jobs/history"
  | "/warehouse"
  | "/clock"
  | "/learn"
  // Learning time (2026-09-05): the owner's read of how long people spend in
  // Learn and on what. Supervisor+, the same floor as /data — per-person time
  // has been a supervisor+ read in this app since the Data tab was built.
  | "/learning/time"
  | "/points"
  | "/safety"
  | "/scan"
  | "/studio"
  | "/data"
  | "/summary"
  | "/storage"
  | "/storage/tag"
  | "/storage/out"
  | "/warehouse/send"
  | "/warehouse/history"
  | "/storage/arrive"
  | "/ask"
  | "/knowledge"
  | "/ai-spend"
  | "/notifications"
  | "/search"
  | "/review"
  | "/team"
  | "/timecard"
  | "/team-timecards"
  | "/activities"
  | "/scheduling"
  | "/vehicles"
  | "/my-schedule"
  | "/travel"
  | "/issues"
  | "/service"
  | "/heartbeat"
  | "/qc"
  | "/analytics"
  | "/crew"
  | "/receive"
  | "/warehouse/3d"
  | "/projects/:projectId/model"
  | "/takeoffs"
  | "/catalog"
  | "/supplies"
  | "/admin"
  | "/access"
  | "/cost-codes"
  | "/costing"
  // Wave P: the office receipts table (P4) — supervisor+ review of every
  // snapped receipt.
  | "/receipts"
  // Real Horizon-menu destinations. Eight sibling stubs that never got a menu
  // row (daily logs, completed installs, milestones, First Pane, conditions,
  // contacts, profile, public site) rendered nothing but a "Coming soon"
  // placeholder and were cut as dead ends (ticket 24) — re-add a path here
  // if one of them ever ships for real.
  //
  // Daily logs shipped for real 2026-10-01 (owner request, Horizon parity):
  // its own cross-job page, not nested in a project tab.
  | "/daily-logs"
  | "/photos"
  | "/toolbox-history"
  | "/stuck"
  // Ticket 06: what the phone knows about its connection and its queues.
  | "/diagnostics"
  | "/suggestions"
  | "/settings"
  // Wave S: owner-only builder-login management (invite, grant/revoke jobs).
  | "/account/builders"
  // Monthly core-value reviews (20261106000000). Hidden detail routes —
  // reached from the Settings "My values" card, never a bottom-bar or menu
  // destination of their own (owner instruction, 2026-10-03: no generic
  // review wall, no new navigation surface).
  | "/values"
  | "/values/owner";

/**
 * Rollout flag. Flip to `false` to instantly revert to the previous flat nav
 * (all tabs by legacy show-flags, no route guards, everyone lands on Home).
 * Keep the fallback path (legacyNavForRole + RequireRole/RoleLanding checks)
 * working so a bad rollout is one constant away from reverted.
 */
export const ROLE_NAV_V2 = true;

export interface NavDest {
  id: string;
  to: RoutePath;
  label: string;
  icon: string;
  /** Minimum role that may see/reach this destination. */
  minRole: CrewRole;
  /**
   * Wave Z: a money screen. An owner's "Sees costs" grant
   * (`profiles.can_see_costs`) opens it for somebody below `minRole` — the
   * owner can hand one supervisor the cost books without making them an owner.
   * The floor above is unchanged: it is what everyone WITHOUT the grant gets.
   */
  costGrantOpens?: true;
}

/**
 * The money grants a person holds, as the nav sees them. Both default to false
 * — "we do not know yet" and "no" are the same answer for a door.
 */
export interface MoneyGrants {
  /** profiles.can_see_costs — the cost books. */
  costs?: boolean;
  /** profiles.can_see_pay — pay rates. Reserved: no ROUTE turns on it today. */
  pay?: boolean;
}

/**
 * The canonical destination registry: every guarded or navigable route with the
 * role floor that unlocks it. Open (installer) entries are reachable by URL but
 * only surface as tabs where a role layout places them (see *_LAYOUT below).
 */
export const NAV: NavDest[] = [
  // Open to everyone (installer floor) — execution + shared surfaces.
  { id: "home", to: "/", label: "Home", icon: "⌂", minRole: "installer" },
  { id: "current-work", to: "/current-work", label: "Current Work", icon: "⏱", minRole: "installer" },
  { id: "clock", to: "/clock", label: "Time", icon: "⏱", minRole: "installer" },
  { id: "learn", to: "/learn", label: "Learn", icon: "★", minRole: "installer" },
  { id: "points", to: "/points", label: "Points", icon: "✦", minRole: "installer" },
  { id: "safety", to: "/safety", label: "Safety", icon: "⛑", minRole: "installer" },
  { id: "scan", to: "/scan", label: "Scan", icon: "▣", minRole: "installer" },
  // /storage moved down to the foreman block (D6) — it is the container hub,
  // not an installer surface. The two truck-side flows below stay open.
  // Reached from the warehouse page's Going out section, never a menu row.
  { id: "storage-arrive", to: "/storage/arrive", label: "Arrival check", icon: "⬇", minRole: "installer" },
  // In the registry so the access doc and the role tests can SEE them. They
  // behaved correctly before only because the default is "allow" — which
  // means the guard built to catch a wrong gate could not see them at all.
  // Reached from the warehouse page's sections, never as menu rows.
  { id: "storage-tag", to: "/storage/tag", label: "Tag packages", icon: "▧", minRole: "installer" },
  { id: "storage-out", to: "/storage/out", label: "Set aside / check out", icon: "▧", minRole: "installer" },
  // A whole job to the job site, and the job's last page (owner ask
  // 2026-09-06). Reached from a job chip on the warehouse page and the
  // materials ledger; finalizing on it is foreman+ inside the page.
  { id: "warehouse-send", to: "/warehouse/send", label: "Send a job to site", icon: "▧", minRole: "installer" },
  // The finalized jobs — off the warehouse page, kept to read.
  { id: "warehouse-history", to: "/warehouse/history", label: "Warehouse history", icon: "▧", minRole: "installer" },
  // The 3D map viewer (ticket 22). Reached from a package's sheet and a
  // container's page, never as a menu row.
  { id: "warehouse-3d", to: "/warehouse/3d", label: "Container in 3D", icon: "▧", minRole: "installer" },
  // The phone-friendly JOB model viewer (Studio 100x #27) — same read-only
  // pattern as the container viewer above, pointed at a job's Studio model.
  // Reached from the Maps Interactive tab's "Walk the 3D model" button,
  // never as a menu row.
  { id: "job-model", to: "/projects/:projectId/model", label: "Walk the 3D model", icon: "▧", minRole: "installer" },
  // Takeoffs: installers see the bundles built FOR them; reached from the
  // warehouse page's Supplies section.
  { id: "takeoffs", to: "/takeoffs", label: "Takeoffs", icon: "▤", minRole: "installer" },
  { id: "warehouse", to: "/warehouse", label: "Warehouse", icon: "▦", minRole: "installer" },
  { id: "projects", to: "/projects", label: "Jobs", icon: "▤", minRole: "installer" },
  // Finished/cancelled jobs with everything they tracked (owner, 2026-08-26).
  { id: "job-history", to: "/jobs/history", label: "Job history", icon: "▤", minRole: "supervisor" },
  { id: "studio", to: "/studio", label: "Studio", icon: "◧", minRole: "supervisor" },
  // The company's ledger of where time goes (grilled 2026-08-17):
  // Supervisor+ reporting access.
  { id: "data", to: "/data", label: "Data", icon: "▤", minRole: "supervisor" },
  { id: "summary", to: "/summary", label: "Summary", icon: "▤", minRole: "supervisor" },
  { id: "ask", to: "/ask", label: "Ask", icon: "?", minRole: "installer" },
  { id: "notifications", to: "/notifications", label: "Notifications", icon: "◔", minRole: "installer" },
  // Installer floor, deliberately — NOT foreman as first recommended. The
  // outbox is IndexedDB, so a phone only ever holds ITS OWN stuck writes.
  // Gating this to leads would leave an installer's stranded clock punch
  // invisible and unfixable on the one device it exists on, which is the
  // exact failure the screen was built to end.
  { id: "stuck", to: "/stuck", label: "Stuck writes", icon: "⚠", minRole: "installer" },
  // Same floor as stuck writes, for the same reason: the phone that did not
  // save is the one that holds the answer.
  { id: "diagnostics", to: "/diagnostics", label: "Diagnostics", icon: "◉", minRole: "installer" },
  { id: "suggestions", to: "/suggestions", label: "Suggestions", icon: "💡", minRole: "installer" },
  { id: "search", to: "/search", label: "Search", icon: "⌕", minRole: "installer" },
  { id: "review", to: "/review", label: "Memo review", icon: "✍", minRole: "installer" },
  { id: "my-schedule", to: "/my-schedule", label: "My Schedule", icon: "◷", minRole: "installer" },
  { id: "travel", to: "/travel", label: "Travel", icon: "✈", minRole: "installer" },
  // Everyone sees their own timecard (BusyBusy-style); the page itself scopes
  // by role — installers get only their own week, read-only, while foreman+
  // get the crew grid and editing. The floor here is about the ROUTE, not the
  // data: RLS and the page's isLead branch decide what each role sees.
  { id: "timecard", to: "/timecard", label: "My timecard", icon: "▥", minRole: "installer" },

  // Foreman+ (managers): coordination + warehouse ops + quality.
  { id: "team", to: "/team", label: "Team", icon: "⚑", minRole: "foreman" },
  // The crew-wide roster + edit surface; /timecard stays the personal view.
  { id: "recent-activities", to: "/activities", label: "Recent Activities", icon: "☷", minRole: "foreman" },
  { id: "team-timecards", to: "/team-timecards", label: "Team timecards", icon: "▥", minRole: "foreman" },
  { id: "issues", to: "/issues", label: "Issues", icon: "!", minRole: "foreman" },
  { id: "service", to: "/service", label: "Servicing", icon: "⚕", minRole: "installer" },
  { id: "qc", to: "/qc", label: "Quality", icon: "✓", minRole: "foreman" },
  { id: "analytics", to: "/analytics", label: "Analytics", icon: "◲", minRole: "foreman" },
  { id: "crew", to: "/crew", label: "Roster", icon: "☰", minRole: "supervisor" },
  // A signpost page, not a screen: unit intake retired with the chain
  // (ADR-0005) and /receive now just points at /storage/tag and /warehouse.
  // ADR-0007 opened tagging and the warehouse to every crew member, so a
  // sign that reads "receiving is packages now" has to be readable by the
  // people doing the receiving. Nothing links it; it stays for bookmarks.
  { id: "receive", to: "/receive", label: "Receive", icon: "⬇", minRole: "installer" },
  // /storage used to be the container hub's own foreman+ address (D6); it
  // merged into /warehouse (ticket 18) and the route is now a bare redirect,
  // with no route guard on it at all. Kept in the registry so old
  // links/bookmarks resolve to a real entry instead of an unknown path. The
  // floor drops with ADR-0007 to match where it lands: /warehouse, which
  // every crew member opens. A redirect whose floor is higher than its
  // destination's is a door that says no to people already inside.
  { id: "storage", to: "/storage", label: "Storage", icon: "▧", minRole: "installer" },
  // Slot labels live in the warehouse page's "Other tools" fold, which
  // ADR-0007 opened to everyone — printing a rack label is warehouse work.
  { id: "catalog", to: "/catalog", label: "Catalog", icon: "❒", minRole: "foreman" },
  // Installers, not foreman+: the whole point of ticket 07 is that an
  // installer finds the caulk and logs what they took, three taps, no list.
  // Ticket 08 puts a Supplies section on their warehouse page, and a section
  // whose button lands on "Not available for your role" is worse than no
  // section. The page still scopes ITSELF — setting a home spot is foreman+,
  // and set_supply_home enforces that server-side regardless.
  { id: "supplies", to: "/supplies", label: "Supplies", icon: "⛃", minRole: "installer" },

  // Supervisor+.
  { id: "knowledge", to: "/knowledge", label: "AI Knowledge", icon: "◈", minRole: "supervisor" },
  // Foremen can OPEN the board and read the week's plan; moving people is
  // still a supervisor+ action, enforced inside the page (owner, 2026-08-11).
  { id: "scheduling", to: "/scheduling", label: "Scheduling", icon: "🗓", minRole: "foreman" },
  { id: "vehicles", to: "/vehicles", label: "Vehicles", icon: "🚚", minRole: "supervisor" },
  { id: "heartbeat", to: "/heartbeat", label: "Heartbeat", icon: "❤", minRole: "supervisor" },
  { id: "admin", to: "/admin", label: "Admin", icon: "◈", minRole: "supervisor" },
  // Handing out and taking away logins. Supervisor+, deliberately the same floor
  // as set_profile_role() — inviting someone as a foreman and promoting someone
  // to foreman are the same power, so they must not have different doors.
  { id: "access", to: "/access", label: "Crew access", icon: "⚿", minRole: "supervisor" },
  { id: "cost-codes", to: "/cost-codes", label: "Cost codes", icon: "☷", minRole: "supervisor" },
  // Learning time. Supervisor+, deliberately NOT foreman: a foreman's crew's
  // study hours is a different question from a foreman's crew's work, and it is
  // the owner's to answer, not this registry's to assume (see the PR body).
  { id: "learning-time", to: "/learning/time", label: "Learning time", icon: "⏱", minRole: "supervisor" },
  // Wave P: the office receipts table — supervisor+ review (spec, settled).
  // Wave Z: or anyone the owner granted "Sees costs" — a bookkeeper who is
  // not a supervisor still has to reconcile the card statement.
  { id: "receipts", to: "/receipts", label: "Receipts", icon: "🧾", minRole: "supervisor", costGrantOpens: true },

  // Owner only.
  { id: "costing", to: "/costing", label: "Cost", icon: "$", minRole: "owner", costGrantOpens: true },
  { id: "ai-spend", to: "/ai-spend", label: "AI spend", icon: "◍", minRole: "owner", costGrantOpens: true },
  // Wave S: inviting a builder login and granting jobs is the same kind of
  // power as handing out a crew login (set_profile_role) — but a step
  // further, since the person is outside the company. Owner-only (Q13).
  { id: "account-builders", to: "/account/builders", label: "Builder logins", icon: "◈", minRole: "owner" },

  // Two real Horizon-menu destinations. Access still flows through this
  // registry so role-gating never drifts. Eight sibling stub entries (daily
  // logs, completed installs, milestones, First Pane, conditions, contacts,
  // profile, public site) were cut as dead ends — see the RoutePath comment
  // above (ticket 24).
  { id: "photos", to: "/photos", label: "Photos & receipts", icon: "▨", minRole: "installer" },
  { id: "toolbox-history", to: "/toolbox-history", label: "Toolbox talk history", icon: "⛑", minRole: "installer" },
  { id: "daily-logs", to: "/daily-logs", label: "Daily logs", icon: "▤", minRole: "installer" },

  // Monthly core-value reviews (20261106000000). Every active crew member
  // gets the personal review task; reached only from the Settings "My
  // values" card, so these carry no menu row of their own.
  { id: "values", to: "/values", label: "My values", icon: "◆", minRole: "installer" },
  { id: "values-owner", to: "/values/owner", label: "Values review matrix", icon: "◆", minRole: "owner" },
];

const NAV_BY_PATH = new Map(NAV.map((d) => [d.to, d]));

/** minRole for a path, or null for detail/legacy routes not in the registry. */
export function minRoleForPath(path: string): CrewRole | null {
  return NAV_BY_PATH.get(path as RoutePath)?.minRole ?? null;
}

/**
 * Access check used by nav visibility and the `<RequireRole>` route guard.
 * Paths not in the registry (detail/legacy like /w/:id, /projects/:id/*) default
 * to allow so deep links keep working.
 *
 * `grants` is Wave Z's money grant. It only ever OPENS a door, never closes one
 * — the role floors stay exactly as written, and a person with no grant sees
 * precisely what they saw before this argument existed. Callers that have no
 * profile to hand (the role-access doc, most tests) omit it and get the floors.
 */
export function canAccess(
  role: CrewRole | string | null | undefined,
  path: string,
  grants?: MoneyGrants,
): boolean {
  const dest = NAV_BY_PATH.get(path as RoutePath);
  if (!dest) return true;
  if (roleRank(role) >= roleRank(dest.minRole)) return true;
  return Boolean(dest.costGrantOpens && grants?.costs);
}

// =============================================================================
// Phone bottom bar (single source for Layout + the role-access doc)
// =============================================================================
//
// The mobile bottom bar is intentionally tiny. Every role now gets the same
// centre control — Capture — because the owner's ask was "you should see the
// capture button on every tab and view through the app", and the people who
// most need it were the ones who could not reach it: the capture tab used to
// be foreman+, so an installer had no route to photos or receipts at all.
// Scan did not lose its place, it moved: it is a tile inside the capture
// sheet, one tap deeper, which is where a lookup belongs next to the four
// things a person actually captures. Managers keep Jobs / Capture / Clock /
// Ask (Photos lives in the menu). The leading Menu button and the
// Clock/Capture controls are actions, not destinations. Layout renders
// these; roleAccessDoc reads them so the docs can never drift from the UI.

export type BottomTab =
  | {
      kind: "menu";
      /** The new design calls the drawer "More"; the classic bar says "Menu". */
      label?: string;
      i18nKey?: TKey;
    }
  | { kind: "capture" }
  /** The assistant, centre of the new design's bar: tap opens it, hold records. */
  | { kind: "assistant" }
  | { kind: "clock" }
  | {
      kind: "link";
      id: string;
      to: RoutePath;
      label: string;
      /** Match the route exactly (needed for "/"). */
      end?: boolean;
      /** Show the installer "ready now" count. */
      readyBadge?: boolean;
      /**
       * Catalog key for the tab's label (Release 1). The classic bar's labels
       * are English literals and stay so — its screens are frozen; the new
       * bar is a crew screen and speaks both languages (K-X4).
       */
      i18nKey?: TKey;
    };

/**
 * The ordered phone bottom-bar tabs for a role.
 *
 * Release 1, the new front door (crew redesign K1.1, owner-approved
 * 2026-09-23): in the NEW design every role gets the same five —
 * Work · Schedule · (+) · Ask · More. The Clock tab goes: the clock lives at
 * the top of Work and as a badge in the top bar that opens break / clock out
 * from any screen (Layout's ClockBadge). "More" is the same drawer "Menu"
 * opened; nothing is removed from the app, only moved. Foremen's Jobs moves
 * onto their Work screen and stays in More.
 *
 * The CLASSIC bar is untouched by design (K-X2: the old screens are frozen
 * and stay fully working), which is why this is a second branch rather than
 * an edit of the first.
 */
export function bottomBarForRole(
  role: CrewRole | string | null | undefined,
  design: UiDesign = "classic",
): BottomTab[] {
  if (design === "new") {
    return [
      { kind: "link", id: "work", to: "/", label: "Work", end: true, readyBadge: true, i18nKey: "nav.work" },
      { kind: "link", id: "schedule", to: "/my-schedule", label: "Schedule", i18nKey: "nav.schedule" },
      // Matthew, 2026-12-06: the assistant is the centre button (it replaces
      // the Ask tab and the two floating buttons); Capture takes Ask's place.
      { kind: "assistant" },
      { kind: "capture" },
      { kind: "menu", label: "More", i18nKey: "nav.more" },
    ];
  }
  if (roleRank(role) === 0) {
    return [
      { kind: "menu" },
      { kind: "link", id: "today", to: "/", label: "Today", end: true, readyBadge: true },
      { kind: "capture" },
      { kind: "clock" },
      { kind: "link", id: "ask", to: "/ask", label: "Ask" },
    ];
  }
  // Managers keep Capture but get one-tap Ask (installers who make foreman
  // still need the assistant in the field). Photos lives in the menu now.
  return [
    { kind: "menu" },
    { kind: "link", id: "jobs", to: "/projects", label: "Jobs", readyBadge: true },
    { kind: "capture" },
    { kind: "clock" },
    { kind: "link", id: "ask", to: "/ask", label: "Ask" },
  ];
}


// =============================================================================
// Horizon-style grouped menu (desktop sidebar + mobile slide-out drawer)
// =============================================================================
//
// This is the single grouped menu shared by the desktop sidebar and the mobile
// Menu drawer, mirroring the "Horizon Windows Hub" layout: a top group (no
// header), two solid coral collapsible pills (TIME TRACKING / BUSINESS), then
// the COMPANY / TOOLS / ACCOUNT sections. Every route item is gated by the same
// `canAccess` registry above, so nav visibility and route guards never drift.

type IconComponent = ComponentType<{ className?: string; size?: number }>;

/** Overlay actions a menu row can trigger instead of navigating. */
export type MenuAction = "open-clock";

export interface MenuItem {
  label: string;
  /** Catalog key for the label, so the Spanish menu reads Spanish. Rows
   *  without one are still English-only (only rows an installer can reach
   *  are translated so far; 2026-09-27). */
  labelKey?: TKey;
  Icon: IconComponent;
  /** Registry path — gated via canAccess. Omit when `action` is set. */
  to?: RoutePath;
  /** Overlay action (e.g. open the clock sheet). */
  action?: MenuAction;
  /** Opens in a new tab / links out of the SPA. */
  external?: boolean;
}

export interface MenuSection {
  /** Uppercase section label. Omit for the flush top group. */
  title?: string;
  /** Render as a solid coral collapsible pill launcher (TIME TRACKING/BUSINESS). */
  pill?: boolean;
  /** Collapsible section (chevron toggles the item list). */
  collapsible?: boolean;
  defaultOpen?: boolean;
  /** Leading icon for pill / section headers. */
  Icon?: IconComponent;
  items: MenuItem[];
}

/**
 * Raw (unfiltered) menu definition — the Horizon Hub structure. The old sprawling
 * "Company" and "Tools" lists are split into small, scannable hubs (Problems &
 * quality / Fleet / People / Learning / AI) so nothing runs past ~6 rows. Every
 * destination and its role gate are preserved; this is grouping only.
 *
 * Retired from the menu, not from the app (owner's feature review, 2026-12-02):
 * Studio and Memo review lost their rows. Their routes still open, so a
 * bookmark works and putting a row back is one line.
 */
const MENU_DEF: MenuSection[] = [
  {
    // Flush top group — no header. My Work is the personal install queue for
    // foremen who still install (installers reach it via the landing "/").
    items: [
      { to: "/", label: "Home", Icon: LayoutGrid },
      { to: "/current-work", label: "Current Work", Icon: Clock },
      { to: "/service", label: "Servicing", Icon: Wrench },
      { to: "/my-work", label: "My Work", Icon: ListChecks },
      { to: "/projects", label: "Jobs", Icon: LayoutGrid },
      // canAccess gates this to supervisor+ (owner ask, 2026-08-26).
      { to: "/jobs/history", label: "Job history", Icon: LayoutGrid },
      { to: "/data", label: "Data", labelKey: "nav.item.data", Icon: Database },
      { to: "/summary", label: "Summary", labelKey: "nav.item.summary", Icon: Database },
      { to: "/photos", label: "Photos & receipts", Icon: Camera },
      { to: "/daily-logs", label: "Daily logs", labelKey: "nav.item.dailyLogs", Icon: ClipboardList },
    ],
  },
  {
    title: "Time tracking",
    pill: true,
    collapsible: true,
    Icon: Clock,
    items: [
      { action: "open-clock", label: "Clock in / out", Icon: Clock },
      { to: "/timecard", label: "My timecard", Icon: CalendarClock },
      { to: "/team-timecards", label: "Team timecards", Icon: Users },
      { to: "/activities", label: "Recent Activities", Icon: Activity },
      { to: "/cost-codes", label: "Cost codes", Icon: Hash },
    ],
  },
  {
    title: "Business",
    pill: true,
    collapsible: true,
    Icon: DollarSign,
    items: [
      { to: "/costing", label: "Cost", Icon: DollarSign },
      { to: "/analytics", label: "Analytics", Icon: BarChart3 },
      { to: "/heartbeat", label: "Heartbeat", Icon: Activity },
      // Wave P: receipts that read themselves — Business reads best here,
      // alongside Cost and Analytics, not buried in Account.
      { to: "/receipts", label: "Receipts", Icon: ReceiptIcon },
    ],
  },
  // ONE row (warehouse ticket 08). The eight that lived here were the visible
  // symptom of two location models: no single screen could answer "where is
  // it", so the question was spread across eight. With one model, /warehouse
  // holds the whole job — tagging, storing, checking out, supplies, problems —
  // and its actions open over the page instead of navigating. The old
  // destinations all still exist as routes (deep links, the page's own
  // buttons, the "Other tools" fold); they simply stopped needing menu rows.
  // Catalog moved to Account: importing window types is data admin, not
  // warehouse work.
  {
    title: "Warehouse",
    pill: true,
    collapsible: true,
    Icon: WarehouseIcon,
    items: [{ to: "/warehouse", label: "Warehouse", Icon: WarehouseIcon }],
  },
  {
    title: "Problems & quality",
    pill: true,
    collapsible: true,
    Icon: AlertTriangle,
    items: [
      { to: "/issues", label: "Issues", Icon: AlertTriangle },
      { to: "/qc", label: "Quality", Icon: CheckCircle2 },
    ],
  },
  {
    title: "Fleet",
    pill: true,
    collapsible: true,
    Icon: Truck,
    items: [
      { to: "/vehicles", label: "Vehicles", Icon: Truck },
      { to: "/my-schedule", label: "My Schedule", Icon: CalendarClock },
      { to: "/travel", label: "Travel", Icon: Plane },
    ],
  },
  {
    title: "People",
    pill: true,
    collapsible: true,
    Icon: Users,
    items: [
      { to: "/scheduling", label: "Scheduling", Icon: CalendarDays },
      { to: "/team", label: "Team", Icon: Users },
      { to: "/crew", label: "Roster", Icon: Users },
      { to: "/access", label: "Crew access", Icon: KeyRound },
    ],
  },
  {
    title: "Learning",
    pill: true,
    collapsible: true,
    Icon: BookOpen,
    items: [
      { to: "/learn", label: "Learn", Icon: BookOpen },
      { to: "/learning/time", label: "Learning time", Icon: Clock },
      { to: "/points", label: "Points", Icon: Trophy },
      { to: "/safety", label: "Safety", Icon: ShieldCheck },
    ],
  },
  {
    title: "AI",
    pill: true,
    collapsible: true,
    Icon: Sparkles,
    items: [
      { to: "/ask", label: "Ask", Icon: Sparkles },
      { to: "/knowledge", label: "AI Knowledge", Icon: BrainCircuit },
      { to: "/ai-spend", label: "AI spend", Icon: DollarSign },
    ],
  },
  {
    title: "Account",
    pill: true,
    collapsible: true,
    Icon: SlidersHorizontal,
    items: [
      { to: "/notifications", label: "Notifications", labelKey: "nav.item.notifications", Icon: Bell },
      { to: "/suggestions", label: "Suggestions", labelKey: "nav.item.suggestions", Icon: Lightbulb },
      { to: "/stuck", label: "Stuck writes", labelKey: "nav.item.stuck", Icon: AlertTriangle },
      { to: "/diagnostics", label: "Diagnostics", labelKey: "nav.item.diagnostics", Icon: Activity },
      { to: "/settings", label: "Settings", labelKey: "nav.item.settings", Icon: SlidersHorizontal },
      // Importing window types is data admin, not warehouse work (ticket 08).
      { to: "/catalog", label: "Catalog", Icon: BookOpen },
      { to: "/admin", label: "Admin", Icon: ShieldCheck },
      { to: "/account/builders", label: "Builder logins", Icon: KeyRound },
    ],
  },
];

/** Fast path→item lookup so the installer drawer can reuse labels + icons. */
const MENU_ITEM_BY_PATH = new Map<string, MenuItem>();
for (const section of MENU_DEF) {
  for (const item of section.items) {
    if (item.to) MENU_ITEM_BY_PATH.set(item.to, item);
  }
}

/**
 * Installer-first, regrouped into three named sections (S6): Work (the daily
 * loop), Me (personal — timecard, points, learning, travel, photos), Help
 * (support doors, Ask included — the bottom bar's one-tap Ask stays too, this
 * is just a second door for someone already in the drawer). Replaces the
 * earlier loop-plus-collapsible-More shape: every destination an installer
 * could reach is still reachable, just under a header that says what kind of
 * thing it is instead of a flat "More" catch-all. Managers keep the full
 * grouped menu untouched. Action items (e.g. clock) always show.
 */
const INSTALLER_WORK_PATHS: RoutePath[] = [
  "/",
  "/current-work",
  "/service",
  "/projects",
  "/my-schedule",
  "/warehouse",
  "/supplies",
  "/daily-logs",
];
const INSTALLER_ME_PATHS: RoutePath[] = [
  "/timecard",
  "/points",
  "/learn",
  "/safety",
  "/travel",
  // The gallery the Capture sheet's own tiles land on. /photos has been
  // minRole "installer" since it was written and its route carries no guard,
  // but it appeared in neither installer path list — so an installer could
  // not reach photos or receipts by any door in the app. The capture sheet
  // opens the camera; this is the door back to what was captured.
  "/photos",
];
const INSTALLER_HELP_PATHS: RoutePath[] = [
  "/ask",
  "/suggestions",
  // An installer's own stranded punch lives on their own phone; the drawer is
  // the only way they would ever reach it.
  "/stuck",
  "/diagnostics",
  "/settings",
  "/notifications",
];

// Ticket 08 folded Supplies into the Warehouse page for managers ("one row",
// nav.test.ts's "the warehouse is one row" suite), so it never got its own
// MenuItem in MENU_DEF and MENU_ITEM_BY_PATH doesn't know it. The installer
// Work group names it as its own row regardless (an installer finds the
// supply and logs what they took far more often than they open the whole
// warehouse page) — this is the one item installerMenu can't source from the
// manager registry.
const INSTALLER_ONLY_ITEMS: Partial<Record<RoutePath, MenuItem>> = {
  "/supplies": { to: "/supplies", label: "Supplies", Icon: Package },
};

function installerMenu(
  role: CrewRole | string | null | undefined,
  grants?: MoneyGrants,
  design: UiDesign = "classic",
): MenuSection[] {
  // K1.1: the home tab is "Work" everywhere in the new design — no
  // Home / Today / My Work three ways of naming the same door.
  const homeLabel = design === "new" ? "Work" : "My Work";
  const pick = (paths: RoutePath[]): MenuItem[] =>
    paths
      .map((p) => MENU_ITEM_BY_PATH.get(p) ?? INSTALLER_ONLY_ITEMS[p])
      .filter((it): it is MenuItem => Boolean(it?.to) && canAccess(role, it!.to!, grants))
      .map((it) => (it.to === "/" ? { ...it, label: homeLabel } : it));

  // The new design's drawer is shorter (Matt, 2026-11-21): the Workday shows
  // the running activity, so "Current Work" has no row; Servicing drops to the
  // end of Work; Me and Help fold shut until tapped (a section holding the
  // open page starts unfolded — AppMenu). The classic drawer is unchanged.
  const fresh = design === "new";
  const workPaths = fresh
    ? [...INSTALLER_WORK_PATHS.filter((p) => p !== "/current-work" && p !== "/service"), "/service" as RoutePath]
    : INSTALLER_WORK_PATHS;
  const out: MenuSection[] = [];
  const work = pick(workPaths);
  if (work.length) out.push({ title: "Work", items: work });
  const me = pick(INSTALLER_ME_PATHS);
  if (me.length) out.push({ title: "Me", items: me, ...(fresh ? { collapsible: true, Icon: UserRound } : {}) });
  const help = pick(INSTALLER_HELP_PATHS);
  if (help.length) out.push({ title: "Help", items: help, ...(fresh ? { collapsible: true, Icon: LifeBuoy } : {}) });
  return out;
}

/**
 * The grouped Horizon-style menu for a role. Installers get the trimmed
 * daily-loop drawer (with a "More" fold); everyone else gets the full grouped
 * menu filtered through `canAccess` (the same registry the route guards use),
 * with empty sections dropped. Non-installer "/" reads "Home".
 */
export function menuForRole(
  role: CrewRole | string | null | undefined,
  grants?: MoneyGrants,
  design: UiDesign = "classic",
): MenuSection[] {
  if (roleRank(role) === 0) return installerMenu(role, grants, design);
  const out: MenuSection[] = [];
  // A foreman on the new design works from the Workday like an installer
  // does, so the same two changes apply: Current Work is gone and Servicing
  // sits at the bottom of its section. My Work goes too: Work is the one door
  // a foreman needs, and two rows with nearly one name read as a mistake. My
  // Schedule moves up out of the folded Fleet section to sit right under
  // Work, where an installer finds it (Ammon, 2026-11-22). The /my-work page
  // itself is untouched and still opens by its address.
  const worksUnits = design === "new" && role === "foreman";
  const schedule = MENU_ITEM_BY_PATH.get("/my-schedule");
  for (const section of MENU_DEF) {
    const top = section.items.some((it) => it.to === "/service");
    const rows = !worksUnits ? section.items
      : top ? [
          ...section.items.filter((it) => it.to === "/"),
          ...(schedule ? [schedule] : []),
          ...section.items.filter((it) => !["/", "/current-work", "/service", "/my-work"].includes(it.to ?? "")),
          ...section.items.filter((it) => it.to === "/service"),
        ]
      : section.items.filter((it) => it.to !== "/my-schedule");
    const items = rows
      .filter((it) => design === "new" || it.to !== "/summary")
      .filter((it) => !it.to || canAccess(role, it.to, grants))
      // K1.1: "Work" everywhere in the new design (see installerMenu).
      .map((it) => (design === "new" && it.to === "/" ? { ...it, label: "Work" } : it));
    if (items.length === 0) continue;
    out.push({ ...section, items });
  }
  return out;
}
