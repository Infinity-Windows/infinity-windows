// Test people and jobs for the LOCAL Supabase only (npx supabase start).
//
// The local database is built from the same migrations as production, so the
// rules are the same; this adds enough made-up crew and work to use it. It
// never talks to the shared project: it refuses any address that is not this
// machine, and it uses the local stack's own well-known demo service key.
//
//   node scripts/dev/seed-local.mjs
//
// Safe to run again: existing logins get a fresh password, rows are upserted.
// Set LOCAL_DEV_PASSWORD to give every local login one easy password instead
// (six characters or more; these people exist only in the local database).
// Passwords are generated here and written to
// ~/.config/infinity-windows/local-dev.env (outside the repo, the same place
// docs/test-account.md keeps the test installer's), never printed.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

const require = createRequire(new URL("../../app/package.json", import.meta.url));
const { createClient } = require("@supabase/supabase-js");

const status = JSON.parse(execFileSync("npx", ["--yes", "supabase@latest", "status", "-o", "json"], { encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "ignore"] }).replace(/^[^{]*/, ""));
const url = status.API_URL;
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url ?? "")) throw new Error(`Refusing to seed ${url}: this script is for the local database only.`);
const db = createClient(url, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data; };

const PEOPLE = [
  { key: "OWNER", name: "Olivia Owner", role: "owner", language: "en" },
  { key: "SUPERVISOR", name: "Sam Supervisor", role: "supervisor", language: "en" },
  { key: "FOREMAN", name: "Felipe Foreman", role: "foreman", language: "en" },
  { key: "FOREMAN2", name: "Fran Foreman", role: "foreman", language: "en" },
  { key: "INSTALLER", name: "Ivan Installer", role: "installer", language: "en" },
  { key: "INSTALLER2", name: "Ines Installer", role: "installer", language: "en" },
  { key: "INSTALLER3", name: "Ike Installer", role: "installer", language: "en" },
];

const lines = ["# Local dev logins (made-up people, local database only). Written by scripts/dev/seed-local.mjs.", `LOCAL_API_URL=${url}`];
const existing = must(await db.auth.admin.listUsers({ perPage: 200 }), "list logins").users;
for (const person of PEOPLE) {
  const email = `${person.key.toLowerCase()}@forge.test`, password = process.env.LOCAL_DEV_PASSWORD || randomBytes(18).toString("base64url");
  const found = existing.find((u) => u.email === email);
  const user = found
    ? must(await db.auth.admin.updateUserById(found.id, { password }), `reset ${email}`).user
    : must(await db.auth.admin.createUser({ email, password, email_confirm: true }), `create ${email}`).user;
  must(await db.from("profiles").upsert({ id: user.id, display_name: person.name, role: person.role, language: person.language }), `profile ${email}`);
  lines.push(`${person.key}_EMAIL=${email}`, `${person.key}_PASSWORD=${password}`);
}

// Jobs: the two demo jobs the migrations create, plus the sandbox job the
// test-login fence expects. Units only where a job has none yet.
must(await db.from("projects").upsert({ job_code: "ZZTEST", name: "TEST — automation sandbox, not a real job", status: "active" }, { onConflict: "job_code" }), "sandbox job");
const jobs = must(await db.from("projects").select("id, job_code"), "read jobs");
must(await db.from("sandbox_projects").upsert(jobs.filter((j) => j.job_code === "ZZTEST").map((j) => ({ project_id: j.id }))), "mark sandbox");
for (const job of jobs) {
  const { count } = await db.from("project_openings").select("id", { count: "exact", head: true }).eq("project_id", job.id);
  if (count) continue;
  const units = Array.from({ length: job.job_code === "OAKRIDGE" ? 12 : 6 }, (_, i) => ({ project_id: job.id, opening_code: `${Math.floor(i / 4) + 1}-${(i % 4) + 1}`, confirmed: true }));
  must(await db.from("project_openings").insert(units), `units for ${job.job_code}`);
}

const dir = join(homedir(), ".config", "infinity-windows");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "local-dev.env"), lines.join("\n") + "\n", { mode: 0o600 });
console.log(`Seeded ${PEOPLE.length} logins and ${jobs.length} jobs on ${url}. Logins are in ${join(dir, "local-dev.env")}.`);
