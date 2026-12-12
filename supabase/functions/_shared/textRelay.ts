// No tool accepts an address or composes a message. Only the current, literal
// user turn can request a send. Never interpret a forwarded question as an
// instruction from the recipient, or put it in their assistant history.
export const REPLY_WINDOW = 60 * 60_000;
type Command = { kind: "new" | "reply" | "short"; words: string; es: boolean };

export function relayCommand(raw: string, sms: boolean): Command | null {
  const text = raw.trim();
  const start = /^(?:(?:hey\s+)?r2[,\s]+)?(?:(?:can|could|would) you |please )?(text|message|ask|tell|send a text to|dile a|preg[uú]ntale a|manda(?:le| un mensaje)? a|env[ií]a un mensaje a)\s+([\s\S]+)$/iu.exec(text);
  if (start && !/^(?:me|about|for|r2)\b/i.test(start[2])) {
    return { kind: "new", words: start[2].trim(), es: /^(dile|preg|manda|env)/i.test(start[1]) };
  }
  if (!sms) return null;
  const reply = /^(reply|respond|responde|contesta)(?:\s*[:,]\s*|\s+)([\s\S]+)$/iu.exec(text);
  if (reply) return { kind: "reply", words: reply[2].trim(), es: /^(responde|contesta)$/i.test(reply[1]) };
  // A request of their own, even "yes, show my hours", stays with R2.
  if (/^(yes|no|ok(?:ay)?|sure|on my way|sounds good|thanks|thank you|s[ií]|claro|voy|ya voy|gracias)[.!\s]*$/iu.test(text)) {
    return { kind: "short", words: text, es: /^(s[ií]\b|claro|voy|ya voy|gracias)/iu.test(text) };
  }
  return null;
}

type Person = { id: string; display_name: string };
type Link = { profile_id: string; phone: string; verified_at: string; relay_stopped_at: string | null };
type Route = { sender_id: string; sender_verified_at: string; recipient_verified_at: string; accepted_at: string };
type Directory = {
  people(): Promise<Person[]>;
  link(id: string): Promise<Link | null>;
  inbox(since: string): Promise<Route[]>;
  claim(to: Link, from: Link): Promise<boolean>;
  send(phone: string, text: string): Promise<void>;
  accepted(): Promise<void>;
};
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");

// With a colon, match the entire addressee. Otherwise prefer the longest
// full name before trying a unique first name. No fuzzy or role guesses.
function addressed(words: string, people: Person[]) {
  const prefix = /^([^:,?\n]{1,80})[:,]\s*([\s\S]*)$/.exec(words);
  const tokens = words.split(/\s+/);
  const matches = (name: string) => people.filter(p => fold(p.display_name) === fold(name));
  const first = (name: string) => people.filter(p => fold(p.display_name).split(" ")[0] === fold(name));
  if (prefix) {
    const exact = matches(prefix[1]);
    return { choices: exact.length && prefix[1].trim().includes(" ") ? exact : first(prefix[1]), body: prefix[2].trim() };
  }
  for (let i = Math.min(6, tokens.length); i >= 2; i--) {
    const choices = matches(tokens.slice(0, i).join(" "));
    if (choices.length) return { choices, body: tokens.slice(i).join(" ") };
  }
  // Unrecognized surnames must never turn into the first word of a text
  // to somebody else. For free-form messages ask for the colon.
  if (!/^(if|when|what|who|where|why|how|is|are|can|could|do|does|did|will|that|to|i|we|the|si|que|cuándo|dónde|ya)$/iu.test(tokens[1])) return { choices: [], body: "" };
  return { choices: first(tokens[0]), body: tokens.slice(1).join(" ") };
}

export async function relay(command: Command, me: string, db: Directory, now: number, lastAssistantAt: string | null): Promise<string | null> {
  const { kind, words, es } = command;
  const say = (en: string, spanish: string) => es ? spanish : en;
  const clarify = say("Nothing sent. Use a coworker’s full name and message, like “Text Ivan Smith: Are the frames here?”",
    "No se envió nada. Usa el nombre completo y el mensaje, como «Dile a Iván López: ¿Ya llegaron los marcos?»");
  const unavailable = say("Nothing sent. That coworker needs a linked phone with texting enabled.", "No se envió nada. Esa persona necesita un teléfono vinculado con mensajes activados.");
  const mine = await db.link(me);
  if (!mine || mine.relay_stopped_at) return kind === "short" ? null : say("Link your phone in Forge Settings and enable texts first.", "Primero vincula tu teléfono en Ajustes y activa los mensajes.");
  let to: Person | undefined, body = words, route: Route | undefined;
  if (kind !== "new") {
    const recent = (await db.inbox(new Date(now - REPLY_WINDOW).toISOString()))
      .filter(r => r.recipient_verified_at === mine.verified_at && Date.parse(r.accepted_at) > now - REPLY_WINDOW && Date.parse(r.accepted_at) <= now);
    if (!recent.length) return kind === "short" ? null : say("No open reply in the last hour. Text them by name.", "No hay mensajes en la última hora. Usa el nombre de la persona.");
    route = recent[0];
    if (kind === "short" && lastAssistantAt && Date.parse(lastAssistantAt) >= Date.parse(route.accepted_at)) return null;
    if (recent.some(r => r.sender_id !== recent[0].sender_id)) return clarify;
  }
  const people = await db.people();
  const sender = people.find(person => person.id === me);
  if (!sender) return clarify;
  if (route) to = people.find(person => person.id === route!.sender_id);
  else {
    const parsed = addressed(words, people);
    if (parsed.choices.length !== 1) return clarify;
    to = parsed.choices[0];
    body = parsed.body;
  }
  if (!to || to.id === me || !body || /^(and|or|y|o)\s/i.test(body)) return clarify;
  if (body.length > 600) return say("Nothing sent. Keep the message under 600 characters.", "No se envió nada. Usa menos de 600 caracteres.");
  const target = await db.link(to.id);
  if (!target || target.relay_stopped_at || (route && route.sender_verified_at !== target.verified_at)) return unavailable;
  if (!await db.claim(target, mine)) return say("No new text sent. Check the previous send or wait ten seconds.", "No se envió otro mensaje. Revisa el anterior o espera diez segundos.");
  const name = sender.display_name.replace(/\s+/g, " ").slice(0, 80);
  const message = "Forge · " + name + "\n" + body + "\n\nReply: … / Responde: … (1 h)";
  await db.send(target.phone, message);
  await db.accepted();
  return say("Sent to " + to.display_name + ". Replies come to your phone for one hour.", "Enviado a " + to.display_name + ". Recibirás las respuestas por teléfono durante una hora.");
}
