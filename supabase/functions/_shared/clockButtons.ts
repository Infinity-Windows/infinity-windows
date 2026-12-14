/**
 * Clock actions under a reply (crew redesign K2.4, changed 2026-12-05).
 *
 * CLOCK IN is done for the person. The owner's capability map marks it "just
 * do it" once today's toolbox talk is signed, and Matthew retired the older
 * "the AI never changes a clock" rule for it on 2026-12-05. The model still
 * writes nothing: it names the job, and the PHONE clocks in through the same
 * job-clock path the Workday uses (its own punch id, its offline queue, the
 * server's toolbox gate). With the talk unsigned the phone shows a button
 * that opens it, and opening it starts paid time.
 *
 * BREAKS AND CLOCK-OUT are done for the person too (the same map, the same
 * day). A break whose kind was said, and the end of a break, run on the phone
 * as the reply shows. Clock-out first has its two questions asked by the
 * model, injured today and are the hours right, and the answers ride to the
 * phone, which saves them with the punch exactly as the clock sheet does.
 * Without both answers there is no action at all. The tool is still named
 * `offer_clock_button` and still writes nothing itself. Pure — no Deno, no
 * fetch — so the app's tests and the Ask function share one definition.
 */
import type { AnthropicToolDef } from "./anthropicTools.ts";

export const CLOCK_BUTTON_ACTIONS = ["start_break", "end_break", "clock_in", "clock_out"] as const;
export type ClockButtonAction = (typeof CLOCK_BUTTON_ACTIONS)[number];
export const BREAK_TYPES = ["lunch", "rest", "other"] as const;
/** The Workday's general job activities (app/src/lib/installerWorkflow/pilotActivities.ts, kind "general"). */
export const CLOCK_IN_ACTIVITIES = ["Setup", "Loading product", "Travel", "Travel with product", "Unloading product", "Hauling", "Safety / game plan", "Consulting / planning", "Waiting / blocked", "Cleanup"] as const;
export type ClockBreakType = (typeof BREAK_TYPES)[number];

/** One button under a reply. `break_type` only means something for start_break. */
export interface ClockButton {
  action: ClockButtonAction;
  break_type: ClockBreakType | null;
  /** clock_in only: the job Forge matched to what the person said. */
  project?: { id: string; label: string } | null;
  /** clock_in only: the general job work they said they are starting on; the phone starts it with the clock. */
  activity?: string | null;
  /** clock_in only: the unit activity they asked to start on that job. Set by
   * Forge, never by the model; the phone starts it once the clock lands. */
  unit?: { id: string; label: string; activity: string } | null;
  /** Forge already did it, as the person, before the reply was written
   * (breaks, 2026-12-06): the phone shows a badge and runs nothing.
   * "log_first": a clock-out held until the day's log is filed; the phone
   * shows a button that starts the log and clocks nobody out. */
  result?: "done" | "log_first";
  /** clock_out only: the person's answers to the two clock-out questions. */
  out?: { injured: boolean; injury_note: string | null; hours_right: boolean } | null;
}

export const OFFER_CLOCK_BUTTON_TOOL_NAME = "offer_clock_button";

export const OFFER_CLOCK_BUTTON_TOOL: AnthropicToolDef = {
  name: OFFER_CLOCK_BUTTON_TOOL_NAME,
  strict: true,
  description:
    "The person's own job clock. clock_in with a job: their phone clocks them in to that job itself as soon as your reply shows, once today's toolbox talk is signed; " +
    "with the talk unsigned it shows a button that opens the talk, and opening it starts their paid time. Call it as soon as they ask to clock in or start their day on a job. Already on another job, clock_in with the new job switches their job clock to it ('switch me to Miller'). " +
    "When they also say what general job work they are starting on ('I'm doing setup', 'hauling', 'unloading'), pass it as activity and the phone starts that activity on their Workday along with the clock; never guess one. Work on a named unit is not an activity here: for 'switch me to Smith and start flashing on 1-2' call this AND start_my_activity (with the job) in the same turn, and their phone starts the unit timer once the clock lands. " +
    "start_break ('going to lunch') and end_break ('back from break'): their phone starts or ends the break itself as your reply shows; with no break kind said it shows a lunch and a rest button. " +
    "clock_out: call it AT ONCE when they ask to clock out, with injured and hours_right null unless they already said them. It answers with what is needed first: the day's log when one is owed (then do the log, and ask nothing else yet), otherwise the two questions (were they injured today, are today's hours right), which you ask in one short message and then call it again with their answers. Their phone then clocks them out and saves the answers. " +
    "Never guess an answer. Never use it for anyone else's clock.",
  input_schema: {
    type: "object",
    properties: {
      action: { type: "string", enum: [...CLOCK_BUTTON_ACTIONS], description: "Which button." },
      break_type: { type: ["string", "null"], enum: [...BREAK_TYPES, null], description: "For start_break: lunch, rest or other. Null when not said (the button asks)." },
      job: { type: ["string", "null"], description: "For clock_in: the job's name or code as the person said it. Null when they named none, and for every other action." },
      activity: { type: ["string", "null"], enum: [...CLOCK_IN_ACTIVITIES, null], description: "For clock_in: the general job work they said they are starting on. Null when they said none, and for every other action." },
      injured: { type: ["boolean", "null"], description: "For clock_out: their own answer to 'were you injured today?'. Null until they have answered, and for every other action." },
      injury_note: { type: ["string", "null"], description: "For clock_out when injured: what happened, in their words. Otherwise null." },
      hours_right: { type: ["boolean", "null"], description: "For clock_out: their own answer to 'are today's hours right?'. Null until they have answered, and for every other action." },
    },
    required: ["action", "break_type", "job", "activity", "injured", "injury_note", "hours_right"],
    additionalProperties: false,
  },
};

/** The tool call's input, checked; null when it names no real button. */
export function clockButtonFromInput(input: unknown): ClockButton | null {
  const a = input && typeof input === "object" ? input as Record<string, unknown> : {};
  if (!CLOCK_BUTTON_ACTIONS.includes(a.action as ClockButtonAction)) return null;
  const breakType = a.action === "start_break" && BREAK_TYPES.includes(a.break_type as ClockBreakType) ? a.break_type as ClockBreakType : null;
  const p = a.project && typeof a.project === "object" ? a.project as Record<string, unknown> : null;
  const project = a.action === "clock_in" && p && typeof p.id === "string" && /^[0-9a-f-]{36}$/i.test(p.id) && typeof p.label === "string"
    ? { id: p.id, label: p.label.slice(0, 120) } : null;
  const activity = project && CLOCK_IN_ACTIVITIES.includes(a.activity as (typeof CLOCK_IN_ACTIVITIES)[number]) ? a.activity as string : null;
  const u = project && a.unit && typeof a.unit === "object" ? a.unit as Record<string, unknown> : null;
  const unit = u && typeof u.id === "string" && /^[0-9a-f-]{36}$/i.test(u.id) && typeof u.label === "string" && typeof u.activity === "string"
    ? { id: u.id, label: u.label.slice(0, 60), activity: u.activity.slice(0, 60) } : null;
  // The model's call carries the answers flat; a stored reply carries `out`.
  const o = a.out && typeof a.out === "object" ? a.out as Record<string, unknown> : a;
  const note = typeof o.injury_note === "string" ? o.injury_note.trim().slice(0, 1000) : "";
  const out = a.action === "clock_out" && typeof o.injured === "boolean" && typeof o.hours_right === "boolean" && (!o.injured || note)
    ? { injured: o.injured, injury_note: o.injured ? note : null, hours_right: o.hours_right } : null;
  return { action: a.action as ClockButtonAction, break_type: breakType, ...(project ? { project } : {}), ...(activity ? { activity } : {}), ...(unit ? { unit } : {}), ...(out ? { out } : {}) };
}

export interface ClockButtonState { buttons: ClockButton[] }
export const newClockButtonState = (): ClockButtonState => ({ buttons: [] });

const BUTTON_WORDS: Record<ClockButtonAction, string> = { start_break: "Start break", end_break: "End break", clock_in: "Clock in", clock_out: "Clock out" };

/** The executor for `offer_clock_button`. It never touches a clock. */
export function clockButtonExecutor(state: ClockButtonState, needsTalk = false) {
  return (name: string, input: unknown, project?: { id: string; label: string }): { content: string; is_error?: boolean } => {
    if (name !== OFFER_CLOCK_BUTTON_TOOL_NAME) return { content: "Unknown clock button tool.", is_error: true };
    const button = clockButtonFromInput(project ? { ...(input as object), project } : input);
    if (!button) return { content: "Choose start_break, end_break, clock_in or clock_out.", is_error: true };
    if (button.action === "clock_out" && !button.out) {
      return { content: JSON.stringify({ status: "ask_first", guidance: "Nothing changed. Before clocking out Forge needs two answers from the person: were they injured today (and if so, what happened), and are today's hours right. Ask both in one short message, then call this again with their answers. Never fill in an answer they did not give." }) };
    }
    if (!state.buttons.some((b) => b.action === button.action)) state.buttons.push(button);
    return {
      content: JSON.stringify({
        shown: BUTTON_WORDS[button.action],
        guidance: button.action === "clock_in"
          // A day starts on the Workday after the toolbox talk, not on a clock
          // form (Matthew, 2026-12-05); the button under the reply goes there.
          ? (button.project
            ? needsTalk
              ? "Today's talk is unsigned. Say only: Sign today’s toolbox talk to start on " + button.project.label + ". Include the requested activity and unit if known. Neither clock nor timer is confirmed yet."
              : "The phone will clock in or switch jobs. Say ‘Clocking in to " + button.project.label + "’ or ‘Switching to " + button.project.label + "’. Include the requested activity and unit if known. Do not claim the timer is already running."
            : "No job was named. Reply with only the question: \"Which job?\" Never mention cost codes or a clock form.")
          : button.action === "clock_out"
          ? "Their phone is clocking them out now with those answers saved. Reply with ONE short sentence: \"Clocking you out.\" The phone shows the result itself; do not explain how it works." +
            (button.out?.injured ? " They reported an injury: tell them this is a record, not an emergency call, and to call their supervisor or 911 if it is urgent." : "") +
            (button.out?.hours_right === false ? " They said the hours are not right: tell them the day is flagged for the office to review." : "")
          : button.action === "start_break" && !button.break_type
          ? "They did not say which break, and the phone is offering both. Reply with only the question: \"Lunch or rest?\" Do not say that nothing has started or changed: they may tap a second later and your words would then be wrong."
          : `Their phone is ${button.action === "start_break" ? `starting their ${button.break_type} break` : "ending their break"} now. Reply with ONE short sentence saying so. The phone shows the result itself; do not explain how it works.`,
      }),
    };
  };
}

/** The reply's `buttons`, read back on the phone: only real actions survive. */
export function readClockButtons(raw: unknown): ClockButton[] {
  if (!Array.isArray(raw)) return [];
  const out: ClockButton[] = [];
  for (const item of raw) {
    const b = clockButtonFromInput(item);
    const result = (item as { result?: unknown } | null)?.result;
    if (b && (result === "done" || result === "log_first")) b.result = result;
    if (b && !out.some((x) => x.action === b.action)) out.push(b);
  }
  return out;
}

export function clockButtonActivityLine(name: string): string | null {
  return name === OFFER_CLOCK_BUTTON_TOOL_NAME ? "Prepared a job-clock action" : null;
}
