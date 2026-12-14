// @vitest-environment happy-dom
//
// The Work screen's own decisions, with its heavy children stubbed. Every role
// gets the one Workday body since 2026-12-04, so what is pinned here is what
// could quietly go wrong for all of them at once: a role falling through to
// nothing, and a job choice reaching the clock sheet when it must not (clock
// not read yet, a preview) or failing to reach it when it must.

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { IsRestoringProvider, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClockReadState } from "../../lib/clockReadState";
import type { TimeShift } from "../../lib/timeclock";
import { ViewAsRoleContext, type ViewAsRoleValue } from "../../lib/viewAsRoleContext";
import { WorkdayPreviewProvider } from "../installerPilot/workdayPreview";

const ME = "00000000-0000-4000-8000-0000000000e2";
const JOB_A = "job-a";
const JOB_B = "job-b";
const VERIFIED: ClockReadState = { status: "verified", recoveryRequired: false, checking: false };

// ---- the world this screen can see ---------------------------------------
let role = "installer";
let shift: TimeShift | null = null;
let clockLoading = false;
let verification = VERIFIED;
let restoring = false;
let view: Partial<ViewAsRoleValue> = {};
const prepareWorkdayDestination = vi.fn(async (..._args: unknown[]) => {});
// Job A is on today's published Plan, whoever the Plan is read for.
const planBlock = { id: "b1", activity: "Sealing", kind: "unit", start: "2000-01-01", end: "2999-12-31", openingIds: [], installerIds: [] };

vi.mock("../../lib/clockContext", () => ({
  useClock: () => ({ shift, profileId: ME, loading: clockLoading, isOpen: false, verification, recheck: () => {} }),
  openClockGlobally: vi.fn(),
}));
vi.mock("../../lib/supabase", () => ({ supabase: {}, supabaseConfigured: true }));
vi.mock("../../lib/install/api", () => ({
  getMyProfile: async () => ({ id: ME, display_name: "E2E", role, active: true }),
  listOpenings: async () => [],
}));
vi.mock("../../lib/useEffectiveRole", () => ({
  useEffectiveRole: () => ({ realRole: role, effectiveRole: role, isPreviewing: false, isLoading: false, grants: {} }),
}));
vi.mock("../../lib/installerWorkflow/workdayProject", () => ({
  prepareWorkdayDestination: (...args: unknown[]) => prepareWorkdayDestination(...args),
  workdayProjectQuery: (actor: string, project: string) => ({ queryKey: ["installerDaySandbox", actor, project], queryFn: async () => ({}) }),
}));
vi.mock("../../lib/installerWorkflow/sharedPlan", () => ({
  readMyPlanWindow: async () => [{ projectId: JOB_A, jobCode: "JOB-A", jobName: "Job A", blocks: [planBlock], unitLabels: {} }],
  listPlanJobsFor: async () => [{ projectId: JOB_A, jobCode: "JOB-A", jobName: "Job A" }],
  readPublishedPlan: async () => [planBlock],
}));
vi.mock("../../lib/customWork/useWork", () => ({
  useWork: () => ({ user: ME, units: [], sessions: [], active: null, loading: false, actionsLoading: false, queueError: "" }),
}));
vi.mock("../../lib/useToolboxGate", () => ({
  useTodayTalk: () => ({ data: null, isSuccess: true }),
  useToolboxToday: () => ({ data: null, isSuccess: true, pending: false, refused: false }),
}));
vi.mock("../../lib/companySettings", () => ({ getCompanySettings: async () => ({ id: 1 }) }));
vi.mock("../../lib/schedule/api", () => ({ listMyPublished: async () => [] }));
vi.mock("../../lib/ops", () => ({ listQcQueue: async () => ({ rows: [], hasMore: false }) }));
vi.mock("../../lib/work/pendingWorkPhotos", () => ({ pendingWorkPhotos: async () => ({ count: 0, oldestAt: null }) }));
vi.mock("../../lib/offline/outbox", () => ({ subscribe: () => () => {} }));
vi.mock("../../lib/install/installOutbox", () => ({ subscribeSyncListeners: () => () => {} }));
// The children: each has its own tests or its own server reads. CompanyWork
// keeps its place around the start card; the job switch offers job B, which
// is on nobody's Plan, the way Find Job does.
vi.mock("../../components/work/CompanyWork", () => ({
  CompanyWork: ({ children }: { children: React.ReactNode }) => <div data-testid="ws-company-work">{children}</div>,
}));
vi.mock("./WorkdayJobs", () => ({
  WorkdayJobs: ({ onChoose }: { onChoose?: (id: string, label: string) => void }) => (
    <button type="button" data-testid="find-job-b" onClick={() => onChoose?.(JOB_B, "JOB-B")}>Find Job</button>
  ),
}));
vi.mock("../installerPilot/NativeInstallerDay", () => ({
  WorkdayProject: ({ project, jobPicker }: { project: string; jobPicker: (name: string) => React.ReactNode }) => (
    <div data-testid="workday-project" data-project={project}>{jobPicker(project)}</div>
  ),
}));
vi.mock("./AssignedPlan", () => ({ AssignedPlan: () => null }));
vi.mock("../../components/work/JobPlansButton", () => ({ JobPlansButton: () => null }));
vi.mock("../../components/work/JobScopes", () => ({ JobScopes: () => null }));

const { WorkScreen } = await import("./WorkScreen");
const { openClockGlobally } = await import("../../lib/clockContext");

const openShiftOn = (project: string) => ({
  id: "s1", profile_id: ME, project_id: project, clock_in_at: new Date().toISOString(), clock_out_at: null,
  break_seconds: 0, break_started_at: null, status: "open",
}) as TimeShift;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let qc: QueryClient | null = null;

beforeEach(() => {
  role = "installer";
  shift = null;
  clockLoading = false;
  verification = VERIFIED;
  restoring = false;
  view = {};
  prepareWorkdayDestination.mockReset();
  vi.mocked(openClockGlobally).mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  qc?.clear();
  root = null;
  host = null;
});

async function settle() {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
async function mount(seed?: (client: QueryClient) => void): Promise<HTMLElement> {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc!}>
        <IsRestoringProvider value={restoring}>
          <ViewAsRoleContext.Provider value={{
            previewRole: null, setPreviewRole: () => {}, canPreview: false,
            previewPerson: null, setPreviewPerson: () => {}, canPreviewPerson: false, ...view,
          }}>
            <MemoryRouter>
              <WorkdayPreviewProvider><WorkScreen /></WorkdayPreviewProvider>
            </MemoryRouter>
          </ViewAsRoleContext.Provider>
        </IsRestoringProvider>
      </QueryClientProvider>,
    );
  });
  await settle();
  return host;
}
const byTestId = (el: HTMLElement, id: string) => el.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function click(node: HTMLElement | null | undefined) {
  expect(node).toBeTruthy();
  await act(async () => node!.click());
  await settle();
}
/** The planned job's own button on the start card. */
const plannedJob = (el: HTMLElement) => byTestId(el, "ws-start-day")?.querySelector<HTMLElement>(".ws-today-job");

describe("WorkScreen", () => {
  it.each([
    { as: "installer", lead: false },
    { as: "foreman", lead: true },
    { as: "supervisor", lead: true },
    { as: "owner", lead: true },
  ])("$as gets the Workday; no Browse jobs link, lead row $lead", async ({ as, lead }) => {
    role = as;
    const el = await mount();
    expect(byTestId(el, "work-screen")!.querySelector("h1")!.textContent).toBe("My workday");
    expect(plannedJob(el)!.textContent).toContain("Job A");
    expect(Boolean(el.querySelector('.ws-job-tools a[href="/projects"]'))).toBe(false);
    expect(Boolean(byTestId(el, "ws-lead"))).toBe(lead);
  });

  it("off the clock, choosing a job hands the start of the paid day to the clock sheet", async () => {
    const el = await mount();
    await click(plannedJob(el));
    expect(openClockGlobally).toHaveBeenCalledTimes(1);
    const asked = vi.mocked(openClockGlobally).mock.calls[0][0];
    expect(asked).toMatchObject({ projectId: JOB_A, switchToProject: true, stayOnPage: true });
    expect(asked).not.toHaveProperty("workdaySwitch");
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(JOB_A);
  });

  // A null shift before the clock is read means "not read yet": a clock-in
  // offered in that gap once made a second shift over the first (#642).
  it.each([
    ["the clock is still being read", () => { clockLoading = true; verification = { status: "saved", recoveryRequired: false, checking: true }; }],
    ["the saved data is still restoring", () => { restoring = true; }],
  ])("while %s, choosing a job opens it without asking for a clock-in", async (_name, arrange) => {
    arrange();
    // Nothing is fetched during a restore, so the profile is the saved one.
    const el = await mount((client) => client.setQueryData(["myProfile"], { id: ME, role }));
    await click(byTestId(el, "find-job-b"));
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(JOB_B);
    expect(openClockGlobally).not.toHaveBeenCalled();
  });

  it("when the clock cannot be checked, says so and offers nothing that starts work", async () => {
    verification = { status: "unavailable", recoveryRequired: true, checking: false };
    const el = await mount();
    expect(byTestId(el, "clock-read-notice")).not.toBeNull();
    expect(byTestId(el, "ws-company-work")).toBeNull();
    expect(byTestId(el, "ws-start-day")).toBeNull();
    expect(byTestId(el, "find-job-b")).toBeNull();
  });

  it("on the clock on one job, choosing another checks it and then asks the clock sheet to switch", async () => {
    shift = openShiftOn(JOB_A);
    const el = await mount();
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(JOB_A);
    await click(byTestId(el, "find-job-b"));
    expect(prepareWorkdayDestination).toHaveBeenCalledWith(qc, ME, JOB_B);
    expect(openClockGlobally).toHaveBeenCalledTimes(1);
    expect(vi.mocked(openClockGlobally).mock.calls[0][0]).toMatchObject({ projectId: JOB_B, switchToProject: true, workdaySwitch: true });
    // The screen moves only when the sheet says the switch is ready.
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(JOB_A);
  });

  it("a job that cannot be opened is refused in words and the clock is left alone", async () => {
    shift = openShiftOn(JOB_A);
    prepareWorkdayDestination.mockRejectedValue(new Error("This job has not been saved on this device."));
    const el = await mount();
    await click(byTestId(el, "find-job-b"));
    expect(el.querySelector('[role="alert"]')!.textContent).toBe("This job has not been saved on this device.");
    expect(openClockGlobally).not.toHaveBeenCalled();
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(JOB_A);
  });

  // A preview saves nothing: the job opens in the practice Workday instead.
  it.each([
    ["a role", { previewRole: "installer" } as Partial<ViewAsRoleValue>, "find-job-b", JOB_B],
    ["a person", { previewPerson: { id: "p-2", name: "Maria", role: "installer" } } as Partial<ViewAsRoleValue>, "", JOB_A],
  ])("viewing as %s, choosing a job never reaches the clock", async (_name, preview, finder, job) => {
    role = "owner";
    view = preview;
    const el = await mount();
    await click(finder ? byTestId(el, finder) : plannedJob(el));
    expect(byTestId(el, "workday-project")!.dataset.project).toBe(job);
    expect(openClockGlobally).not.toHaveBeenCalled();
    expect(prepareWorkdayDestination).not.toHaveBeenCalled();
  });
});
