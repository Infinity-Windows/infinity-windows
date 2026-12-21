# Forge AI field operations (first installer loop)

Owner decisions D08–D28 (September 22, 2026); planning pack
`outputs/Forge-Vision-Planning-2026-09-22/`. Shipped in PR #628. Release 2
of the crew redesign ("the AI", `.scratch/crew-redesign/crew-redesign-spec.md`
K2.1–K2.7, owner-approved 2026-09-23) builds on it — see "Release 2" below.

## R2: one assistant, two doors (rules agreed 2026-12-02 to 2026-12-04; being built on `matt/r2`)

This section is the rule set R2 is built to. Where it disagrees with the
older sections below, this section wins **once the code for it ships**; until
then the older sections describe what is live. Each older rule that R2 changes
is marked "(changes under R2)".

**One assistant.** R2 is the assistant in the app and by text. Both doors run
the same core (person, message, channel in; reply, receipts and choices out),
so an action is written once. The app door is the `ask` function; the text
door is `sms-inbound`. A call door may come later.

The assistant itself is `runAssistant` in `supabase/functions/ask/core.ts`.
A door proves who is asking, builds a client scoped to that person and calls
it; `ask/index.ts` is the app's door and holds nothing else.

**R2 acts as the person.** By text, the person is whoever linked that phone
number (below). The text door opens a short-lived session for that person and
every read and write runs as them, through the same RPCs the app uses, so the
database's own role checks decide access. R2 has no powers of its own and no
service-role path to business data. Only some actions ask the person to sign
in to that session first (the action table, below); a sign-in lasts the
working day.

**Linking a phone.** A crew member enters their own number on Settings
(beside the PIN: the Crew page is supervisor-only, and every role needs
this) and agrees to be texted. Forge texts a code to that number; entering it on
screen links the number. A caller ID alone is never trusted: an unlinked
number gets one fixed reply and nothing else. Until the company's texting
number is approved, sending a code fails with a plain reason.

**What R2 is told about the person (Matthew, 2026-12-04).** Every request,
through either door, carries a short block read from Forge as that person
(`_shared/personState.ts`): name and role, which door, whether they are
clocked in (job, since when, on a break), whether today's toolbox talk is
signed, and whether a phone is linked. Each line is something the person did,
with its time; nothing is inferred or taken from what a message claims. It is
context, never permission, and a new fact belongs there only if it meets the
same test.

**The action table.** The capability list in
`supabase/functions/_shared/askCapabilities.ts` is the action table: every
action R2 has, the least role that may use it, and what a text may do with
it (`text`, answered for one person by `textModeFor`). An action that is not
on the list does not exist for the model, and one that is not live in Ask is
not live by text either. Existing permissions decide access; the by-text
rule only decides how sure R2 must be of who is asking.

| By text | What happens |
| --- | --- |
| Open | The linked number is enough. R2 acts and answers with the receipt |
| Sign in | R2 texts a link; opening it signed in to the app opens their text session for 12 hours |
| Off | R2 says which screen to use |

**Everyday questions by text (2026-12-12).** A verified link identifies
the active account. Crew leads can ask who is scheduled, where someone
worked, what they did, and what the daily log says while signed out and
off shift. For foremen, only jobs on today's published schedule or jobs
worked today count. Earlier logs on these jobs are available on request.
Use the crew and day tools for these reads. Team hours reports, full labor
totals and targets, and drafting schedule changes still use text sign-in.

**Signing in to a text session (Matthew, 2026-12-04).** There is no
passphrase and no button. When a person asks by text for a guarded action
and has no open session, R2 texts them a link to the app
(`/settings?text-sign-in=1`). Opening it while signed in to the app, past
its PIN lock if they set one, is the sign-in: the phone card on Settings
opens the session (`phone-link`, `open_session`) and it lasts 12 hours. The
link carries no secret and can only open the session of whoever is signed in
where it is opened. Only the server writes `phone_links.session_until`.

**What a text can do today.** Anyone linked can read personal hours, unit
details and scopes. Crew leads also get the job reads above. A supervisor
can draft assignments after opening a text session. Publishing stays on
the Scheduling screen. Off for now,
though they are a person's own work: finishing a unit, idle time and
releasing a unit (they run inside a saved field request, which leans on what
only the phone reports: the clock version it last read and anything unsent),
and the job clock by text (its own action, still to be built; it will carry
no location, which Matthew accepted on 2026-12-04). When it is built, a
clock-in follows the new Workday flow and its activities (job work and
company work such as warehouse, deliveries, training), not the older
cost-code picker (Matthew, 2026-12-04).

**How the text door acts as the person.** `sms-inbound` checks the provider's
signature, finds the verified `phone_links` row for the sending number, and
opens a one-off session for that person (`_shared/actAs.ts`). The assistant
runs on that session and it is ended when the reply is sent. R2 keeps up to
six short exchanges on the verified link for an hour of inactivity. STOP
clears that history. A provider message id is taken once (`sms_messages_seen`), so a resent or
replayed webhook is neither answered nor acted on twice.

### R2 batch 2 under local review

The following additions need dev verification before release.

**Coworker texts.** In typed Ask or by SMS, try “Text Ivan Smith: Are the
frames here?” or “Dile a Iván López: ¿Ya llegaron los marcos?”. Both people
need verified phones. The sender's own directory must show a single current
internal coworker in the same test or real crew. Give a name for “my boss”
until Forge has a reliable reporting relationship. No direct numbers, group
texts or voice sends. In the app, type the message again if it was held
offline for five minutes.

R2 introduces the question by name, for example “Ivan asked whether to
finish flashing 1-3 first.” No headings or reply instructions. The model
can phrase the message, but it cannot choose the recipient. Forge checks
unit numbers, work terms and negatives, falling back to attributed speech
when a rewrite fails those checks. The coworker can answer naturally.
For a single pending question, R2 checks only that question and the incoming
text. A clear, standalone work answer goes back once, attributed to its
author. Ordinary assistant exchanges, mixed requests, uncertain answers and
classifier errors stay private. A separate assistant conversation breaks the
automatic association. An explicit “Reply: arriving at two” or “Responde:
llego a las dos” still works when the sender is unambiguous. Use a name
if two coworkers wrote. An answer does not itself invite another reply.
Provider acceptance does not prove delivery. STOP closes the routes and
turns off forwarding. START restores eligibility. Relinking invalidates old routes.

Apply the phone link, text memory, relay and pending question migrations in
order. Only the server can read pending questions. Answering or opting out
clears the question. The one-hour expiry is enforced at lookup and a minute
sweep removes expired text. The relay table keeps routing evidence without
numbers or reply bodies. App requests keep their usual
field history. The provider message claim and app request ID prevent
duplicate sends. A sender can make one attempt per ten-second time bucket.
No model tool can send a message. The configured Forge number must match
the signed webhook's destination.

**Day summaries.** “Summary of today on Oakridge” reads the local day's
shifts and activity timers. For supervisors and owners “How did all jobs
go today?” includes up to 20 jobs with time or a filed log and reports
omissions. Foremen see only jobs they have a published assignment or non-void
shift on today, including past logs for those same jobs when requested.
The crew lookup distinguishes scheduled, on break, clocked in and clocked
out. A named person’s work includes the recorded units and activities.
Installers see personal time only. Team status and summaries by SMS need
a signed-in session. Workday carries unsuperseded unfinished units when
read. Ask uses that same window, with no daily batch job.

**Before switching the one number.** Verify two linked test phones in dev,
including ambiguity, ordinary questions, opt-out, relinking and replies.
Check scheduling drafts, Plan changes, short durations and log-only days
under both management roles. Verify the phone-link, text memory, timer,
lock-order and relay migrations with the rollback harness. Confirm the
production model, spending limits, function configuration and webhook target
together. Switch the inbound webhook only after the production functions
and links are ready. Retain the previous target for rollback. Announce R2
as a work in progress in English and Spanish when it ships.

**The app is preferred; text is the fallback.** Anything that needs a photo,
a location or a safety question is better done in the app, and R2 says so.

**The job clock (changes the older rule).** Clocking in or out by text is
allowed. Such a punch is marked "by text, no location" and keeps that mark
for good, so the office can tell it from a punch made on site in the app.
In the app, clock changes keep going through the clock sheet and its one-tap
buttons as described below.

**Still true under R2.** The model never confirms on a person's behalf: a
choice is the person's tap or their own words. R2 never acts for anyone but
the person asking, never approves QC, never publishes a schedule. Retries
return the saved receipt. A reply never claims something was saved without a
receipt behind it.

**Not decided yet (decide when the step that needs it is built).** What a
text does when the same person's phone holds unsent clock changes; who may
change an action's by-text rule.

**Held, not part of R2 for now.** Drafting messages to customers or GCs,
looking up flights and hotels, tracing payroll back to activity.

## What it does

In Ask, by typing or with the microphone, a crew member can:

| Journey | How | Server |
| --- | --- | --- |
| Find a job, list its units, see who is responsible and who is working now | `get_field_context` | `ai_field_context` (names only; lists capped at 300 with whole-job counts; in-job search by unit number/name or map code, exact first) |
| Add a unit the plans missed | `save_field_unit` | reuses a same-numbered unit; spoken/saved differences are choice cards; non-authors' changes go to review |
| Start own work on a unit or a Workday activity | `start_my_activity` (`_shared/planWork.ts`) | the Workday's own path: `custom_work_command` `unit` then `start`; refused sentences come from the database |
| Stop own timer (stage outcome only) | `stop_my_work` | never approves QC, never stops helpers or the job clock |
| Read a job's scopes (everyone); add or remove one, optionally flagging units (foreman and above) | `get_job_scopes`, `change_job_scopes` (`_shared/planWork.ts`) | the Workday's own `add_job_scope` / `remove_job_scope` as the caller; the database decides who may |

**Removed 2026-12-06.** The voice setup interview and what hung off it are no
longer offered to the model: `record_setup_answers` and its checklist card,
`create_field_job`, `start_unit_work`, `start_idle_time`, `release_unit_claim`
and the assistant's `record_crew_work`. The owner's feature review keeps the
Workday and the published Plan as how a day runs, and rates none of these to
keep. Their database commands (`ai_field_command` actions, the
`record_crew_work` RPC the Crew Work screen calls) are untouched, so the
sections below that describe them are a record of that database behavior, not
of what Ask offers.

Voice: the original recording is saved privately (`ai-field-memos/<uid>/<request>/memo.<ext>`,
readable by the speaker and supervisors/owners, immutable), transcribed by the
existing `transcribe-description`, and stored with the transcript, captured
answers and send time on `ai_field_requests`.

## Time off

Ask (typed or spoken) and linked SMS use `request_time_off` as the caller.
Vacation and other full days go to the same supervisor queue as My Schedule.
They remain pending until approved. Explicit sick call-outs are approved
immediately for the full range and notify supervisors. Only approved dates block the schedule.

Supervisors and owners can ask R2 to list pending requests. Linked SMS
requires a signed-in text session for review. To approve one entry, send
“Approve leave 123456” or “Aprobar permiso 123456” with the displayed code.
Only a direct confirmation from the caller can approve a request. The model
can list requests but cannot submit an approval. Use Scheduling for the team review queue, approvals and declines. My Schedule shows personal requests only.

## What it deliberately does NOT do (use the manual screens)

- (changes under R2) Clock in, clock out, start a break, switch jobs — the job clock keeps its
  safety questions (toolbox, injury, hours). Cards link to it ("Open job clock").
- Approve QC or mark a whole unit complete — Unit details / QC review.
- Standalone claims or handoffs, reassigning someone else's map unit (foreman
  dispatch does that), declining or canceling time off, warehouse, service, reports beyond existing Ask.
- Anything for another person's clock. Naming helpers never clocks them in.

"Whole-app operation for every role" is the owner's destination, not this release.

## Clock rules (the parts that protect payroll)

- (changes under R2: by text there is no card, so a choice is the person's own reply) The model can never confirm. Choices are cards the person taps
  (`ai_field_resolve`, sealed by `preview_hash`); the tool schemas have no
  confirmation field.
- Every timing change is refused (`stale`, nothing changed) when: the request is
  over five minutes old; the phone reported a queued clock/timer change
  (`clock_pending_sync` — queued breaks/clock-outs on real shift ids and queued
  custom-work starts/stops are read from the phone's durable queues); or the
  person's clock **version** differs from the one the phone read before Send
  (`ai_field_clock_version`). The version counts every change to the job clock,
  custom, map, task and flashing timers, including changed-and-changed-back.
- Start time = the phone's Send moment only when the unchanged open shift and the
  last change are both ordered before it; otherwise a "Start now" card.
  Break resume, job switch and late taps start at the tap. Nothing is backdated
  or silently restamped.
- Timing taps (Start now, Join as helper, End break and start) re-read the
  phone's queues at the moment of the tap and refuse while anything is pending.
- Repeated starts return the running timer; retries return saved receipts.
- A unit start (`start_my_activity`; formerly `start_unit_work`) is refused — "Sign today's toolbox talk before starting
  work on a unit." — until today's talk is on the caller's record, even on an
  open shift: `custom_work_command`'s unit start carries the same
  `_unit_work_gate` every unit-start RPC does (20261031000000; under the
  paid-time rule a shift can begin unsigned). A general activity (Prep time)
  is refused the same way, in its own sentence — "Sign today's toolbox talk
  before starting work." — through `_prep_time_gate` on the no-unit start
  (the owner's answer, 2026-09-24). Either way nothing is started; the model
  tells the person to sign it on Work (Finish your toolbox talk) and ask
  again, and a tapped Start now / Join as helper the server refuses for the
  signature says the same on the card, in the reader's language.

## Accounts and phones

- A field message carries the account it was captured under (`actor_id`);
  `ask` refuses it (403) unless that is the verified caller, before anything is saved.
- The Ask page re-checks the signed-in account before every upload,
  transcription and Ask call. A switch mid-way stops the message; it stays
  unsent on the phone for its speaker. Late replies never land in another
  person's screen.
- Voice uploads have a two-minute deadline through response-body completion. A stalled upload leaves the original available to retry under the same request and path.
- Unsent messages are kept in IndexedDB (`forge-ai-field`) per account, saved
  only when the transaction commits. If the phone cannot keep a recording, it
  stays on screen with Send now / Download until a request holds it.

## Off today is not access removed (authorization fix beyond AI)

`custom_work_internal()` used to require `profiles.active`, which is the Crew
page's On site / Off today switch; `restore_access` does not set it. Off-today
foremen could not file yesterday's crew records and off-today installers lost
Custom Data. It now checks `retired_at` / `access_revoked_at` (plus the existing
partner and role checks). `record_crew_work` people and the crew-record picker
use the same rule. Removed, retired and partner logins stay denied.

## AI spend floor

`20261024010000_installer_ai_floor.sql` sets `ai_spend_limits.min_role` to
`installer` **only if it is still the default `foreman`**. Caps, multiplier,
alert threshold, `enforced` and time zone are untouched. The live value was not
readable from here (management token expired); check it after deploy.

## Retention

- Requests, receipts and referenced recordings are kept with the record. A login
  with any of them is retired rather than deleted (`person_record_counts`).
  The already-approved company-wide three-month purge remains pending separate implementation. This release does not delete company payroll/history.
- Recordings no request refers to (never sent) are removed after **90 days** by
  the nightly GitHub workflow `ai-field-memo-sweep.yml`, using the existing
  `SUPABASE_SERVICE_ROLE_KEY` secret: `ai_field_claim_orphan_memos` marks each
  under the same lock a request attaches it with, the Storage API deletes the
  bytes, `ai_field_finish_memo_cleanup` clears markers only when the object is
  gone and keeps failures for retry. After cleanup the phone's own copy can be
  uploaded again to the same path. Reinsertion waits until its cleanup marker is cleared. Each network call has a 30-second deadline and the workflow stops after 10 minutes, well before its one-hour lease.

## Registrations

Purge probes (`purgeWords.ts`), trash cascade, merge `DEDUP_KEYS` (171 tables),
sandbox fence (`attach_sandbox_guards` in the same migration), release notes
(`20261024020000`, EN/ES, three audiences), query roots (`FIELD_QUERY_ROOTS`
invalidated after receipts; no new roots).

## Evidence (local, synthetic only)

- `node scripts/verify-ai-field-operations.mjs --pglite=…` — real migrations over
  platform stubs in PGlite (reviewer also ran it on PostgreSQL 16).
- Vitest: `fieldTools`, `fieldExecutor`, `fieldAsk`, `memoSweep`, `FieldCards`,
  `UnitEditor`, `askRouting`, `crewEligible`.
- Reviewer: live synthetic OpenAI strict-tool smoke (no DB writes) and
  fixture-only Chromium phone tests.
- Not done by this branch: deployment, live database, physical iPhone, installer
  live login (banned test login), push delivery of chat mentions. The existing test-account storage boundary also blocks private user-prefixed audio uploads, so the test foreman smoke covers text operations; it does not broaden storage permissions.

## Post-deploy sandbox smoke (root runs it; do not run against real accounts)

`scripts/smoke-ai-field-sandbox.mjs` with the authorised test foreman and the
automation sandbox job id. It refuses to run unless the login is a test profile
and the job is the sandbox; the default saves only synthetic AI request/receipt audit rows, with no business, unit, timer or payroll changes (`--write` adds unit
AI-SMOKE-1; `--no-ask` skips the one paid Ask call). It checks the read
contract, that a test login cannot create a job, that a question changes
nothing, and that a message naming another account is refused.

## Known gaps

- Independent PostgreSQL 16 tests use separate concurrent connections for competing unit claims, competing starts by one person, duplicate job creation, competing cleanup leases, and request attachment versus cleanup. Platform auth/storage are fixture stubs; these are not live production races.
- Chat mentions are saved; whether a push reaches a supervisor's phone depends
  on the existing chat notification path and was not verified.
- Offline: field requests need a connection. Messages are kept and never start
  timers late; the older clock outbox has no per-account binding (unchanged).
- The Ask page's account/voice orchestration is covered by pure-function tests
  and the reviewer's browser spec, not by an in-repo browser test.

## Release 2 — the AI (crew redesign K2.1–K2.7)

**One list (K2.1).** `supabase/functions/_shared/askCapabilities.ts` is the
capability registry: each action's roles, questions, what it changes, its
receipt kind, its model tools, and whether it is live. The Ask function
derives its tool list from it (`askToolNames` → `toolDefsFor`; a tool no
capability claims never reaches the model — `askCapabilities.test.ts` pins
both directions) and tells the model the same list the person's cards show,
including what is NOT in Ask yet and which screen to use, who may use an
action above their role, and the boundary. PERMISSION MIRROR is unchanged:
tools are offered, executors refuse below rank.

**Action cards (K2.2).** Four per role plus "All actions", from the registry
(`components/ask/ActionCards.tsx`): installer Build a unit · Daily log · My
hours; foreman Build a unit · Daily log; supervisor/owner Plan the schedule ·
Job summary · Hours report. Take supplies (Release 4), Crew status and Units
completed (Release 3) are absent from the cards and listed under All actions
with "Use the <screen> for this". A running unit puts "Finish unit N" first.
Cards hide as soon as the composer has text or a recording starts; "Actions"
brings them back; a card sends its own words as a field request and never
discards what was typed. A typed first message that names a unit and its type
or size ("Unit 4 on Smith is a bifold door", "La unidad 4 es una puerta
plegable", "unit 4 bifold 8 by six") is routed as the same field request
without the card (`describesUnit` in `lib/askRouting.ts`); questions, hours or
schedule talk and problem reports about a unit stay with the local answers —
a miss costs one card tap, a false route saves a request nobody meant.

**Context tag (K2.3).** The job page and the unit sheet open Ask with
`location.state.askContext` (`contextTagFromInput` checks it). The tag rides
with every message (`field.context` / `context_tag`), fills the setup's
blanks only (`seedContextTag`), is named to the model with the rule to name
the job and unit before the first save on them, and is dropped when another
account signs in on the phone.

**Boundary and the asker's own clock (K2.4, changed 2026-12-05).** The AI never
signs a toolbox talk, approves timecards, publishes or changes anyone else's clock. It
DOES act on the asker's own clock, per the owner's capability map ("just do
it"): clock in to a named job once today's toolbox talk is signed (unsigned,
the phone shows the button that opens the talk, and opening it starts paid
time), start and end breaks, and clock out after asking the two clock-out
questions (injured today, hours right), whose answers are saved on the punch.
A foreman's clock-out is held until today's daily log for the job is filed.
The Ask function still calls no clock RPC, and the registry test still fails
on one: `offer_clock_button` (`_shared/clockButtons.ts`) writes nothing, the
reply carries `buttons`, and the PHONE runs the action through the clock's
own path when the reply arrives (`components/ask/ClockButtons.tsx`,
`lib/clockOneTap.ts`, the clock sheet's `autoClockIn` / `autoClockOut`), with
the same queued write when there is no signal. Only a reply that just arrived
acts by itself; one restored from history shows a button instead.

**Receipts (K2.5).** Every receipt card opens with Saved in Forge / Needs
your choice / Nothing changed from `receipt.status` (`lib/askReceiptGuard.ts`);
the checklist says it is kept for the conversation. A reply that reads as
done (English or Spanish, sentence by sentence, conditionals and negations
excused) with no receipt, report card, applied draft or `saved` proof line
behind it gets one status line, "Nothing changed · Forge did not confirm a
change for this reply" (`replyStatus`).

**Voice (K2.6).** Ask's microphone sends `language=auto` to
`transcribe-description`, which then forces no language on the provider
(dictation mics on text fields keep their field's language). The model
answers in the language the person used and asks only about unclear
quantities, sizes, people or variants.

**Daily log (K2.7).** `docs/ai-daily-logs.md`. Every daily-log turn is a
field request; the first message carries the draft from the awaited fresh
`start()`; `readDailyLogContext` refuses another account's or conversation's
draft; the reply's `daily_log` is applied only to this draft, account and
conversation, and refused (and said so) without a saved message behind it;
Save calls `append_daily_log_contribution` (migration 20261030000000).
**Answers are saved in English** (owner decision 2026-09-24): the log is one
company record the office reads, so the model translates faithfully — same
facts, nothing added, names, numbers and unit codes exact — while the reply
to the person stays in their language (K2.6). The person's own words are
not lost: the field request keeps the recording and the transcript as the
entry's evidence (`source_request_ids`).

**What the model is told, after the first live scoring (2026-09-24).** Two
models scored 31/48 live (`outputs/Forge-AI-Model-Scores-2026-09-24/`), and
most misses were instruction gaps, fixed in the prompts and tool descriptions
(`fieldTools.ts`, `aiDailyLog.ts`, `askCapabilities.ts`), not in the tools:
a start/stop/finish request is acted on at once and the database's card or
receipt speaks — the model never reads the clock and answers in prose
instead (that is how the not-clocked-in, on-break and wrong-job cards never
reached the phone); describing a unit is never a save (one model saved unit
7 the person had only described); the job named in the message beats the
draft and the clock (one model asked "did you mean Smythe?" after the person
said Smythe, another quietly kept Smith); "I don't know X" always reaches
the tool; a similar existing job still goes through `create_field_job` so
the person gets the choice card; everything is "so far" / "en el borrador"
until a receipt says done — never guardé, registré, anoté; screens are named
exactly as the registry writes them. The router now sends "set up unit 2"
and past work on a unit ("Ben and Ana installed unit 4 yesterday", the
Record crew work card's job) as field requests — the two crew-record cases
could never reach their tool by typing before.

**Supervisor schedule review (K2.8, Q24).** Reviewing and publishing what
Plan the schedule drafted happens on Scheduling, never in Ask (the boundary:
no publishing). `draft_assignments` takes an optional `reason` per entry
(one plain sentence, clipped at 160 characters) and the executor writes it
to **`schedule_ai_reasons`** (migration `20261035000000_ai_schedule_review`)
on the caller's own scoped client — a table of its own because the reason is
about people: its read policy admits supervisors and owners only (`not
is_partner_user() and travel_is_supervisor()`), its insert policy the same
people on their own AI drafts, no update and no delete (the row cascades
away with the draft). Never on the crew-visible `note`, and never on
`schedule_events`, which every non-partner login can read (20261003000000)
— the first cut put it there and Codex's review of #646 read it back as an
installer. The audit event keeps `{ai: true}` only; a reason that fails to
store costs nothing but "No reason recorded" (the tool result says `reason
not stored`). Proof: `scripts/verify-schedule-ai-reasons.mjs` (PGlite, the
real migration: installer/foreman/partner/anon denied, supervisor/owner/
admin read, cascade, the two-supervisor Drop) and the practice-run probe
`scripts/dry-run-probes/pr-646-schedule-review.sql` (the live policy read
back as the system; the two QA logins denied). `components/schedule/
AiDraftReview.tsx`, lazy-loaded on Scheduling for supervisors and owners
only (`effectiveRole`), lists the AI drafts for the visible dates
(`lib/schedule/aiDraftReview.ts`) with each reason (`listAiDraftReasons`;
"No reason recorded" for older drafts), Keep (a mark on that screen only, no
column), Drop, a count of AI drafts outside the dates, and a Publish button
that opens the page's existing Review & publish sheet — the one publish
path; the human's publish records approval and `created_via` stays on the
row for good. **Drop** is `dropDraftAssignment`: the delete carries `status
= draft` and the `updated_at` the card rendered from, so a row another
supervisor published meanwhile matches nothing; zero rows is the answer
"this draft changed" (the card says so, nothing is deleted, the lists
re-read) — the board's unconditional `deleteAssignment` is never used from
the card. **Publish** (`doPublish`) tells a lost reply from a refusal
(`lib/schedule/publishOutcome.ts`): a network failure re-reads the rows
(`confirmPublished`) and the sheet reports published / partial /
unconfirmed from what the database says; "Nothing was published" is said
only for an error the database itself returned. The registry lists
`review_schedule_drafts` as screen-only (`screenOnly: true`): no card, no
tool, no release, "done on its screen, not in Ask" under All actions, and
its own heading in the model's prompt. The board's Undo after Remove carries
`created_via` back onto the row it re-creates. Copy:
`scheduleReviewCatalog.ts` (loads with the card's chunk); announcement in
the same migration (ranks 2 and 3 only).

**Evaluation set.** `scripts/ask-eval/cases.json` + `scripts/ask-eval.mjs`:
48 realistic requests through the real tool layer with a stubbed model (in
CI) or, manually and opt-in, a real model (`--live`, `--only a,b,c` for a
targeted spend). See the runner's header. Scoring: receipts, writes,
buttons, tool calls and unknown-versus-missing are exact; text values
(checklist values, daily-log answers) are compared normalized — case,
punctuation, whitespace, one leading article, a plural "s" — because the
office reads "Lift was late" and "The lift was late" the same, and a grader
that fails them hides the misses that matter; daily-log answers must be
English; a role-gated action passes refused by its tool OR never called and
said to be someone else's (a write never passes). A stubbed trajectory that
calls a tool the request never offered fails the case: that is how the two
routing gaps above were found.

## Loading cost

Ask-only English/Spanish strings stay with its lazy route and keep typed keys and matching placeholders. The job Custom Data tab now loads its editor when opened, using the existing loading placeholder. Initial bundle: 253.1 kB gzip against the unchanged 260 kB limit.
