import { describe, expect, it } from "vitest";
import {
  NAV,
  bottomBarForRole,
  canAccess,
  menuForRole,
  roleRank,
} from "./nav";
import type { CrewRole } from "./install/types";

describe("roleRank", () => {
  it("ranks the four roles", () => {
    expect(roleRank("installer")).toBe(0);
    expect(roleRank("foreman")).toBe(1);
    expect(roleRank("supervisor")).toBe(2);
    expect(roleRank("owner")).toBe(3);
  });

  it("maps legacy names and defaults unknown/null to installer-min", () => {
    expect(roleRank("lead")).toBe(1);
    expect(roleRank("admin")).toBe(2);
    expect(roleRank("big_boss")).toBe(3);
    expect(roleRank(null)).toBe(0);
    expect(roleRank(undefined)).toBe(0);
    expect(roleRank("mystery")).toBe(0);
  });
});

describe("bottomBarForRole (phone bottom bar)", () => {
  const linkTos = (role: CrewRole) =>
    bottomBarForRole(role)
      .filter((t): t is Extract<typeof t, { kind: "link" }> => t.kind === "link")
      .map((t) => t.to);

  // CHANGED DELIBERATELY (the global capture button): the installer bar is
  // Menu / Today / Capture / Clock / Ask. Scan gave up the centre slot to
  // Capture and became a tile inside the capture sheet.
  //
  // Why the swap and not a sixth tab: .tabbar is a hard-coded five-column
  // grid, so a sixth tab silently squeezes the row. Why Scan was the one to
  // move: the capture tab used to be foreman+ only, which left an installer
  // with no route to photos or receipts anywhere in the app — the owner's
  // ask ("you should see the capture button on every tab and view") is
  // worth more than saving one tap on a unit lookup, and Scan is still one
  // tap away inside the sheet.
  it("gives installers exactly the core loop: Today, Ask (Scan moved into Capture)", () => {
    const labels = bottomBarForRole("installer")
      .filter((t): t is Extract<typeof t, { kind: "link" }> => t.kind === "link")
      .map((t) => t.label);
    expect(labels).toEqual(["Today", "Ask"]);
  });

  it("gives EVERY role the capture control — that is the whole point of it", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      expect(
        bottomBarForRole(role).some((t) => t.kind === "capture"),
        `${role} should have a Capture button`,
      ).toBe(true);
    }
  });

  it("puts Capture in the centre slot, where the thumb is", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      const kinds = bottomBarForRole(role).map((t) => t.kind);
      expect(kinds).toHaveLength(5);
      expect(kinds[2], `capture should be centre for ${role}`).toBe("capture");
    }
  });

  it("always leads with a Menu button and includes a Clock control", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      const kinds = bottomBarForRole(role).map((t) => t.kind);
      expect(kinds[0], `menu should lead for ${role}`).toBe("menu");
      expect(kinds).toContain("clock");
    }
  });

  it("keeps manager-only surfaces off the installer bar", () => {
    const tos = linkTos("installer");
    for (const hidden of ["/projects", "/photos", "/warehouse", "/costing"]) {
      expect(tos).not.toContain(hidden);
    }
  });

  // The gallery an installer's own captures land in. It is not a bottom-bar
  // tab (see above) — it is the "Open gallery" tile in the capture sheet and
  // a row in the installer's More fold. Without it the tile has nowhere to go.
  it("gives installers a menu door to Photos & receipts", () => {
    const paths = menuForRole("installer")
      .flatMap((s) => s.items)
      .map((i) => i.to)
      .filter(Boolean);
    expect(paths).toContain("/photos");
  });

  it("gives managers Jobs, Capture and one-tap Ask (Photos moved to the menu)", () => {
    const foreman = bottomBarForRole("foreman");
    expect(foreman.some((t) => t.kind === "capture")).toBe(true);
    expect(linkTos("foreman")).toEqual(["/projects", "/ask"]);
    expect(linkTos("foreman")).not.toContain("/scan");
    expect(linkTos("foreman")).not.toContain("/photos");
  });

  it("only links to destinations the role can access", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      for (const to of linkTos(role)) {
        expect(canAccess(role, to), `${role} should reach ${to}`).toBe(true);
      }
    }
  });

  // Release 1, the new front door (crew redesign K1.1, owner-approved
  // 2026-09-23). The NEW design's bar is the same five for every role:
  // Work · Schedule · (+) · Ask · More. No Clock tab — the clock lives at the
  // top of Work and as the top-bar badge — and nothing else from the app is
  // removed, only moved (foremen's Jobs onto Work and into More).
  describe("the new design's bar (K1.1)", () => {
    const roles = ["installer", "foreman", "supervisor", "owner"] as const;

    it("is Work · Schedule · Capture · Ask · More for every role", () => {
      for (const role of roles) {
        const tabs = bottomBarForRole(role, "new");
        expect(tabs.map((t) => t.kind)).toEqual(["link", "link", "capture", "link", "menu"]);
        const links = tabs.filter((t): t is Extract<typeof t, { kind: "link" }> => t.kind === "link");
        expect(links.map((t) => t.label)).toEqual(["Work", "Schedule", "Ask"]);
        expect(links.map((t) => t.to)).toEqual(["/", "/my-schedule", "/ask"]);
        expect(links.every((t) => t.i18nKey), `${role}'s new bar speaks both languages`).toBe(true);
      }
    });

    it("has no Clock tab — the badge in the top bar is the clock's door", () => {
      for (const role of roles) {
        expect(bottomBarForRole(role, "new").some((t) => t.kind === "clock")).toBe(false);
      }
    });

    it("calls the drawer More, in both languages", () => {
      const more = bottomBarForRole("installer", "new").find((t) => t.kind === "menu");
      expect(more && "label" in more ? more.label : null).toBe("More");
      expect(more && "i18nKey" in more ? more.i18nKey : null).toBe("nav.more");
    });

    it("leaves the classic bar exactly as it was (K-X2: old screens frozen)", () => {
      for (const role of roles) {
        expect(bottomBarForRole(role, "classic")).toEqual(bottomBarForRole(role));
      }
    });

    it("names the home door Work everywhere in the new design's menus", () => {
      for (const role of roles) {
        const home = menuForRole(role, undefined, "new")
          .flatMap((s) => s.items)
          .find((i) => i.to === "/");
        expect(home?.label, `${role}`).toBe("Work");
        // And the classic menu keeps its own names (My Work / Home).
        const classicHome = menuForRole(role)
          .flatMap((s) => s.items)
          .find((i) => i.to === "/");
        expect(classicHome?.label).toBe(role === "installer" ? "My Work" : "Home");
      }
    });

    it("shortens a foreman's first section like an installer's: Work then My Schedule, no Current Work or My Work, Servicing last", () => {
      const menu = menuForRole("foreman", undefined, "new");
      const first = menu[0].items.map((i) => i.to);
      expect(first).not.toContain("/current-work");
      expect(first).not.toContain("/my-work");
      expect(first.slice(0, 2)).toEqual(["/", "/my-schedule"]);
      expect(first.at(-1)).toBe("/service");
      // Moved, not copied: one My Schedule row in the whole drawer.
      expect(menu.flatMap((s) => s.items).filter((i) => i.to === "/my-schedule")).toHaveLength(1);
      expect(menuForRole("supervisor", undefined, "new")[0].items.map((i) => i.to)).toContain("/my-work");
      expect(menuForRole("foreman")[0].items.map((i) => i.to)).toContain("/current-work");
      expect(menuForRole("supervisor", undefined, "new")[0].items.map((i) => i.to)).toContain("/current-work");
    });

    it("keeps foremen's Jobs reachable from More", () => {
      const paths = menuForRole("foreman", undefined, "new").flatMap((s) => s.items).map((i) => i.to);
      expect(paths).toContain("/projects");
    });
  });
});

describe("canAccess", () => {
  it("blocks installers from manager/supervisor/owner routes", () => {
    expect(canAccess("installer", "/costing")).toBe(false);
    expect(canAccess("installer", "/admin")).toBe(false);
    expect(canAccess("installer", "/qc")).toBe(false);
    expect(canAccess("installer", "/analytics")).toBe(false);
    expect(canAccess("installer", "/service")).toBe(true);
  });

  it("opens Supplies to installers — they are the ones taking the caulk", () => {
    // Ticket 07/08: an installer finds the supply and logs what they took.
    // Setting a home spot stays foreman+, enforced by set_supply_home.
    expect(canAccess("installer", "/supplies")).toBe(true);
  });

  it("opens Servicing to the entire internal crew", () => {
    expect(canAccess("foreman", "/service")).toBe(true);
    expect(canAccess("supervisor", "/service")).toBe(true);
    expect(canAccess("owner", "/service")).toBe(true);
  });

  it("allows each role its floor and above", () => {
    expect(canAccess("foreman", "/qc")).toBe(true);
    expect(canAccess("supervisor", "/admin")).toBe(true);
    expect(canAccess("owner", "/costing")).toBe(true);
  });

  it("keeps costing owner-only", () => {
    expect(canAccess("foreman", "/costing")).toBe(false);
    expect(canAccess("supervisor", "/costing")).toBe(false);
  });

  // Wave Z: money is a grant, not a rank. The floors above are unchanged —
  // they are what everyone WITHOUT the grant still gets — and "Sees costs"
  // opens exactly three doors for the person the owner handed it to.
  describe("the Sees costs grant", () => {
    it("opens the three money screens below their floor", () => {
      for (const p of ["/costing", "/ai-spend", "/receipts"] as const) {
        expect(canAccess("foreman", p, { costs: true })).toBe(true);
        expect(canAccess("installer", p, { costs: true })).toBe(true);
      }
    });

    it("opens nothing else", () => {
      for (const p of ["/admin", "/heartbeat", "/knowledge", "/account/builders"] as const) {
        expect(canAccess("foreman", p, { costs: true })).toBe(false);
      }
    });

    it("is not opened by the pay grant, which no route turns on", () => {
      expect(canAccess("foreman", "/costing", { pay: true })).toBe(false);
    });

    it("never closes a door the role already opened", () => {
      expect(canAccess("owner", "/costing", { costs: false })).toBe(true);
      expect(canAccess("supervisor", "/receipts", {})).toBe(true);
    });

    it("puts the granted rows back in the drawer", () => {
      const labels = (grants: { costs?: boolean }) =>
        menuForRole("foreman", grants)
          .flatMap((s) => s.items)
          .map((i) => i.label);
      expect(labels({})).not.toContain("Cost");
      expect(labels({ costs: true })).toContain("Cost");
      expect(labels({ costs: true })).toContain("Receipts");
    });
  });

  // Learning time (2026-09-05), added DELIBERATELY at the supervisor floor.
  // The same floor as /data, where per-person time already lives. A foreman is
  // NOT given their crew's study hours here: that is a decision about people,
  // not a gap in the registry, and it is the owner's to make (see the PR body).
  it("keeps Learning time supervisor+ — a foreman does not see their crew's study hours", () => {
    expect(canAccess("installer", "/learning/time")).toBe(false);
    expect(canAccess("foreman", "/learning/time")).toBe(false);
    expect(canAccess("supervisor", "/learning/time")).toBe(true);
    expect(canAccess("owner", "/learning/time")).toBe(true);
  });

  it("is not one of the money doors — Sees costs does not open it", () => {
    expect(canAccess("foreman", "/learning/time", { costs: true })).toBe(false);
  });

  it("puts Learning time in the Learning menu, beside Learn itself", () => {
    const learning = menuForRole("supervisor").find((s) => s.title === "Learning");
    expect(learning?.items.map((i) => i.to)).toContain("/learning/time");
    // And nowhere in an installer's drawer, which is the same rule as above
    // seen from the other side.
    const installerPaths = menuForRole("installer")
      .flatMap((s) => s.items)
      .map((i) => i.to);
    expect(installerPaths).not.toContain("/learning/time");
  });

  it("keeps heartbeat supervisor+ (blocked for installers and foremen)", () => {
    expect(canAccess("installer", "/heartbeat")).toBe(false);
    expect(canAccess("foreman", "/heartbeat")).toBe(false);
    expect(canAccess("supervisor", "/heartbeat")).toBe(true);
    expect(canAccess("owner", "/heartbeat")).toBe(true);
  });

  it("leaves open + detail/legacy routes reachable for everyone", () => {
    expect(canAccess("installer", "/")).toBe(true);
    expect(canAccess("installer", "/warehouse")).toBe(true);
    expect(canAccess("installer", "/projects")).toBe(true);
    expect(canAccess("installer", "/w/abc123")).toBe(true);
    expect(canAccess("installer", "/projects/xyz/map")).toBe(true);
  });

  it("opens the two real Horizon-menu destinations to installers", () => {
    // Their eight stub siblings (daily logs, completed installs, milestones,
    // First Pane, conditions, contacts, profile, public site) rendered a
    // "Coming soon" placeholder and nothing else — cut as dead ends, ticket 24.
    for (const p of ["/photos", "/toolbox-history"] as const) {
      expect(canAccess("installer", p)).toBe(true);
    }
  });
});

describe("menuForRole (Horizon grouped menu)", () => {
  const flatten = (role: CrewRole) =>
    menuForRole(role).flatMap((s) => s.items);
  const titles = (role: CrewRole) =>
    menuForRole(role)
      .map((s) => s.title)
      .filter((t): t is string => !!t);

  it("labels the landing '/' as My Work for installers, Home for others", () => {
    const installerHome = flatten("installer").find((i) => i.to === "/");
    const ownerHome = flatten("owner").find((i) => i.to === "/");
    expect(installerHome?.label).toBe("My Work");
    expect(ownerHome?.label).toBe("Home");
  });

  it("always renders the Time tracking pill (clock action) for every manager role", () => {
    // S6 regrouped the installer drawer into Work/Me/Help — "My timecard"
    // moved into Me and the standalone pill (with the open-clock action)
    // came out, since the bottom bar's Clock tab already opens the same
    // overlay for an installer (bottomBarForRole, `{ kind: "clock" }`) and a
    // drawer that opened it too was one door doing the same job twice.
    // Managers, who never got the S6 regroup, keep the pill unchanged.
    for (const role of ["foreman", "supervisor", "owner"] as const) {
      const pill = menuForRole(role).find((s) => s.title === "Time tracking");
      expect(pill?.pill, `Time tracking pill missing for ${role}`).toBe(true);
      expect(pill?.items.some((i) => i.action === "open-clock")).toBe(true);
    }
    expect(menuForRole("installer").find((s) => s.title === "Time tracking")).toBeUndefined();
  });

  it("hides the Business pill from installers but shows it to managers", () => {
    expect(titles("installer")).not.toContain("Business");
    expect(titles("foreman")).toContain("Business");
    expect(titles("owner")).toContain("Business");
  });

  it("only surfaces destinations the role can actually access", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      for (const item of flatten(role)) {
        if (item.to) {
          expect(canAccess(role, item.to), `${role} should reach ${item.to}`).toBe(true);
        }
      }
    }
  });

  it("keeps Admin (supervisor+) out of the installer/foreman menu", () => {
    expect(flatten("installer").map((i) => i.to)).not.toContain("/admin");
    expect(flatten("foreman").map((i) => i.to)).not.toContain("/admin");
    expect(flatten("supervisor").map((i) => i.to)).toContain("/admin");
    expect(flatten("owner").map((i) => i.to)).toContain("/admin");
  });

  it("labels Ask canonically everywhere, including the installer drawer's Help group (S6)", () => {
    // Installers still reach Ask one tap away on the bottom bar too — the
    // drawer's Help row (S6's regroup) is a second door to the same place,
    // not a duplicate to prune, since somebody already in the drawer looking
    // for help shouldn't have to back out to find it.
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      const ai = flatten(role).find((i) => i.to === "/ask");
      expect(ai?.label, `Ask missing for ${role}`).toBe("Ask");
    }
  });

  it("shortens the new design's installer drawer: no Current Work, Servicing last, Me and Help folded", () => {
    const sections = menuForRole("installer", undefined, "new");
    const work = sections.find((s) => s.title === "Work")!.items.map((i) => i.to);
    expect(work).not.toContain("/current-work");
    expect(work.at(-1)).toBe("/service");
    expect(sections.filter((s) => s.collapsible).map((s) => s.title)).toEqual(["Me", "Help"]);
    // The classic drawer keeps every section open.
    expect(menuForRole("installer").some((s) => s.collapsible)).toBe(false);
  });

  it("surfaces My Work and Photos in the manager menu (drawer/bottom-bar parity)", () => {
    const tos = flatten("foreman").map((i) => i.to);
    expect(tos).toContain("/my-work");
    expect(tos).toContain("/photos");
  });

  it("groups the installer drawer into Work / Me / Help, minus Scan (S6)", () => {
    const sections = menuForRole("installer");
    expect(sections.map((s) => s.title)).toEqual(["Work", "Me", "Help"]);
    // Scan has no door anywhere in the drawer — it's a Capture-sheet tile.
    expect(sections.flatMap((s) => s.items).map((i) => i.to)).not.toContain("/scan");

    const byTitle = (title: string) =>
      (sections.find((s) => s.title === title)?.items ?? []).map((i) => i.to);
    expect(byTitle("Work")).toEqual(["/", "/current-work", "/service", "/projects", "/my-schedule", "/warehouse", "/supplies", "/daily-logs"]);
    expect(byTitle("Me")).toEqual([
      "/timecard",
      "/points",
      "/learn",
      "/safety",
      "/travel",
      "/photos",
    ]);
    expect(byTitle("Help")).toEqual([
      "/ask",
      "/suggestions",
      "/stuck",
      "/diagnostics",
      "/settings",
      "/notifications",
    ]);
  });

  it("renders the regrouped Horizon section names", () => {
    const t = titles("owner");
    for (const name of [
      "Time tracking",
      "Business",
      "Warehouse",
      "Problems & quality",
      "Fleet",
      "People",
      "Learning",
      "AI",
      "Account",
    ]) {
      expect(t).toContain(name);
    }
  });
});

describe("the warehouse is one row", () => {
  // Ticket 08's whole point: eight rows were the symptom of two location
  // models. If a row creeps back here, the page stopped holding the job.
  it("shows exactly one warehouse row, for every role that has it", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      const section = menuForRole(role).find((s) => s.title === "Warehouse");
      if (!section) continue;
      expect(section.items.map((i) => i.to), `${role} sees more than one row`).toEqual([
        "/warehouse",
      ]);
    }
  });

  it("catalog moved to Account — importing types is data admin, not warehouse", () => {
    const account = menuForRole("owner").find((s) => s.title === "Account");
    expect(account?.items.map((i) => i.to)).toContain("/catalog");
  });
});

describe("the storage hub is one door with one rule (D6, then ADR-0007)", () => {
  // The hub page kept "Coming in" and "In storage" to foreman and up, while
  // /storage handed the same tools to anyone who typed the address. Two doors
  // to the same room with different locks is how the drift started, so the
  // hub's rule is the rule — and since ADR-0007 (owner call, 2026-09-04) the
  // hub's rule is "any crew member". /storage is a bare redirect onto it, so
  // it moves with it rather than turning people away at a door they are
  // already through.
  it("keeps the container hub's floor and the redirect's floor identical", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      expect(canAccess(role, "/storage")).toBe(canAccess(role, "/warehouse"));
      expect(canAccess(role, "/storage")).toBe(true);
    }
  });

  it("leaves tagging and check-out with the installers who do them", () => {
    // Installers tag at the truck and check packages out on their own screens.
    // Raising these would take the work off the people doing it.
    expect(canAccess("installer", "/storage/tag")).toBe(true);
    expect(canAccess("installer", "/storage/out")).toBe(true);
    expect(canAccess("installer", "/storage/arrive")).toBe(true);
  });
});

describe("every NAV destination has a door", () => {
  // A registry entry with no menu row is a page nobody can find — /data
  // shipped exactly that way (route + gating live, zero UI path to it, PR
  // #305). This freezes the intentional exceptions; anything new that lands
  // here is a missing MENU_DEF row, not a candidate for this list.
  const INTENTIONALLY_MENU_LESS = [
    "/clock", // lives as the clock ACTION in the menu + bottom bar, never a row
    "/warehouse/3d", // the 3D map viewer — reached from package sheets and container pages
    "/projects/:projectId/model", // the job model viewer — the "Walk the 3D
    // model" button on a job's Maps Interactive tab, never a menu row
    "/takeoffs", // reached from the warehouse page's Supplies section
    "/search", // header search icon in Layout
    // Toolbox history is reached from the clock sheet, not a menu row. Its
    // eight former stub siblings (daily logs, completed installs, milestones,
    // First Pane, conditions, contacts, profile, public site) never had a
    // menu row either — they were "Coming soon" placeholders, cut entirely
    // as dead ends (ticket 24), so they no longer appear in NAV at all.
    "/toolbox-history",
    // Warehouse ticket 08: the eight warehouse rows collapsed to one page.
    // These are NOT orphans — /warehouse links every one of them from the
    // section it belongs to (tagging and receiving under "Coming in", the
    // containers under "In storage", check-out under "Going out", and the
    // unit-system tools under "Other tools"). They lost their menu rows, not
    // their doors. (/supplies came off this list in S6: the installer Work
    // group names it as its own row now — see INSTALLER_ONLY_ITEMS in
    // nav.ts. Managers still reach it only through /warehouse.)
    "/storage",
    "/receive",
    // Ticket 08b: the arrival check is reached from the warehouse page's
    // Going out section. It is an occasional damage report, not a daily
    // destination, and a menu row would oversell it.
    "/storage/arrive",
    "/storage/tag",
    "/storage/out",
    // A whole job to the job site, and warehouse history (owner ask
    // 2026-09-06): reached from a job chip on the warehouse page, the
    // materials ledger and the History button — per-job doors, not menu rows.
    "/warehouse/send",
    "/warehouse/history",
    // Retired by the owner's feature review (2026-12-02): QR scanning, Model
    // Studio and Memo review lost every door on purpose. Their routes stay for
    // bookmarks, and Memo review is still linked from a notification while a
    // memo waits to be confirmed. The pages are removed in a later step.
    "/scan",
    "/studio",
    "/review",
    // Both are linked from the Settings "My values" card. They deliberately
    // do not take a bottom-bar slot or another menu row.
    "/values",
    "/values/owner",
  ];

  it("every other NAV path appears in some role's menu or bottom bar", () => {
    const reachable = new Set<string>();
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      for (const s of [...menuForRole(role), ...menuForRole(role, undefined, "new")])
        for (const item of s.items) if (item.to) reachable.add(item.to);
      for (const tab of bottomBarForRole(role))
        if ("to" in tab) reachable.add(tab.to);
    }
    const orphans = NAV.filter(
      (d) => !reachable.has(d.to) && !INTENTIONALLY_MENU_LESS.includes(d.to),
    ).map((d) => d.to);
    expect(orphans).toEqual([]);
  });

  it("the allowlist stays honest: nothing on it has quietly gained a menu row", () => {
    const reachable = new Set<string>();
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      for (const s of menuForRole(role))
        for (const item of s.items) if (item.to) reachable.add(item.to);
      for (const tab of bottomBarForRole(role))
        if ("to" in tab) reachable.add(tab.to);
    }
    expect(INTENTIONALLY_MENU_LESS.filter((p) => reachable.has(p))).toEqual([]);
  });
});

describe("Roster access", () => {
  it("keeps the page and menu supervisor/owner only even with money grants", () => {
    for (const role of ["installer", "foreman", "supervisor", "owner"] as const) {
      const allowed = role === "supervisor" || role === "owner";
      expect(canAccess(role, "/crew", { pay: true, costs: true })).toBe(allowed);
      expect(menuForRole(role, { pay: true, costs: true }).flatMap(s => s.items).some(i => i.to === "/crew")).toBe(allowed);
    }
  });
});
