import { SecureStorage } from "@aparajita/capacitor-secure-storage";
import { goals } from "@/config/goals";
import { phraseOfTheDay } from "@/config/motivation";
import { commitmentsFromFile, type CalendarFile } from "@/lib/calendar-file";
import { fetchAgenda, fetchGrades, fetchLessons, login } from "@/lib/classeviva";
import { addDays, dayLabel, mondayOf, romeParts, romeToIso, toMinutes, todayInRome, weekday } from "@/lib/dates";
import { planWeek } from "@/lib/planner";
import { coherentLessons } from "@/lib/topics";
import type { SyncState, UsageSession } from "@/lib/family-sync";
import type { AgendaItem, BlockKind, BlockStatus, PastBlock, StudentData, StudyBlock, WeekPlan } from "@/lib/types";
import "./styles.css";

/**
 * Android app: reads ClasseViva from the phone (same network path as the official app),
 * keeps the credentials only in the phone's secure storage, and computes the plan locally.
 * Gabriele's commitments come from the web app's synced calendar.
 */

type Settings = { user: string; pass: string; server: string; pin: string };
type Cache = Pick<StudentData, "grades" | "agenda" | "lessons"> & {
  calendar: CalendarFile | null;
  updatedAt: string;
};
type View = "home" | "week" | "next" | "settings";

const DEFAULT_SERVER = "https://assistentestudio-pezzice.vercel.app";
const KEYS = {
  cache: "assistente-studio-cache",
  feedback: "assistente-studio-feedback",
  snapshots: "assistente-studio-snapshots",
  usage: "assistente-studio-usage",
  session: "assistente-studio-session",
};
const app = document.getElementById("app")!;

const kindLabel: Record<BlockKind, string> = {
  verifica: "Verifica",
  interrogazione: "Interrogazione",
  compito: "Compiti",
  recupero: "Recupero",
  ripasso: "Ripasso",
};
const statusLabel: Record<BlockStatus, string> = { completo: "Fatto", parziale: "In parte", "non fatto": "Non fatto" };
const statusIcon: Record<BlockStatus, string> = { completo: "✓", parziale: "½", "non fatto": "✗" };
const CLASSEVIVA_URL = "https://web.spaggiari.eu/";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fmtGrade = (n: number | null) => (n === null ? "–" : n.toFixed(2).replace(".", ","));
const shortDate = (d: string) => dayLabel(d).split(" ").slice(0, 3).join(" ");
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
const hours = (min: number) => String(Math.round((min / 60) * 10) / 10).replace(".", ",");
const blockKey = (b: StudyBlock) => `${b.date}|${b.start}|${b.subject}`;
const currentMonday = () => {
  const t = todayInRome();
  return weekday(t) === 0 ? addDays(t, 1) : mondayOf(t);
};

// ---------- storage ----------

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or unavailable: the app still works for this session */
  }
}

async function loadSettings(): Promise<Settings | null> {
  const raw = (await SecureStorage.get("settings").catch(() => null)) as string | null;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Settings;
  } catch {
    return null;
  }
}
const saveSettings = (s: Settings) => SecureStorage.set("settings", JSON.stringify(s));

const loadCache = () => readJson<Cache | null>(KEYS.cache, null);
const feedback = () => readJson<Record<string, BlockStatus>>(KEYS.feedback, {});
const snapshots = () => readJson<Record<string, StudyBlock[]>>(KEYS.snapshots, {});

function setFeedback(key: string, status: BlockStatus | null) {
  const f = feedback();
  if (status) f[key] = status;
  else delete f[key];
  writeJson(KEYS.feedback, f);
}

/** Keeps what was planned for each day, so past days (and their confirmations) stay visible. */
function saveSnapshots(plan: WeekPlan, today: string) {
  const snap = snapshots();
  for (const d of plan.days) if (d.date >= today) snap[d.date] = d.blocks;
  const oldest = addDays(today, -28);
  for (const k of Object.keys(snap)) if (k < oldest) delete snap[k];
  writeJson(KEYS.snapshots, snap);
}

/**
 * What was planned on the last 14 days with the answer given (null = no answer).
 * The planner credits work done and plans again the rest: no answer counts as not done.
 */
function history(today: string): PastBlock[] {
  const f = feedback();
  const out: PastBlock[] = [];
  for (const [date, blocks] of Object.entries(snapshots())) {
    if (date > today || date < addDays(today, -14)) continue;
    for (const b of blocks) {
      const status = f[blockKey(b)] ?? null;
      if (date === today && !status) continue;
      out.push({ ...b, status });
    }
  }
  return out;
}

// ---------- plan ----------

function computePlan(cache: Cache, weekStart: string, today: string): WeekPlan {
  const commitments = cache.calendar?.updatedAt
    ? commitmentsFromFile(
        cache.calendar,
        new Date(romeToIso(weekStart, "00:00")),
        new Date(romeToIso(addDays(weekStart, 7), "00:00")),
      )
    : [];
  return planWeek(
    { grades: cache.grades, agenda: cache.agenda, lessons: cache.lessons, commitments, goals, history: history(today) },
    weekStart,
    today,
  );
}

/** Week plan; for the current week the days from today on are remembered, to be confirmed later. */
function weekPlan(cache: Cache, weekStart: string): WeekPlan {
  const today = todayInRome();
  const plan = computePlan(cache, weekStart, today);
  if (weekStart === currentMonday()) saveSnapshots(plan, today);
  return plan;
}

/** Blocks already over (last 7 days, and today's that have ended) still without an answer. */
function toConfirm(today: string): StudyBlock[] {
  const f = feedback();
  const now = romeParts(new Date()).minutes;
  return Object.entries(snapshots())
    .filter(([date]) => date <= today && date >= addDays(today, -7))
    .flatMap(([, blocks]) => blocks)
    .filter((b) => !f[blockKey(b)] && (b.date < today || toMinutes(b.end) <= now))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

// ---------- usage and sync with the web app ----------

/**
 * Every time the app comes to the foreground counts as one opening; the time in the foreground
 * is its duration. The open session is saved every 15 s, so a closed app loses at most that.
 */
type OpenSession = { start: string; last: string };
const usage = () => readJson<UsageSession[]>(KEYS.usage, []);

function closeSession() {
  const cur = readJson<OpenSession | null>(KEYS.session, null);
  if (!cur) return;
  const seconds = Math.max(0, Math.round((Date.parse(cur.last) - Date.parse(cur.start)) / 1000));
  const oldest = new Date(Date.now() - 60 * 864e5).toISOString();
  writeJson(KEYS.usage, [...usage().filter((u) => u.start >= oldest), { start: cur.start, seconds }]);
  localStorage.removeItem(KEYS.session);
}
function openSession() {
  closeSession();
  const now = new Date().toISOString();
  writeJson(KEYS.session, { start: now, last: now });
}
function touchSession() {
  const cur = readJson<OpenSession | null>(KEYS.session, null);
  if (cur && foreground) writeJson(KEYS.session, { ...cur, last: new Date().toISOString() });
}

function syncState(): SyncState | null {
  const cache = loadCache();
  if (!cache) return null;
  const today = todayInRome();
  const f = feedback();
  const cur = readJson<OpenSession | null>(KEYS.session, null);
  const open = cur ? [{ start: cur.start, seconds: Math.round((Date.now() - Date.parse(cur.start)) / 1000) }] : [];
  return {
    sentAt: new Date().toISOString(),
    refreshedAt: Date.parse(cache.updatedAt) > 0 ? cache.updatedAt : null,
    blocks: Object.entries(snapshots())
      .filter(([d]) => d >= addDays(today, -28))
      .flatMap(([, blocks]) =>
        blocks.map((b) => ({
          date: b.date,
          start: b.start,
          end: b.end,
          subject: b.subject,
          kind: b.kind,
          status: f[blockKey(b)] ?? null,
          ...(b.rescheduled ? { rescheduled: true } : {}),
          ...(b.demandId ? { demandId: b.demandId } : {}),
        })),
      ),
    // Subjects and dates only: the details stay on ClasseViva
    homework: cache.agenda.filter((a) => a.kind === "compito" && a.date >= addDays(today, -28)).map((a) => ({ subject: a.subject, date: a.date })),
    tests: cache.agenda
      .filter((a) => (a.kind === "verifica" || a.kind === "interrogazione") && a.date >= addDays(today, -28))
      .map((a) => ({ subject: a.subject, date: a.date, kind: a.kind as "verifica" | "interrogazione" })),
    usage: [...usage(), ...open],
  };
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
/** Sends the state to the web app; quietly retried at the next change or opening. */
function syncSoon(delay = 1500) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncNow(), delay);
}
async function syncNow(keepalive = false) {
  const s = await loadSettings();
  const state = syncState();
  if (!s?.server || !s.pin || !state) return;
  try {
    await fetch(`${s.server.replace(/\/$/, "")}/api/sync`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-family-pin": s.pin },
      body: JSON.stringify(state),
      keepalive,
    });
  } catch {
    /* offline: next time */
  }
}

// The WebView reports going to the background with visibilitychange, Capacitor also with pause/resume
let foreground = true;
function toForeground() {
  if (foreground) return;
  foreground = true;
  openSession();
  syncSoon();
  void render();
}
function toBackground() {
  if (!foreground) return;
  foreground = false;
  touchSession();
  closeSession();
  void syncNow(true);
}
document.addEventListener("visibilitychange", () => (document.visibilityState === "visible" ? toForeground() : toBackground()));
document.addEventListener("resume", toForeground);
document.addEventListener("pause", toBackground);
setInterval(touchSession, 15000);

// ---------- refresh with progress ----------

type Step = { label: string; state: "todo" | "doing" | "done" | "error"; detail?: string };

function renderProgress(steps: Step[], finished: boolean) {
  const done = steps.filter((s) => s.state === "done" || s.state === "error").length;
  const pct = Math.round((done / steps.length) * 100);
  const failed = steps.some((s) => s.state === "error");
  const bar = document.getElementById("progress") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "progress" }));
  bar.className = `progress${finished ? " finished" : ""}${failed ? " failed" : ""}`;
  bar.innerHTML = `
    <div class="progress-head">
      <strong>${finished ? (failed ? "Aggiornamento parziale" : "Fatto ✓") : "Aggiornamento in corso…"}</strong>
      <span>${pct}%</span>
    </div>
    <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
    <ul>${steps
      .map((s) => `<li class="st-${s.state}">${{ todo: "○", doing: "◌", done: "✓", error: "✗" }[s.state]} ${esc(s.label)}${s.detail ? ` <span>· ${esc(s.detail)}</span>` : ""}</li>`)
      .join("")}</ul>${finished && failed ? `<p class="hint">Dove non è riuscito ho usato i dati salvati dall'ultimo aggiornamento.</p>` : ""}`;
  if (finished) setTimeout(() => bar.remove(), failed ? 8000 : 2500);
}

let refreshing = false;
async function refresh(s: Settings) {
  if (refreshing) return;
  refreshing = true;
  render();
  const today = todayInRome();
  const old = loadCache();
  const steps: Step[] = [
    { label: "Accesso a ClasseViva", state: "todo" },
    { label: "Voti", state: "todo" },
    { label: "Compiti, verifiche e interrogazioni", state: "todo" },
    { label: "Argomenti delle lezioni", state: "todo" },
    { label: "Calendario di famiglia", state: "todo" },
    { label: "Ricalcolo del piano", state: "todo" },
  ];
  const run = async <T,>(i: number, fn: () => Promise<T>, detail?: (x: T) => string): Promise<T | null> => {
    steps[i].state = "doing";
    renderProgress(steps, false);
    try {
      const x = await fn();
      steps[i].state = "done";
      if (detail) steps[i].detail = detail(x);
      return x;
    } catch (e) {
      steps[i].state = "error";
      steps[i].detail = (e as Error).message;
      return null;
    } finally {
      renderProgress(steps, false);
    }
  };

  const session = await run(0, () => login(s.user, s.pass));
  const grades = session ? await run(1, () => fetchGrades(session), (g) => `${g.length}`) : null;
  const agenda = session
    ? await run(2, () => fetchAgenda(session, addDays(today, -60), addDays(today, 45)), (a) => `${a.length}`)
    : null;
  const lessons = session ? await run(3, () => fetchLessons(session, addDays(today, -60), today), (l) => `${l.length}`) : null;
  const calendar = await run(
    4,
    async () => {
      if (!s.server || !s.pin) throw new Error("indirizzo o PIN mancante");
      const res = await fetch(`${s.server.replace(/\/$/, "")}/api/calendario`, { headers: { "x-family-pin": s.pin } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as CalendarFile;
    },
    (c) => `${c.events.length} impegni`,
  );
  if (!session) for (const i of [1, 2, 3]) if (steps[i].state === "todo") (steps[i].state = "error"), (steps[i].detail = "accesso non riuscito");

  const cache: Cache = {
    grades: grades ?? old?.grades ?? [],
    agenda: agenda ?? old?.agenda ?? [],
    lessons: lessons ?? old?.lessons ?? [],
    calendar: calendar ?? old?.calendar ?? null,
    updatedAt: grades && agenda ? new Date().toISOString() : (old?.updatedAt ?? new Date(0).toISOString()),
  };
  await run(5, async () => {
    writeJson(KEYS.cache, cache);
    weekPlan(cache, currentMonday());
  });
  renderProgress(steps, true);
  refreshing = false;
  render();
  syncSoon(0);
}

// ---------- views ----------

let view: View = "home";
let weekStart = currentMonday();
let selectedDay = todayInRome();

function confirmHtml(b: StudyBlock, f: BlockStatus | undefined) {
  return `<div class="confirm" role="group" aria-label="Com'è andata?">${(["completo", "parziale", "non fatto"] as BlockStatus[])
    .map(
      (st) =>
        `<button data-key="${esc(blockKey(b))}" data-status="${st}" class="st-${st.replace(" ", "-")}${f === st ? " on" : ""}" aria-pressed="${f === st}"><span aria-hidden="true">${statusIcon[st]}</span>${statusLabel[st]}</button>`,
    )
    .join("")}</div>`;
}

function blockHtml(b: StudyBlock, today: string, opts: { confirm?: boolean; now?: boolean } = {}) {
  const f = feedback()[blockKey(b)];
  const past = b.date < today;
  const canConfirm = (opts.confirm ?? true) && b.date <= today;
  const note = past && !f ? `<p class="pending-note">Senza risposta: lo riprogrammo come non svolto</p>` : "";
  return `<div class="block k-${b.kind}${f ? ` fb-${f.replace(" ", "-")}` : ""}${opts.now ? " now" : ""}">
    <div class="block-head"><span class="time">${b.start}–${b.end}</span><span class="tag">${kindLabel[b.kind]}</span>${b.rescheduled ? `<span class="tag again">Riprogrammato</span>` : ""}</div>
    <div class="subject">${esc(b.subject)}</div>
    <div class="reason">${esc(b.reason)}</div>
    ${b.kind === "compito" ? `<a class="cv-link" href="${CLASSEVIVA_URL}">Vedi i compiti su ClasseViva ↗</a>` : ""}
    ${canConfirm ? confirmHtml(b, f) : ""}${note}
  </div>`;
}

function dayHtml(day: WeekPlan["days"][number], today: string) {
  const allDay = day.commitments
    .filter((c) => c.allDay)
    .map((c) => `<div class="commitment"><span class="time">tutto il giorno</span>${esc(c.title)}</div>`)
    .join("");
  const items = [
    ...day.commitments
      .filter((c) => !c.allDay)
      .map((c) => ({ at: c.start, html: `<div class="commitment"><span class="time">${c.start}–${c.end}</span>${esc(c.title)}</div>` })),
    ...day.blocks.map((b) => ({ at: b.start, html: blockHtml(b, today) })),
  ]
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((x) => x.html)
    .join("");
  const empty = day.blocks.length === 0 ? `<p class="empty">${day.date < today ? "Nessuno studio era previsto" : "Nessuno studio previsto"}</p>` : "";
  return `<article class="day${day.date === today ? " today" : ""}"><h2>${dayLabel(day.date)}</h2>${allDay}${items}${empty}</article>`;
}

/** Homework grouped by due date: subjects only, the details are on ClasseViva. */
function homeworkHtml(agenda: AgendaItem[], from: string, to: string, today: string) {
  const byDate = new Map<string, string[]>();
  for (const a of agenda.filter((a) => a.kind === "compito" && a.date >= from && a.date <= to).sort((a, b) => a.date.localeCompare(b.date))) {
    const list = byDate.get(a.date) ?? [];
    if (!list.some((x) => x.toLowerCase() === a.subject.toLowerCase())) list.push(a.subject);
    byDate.set(a.date, list);
  }
  if (!byDate.size) return `<p class="empty card-empty">Nessun compito segnato su ClasseViva.</p>`;
  const when = (d: string) => (d === today ? "Oggi" : d === addDays(today, 1) ? "Domani" : "");
  return `<ul class="hw">${[...byDate.entries()]
    .map(
      ([d, subjects]) => `<li><div class="hw-date">${when(d) ? `<b>${when(d)}</b>` : ""}<span>${shortDate(d)}</span></div><div class="chips">${subjects.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div></li>`,
    )
    .join("")}</ul>
    <a class="cv-button" href="${CLASSEVIVA_URL}">Apri ClasseViva per il dettaglio dei compiti ↗</a>`;
}

function testsHtml(tests: AgendaItem[], emptyText: string) {
  return tests.length
    ? `<ul class="tests">${tests.map((t) => `<li><div class="test-head"><span class="tag-${t.kind}">${t.kind === "verifica" ? "Verifica" : "Interrogazione"}</span><span class="time">${shortDate(t.date)}</span></div><strong>${esc(t.subject)}</strong>${t.text ? `<span class="reason">${esc(t.text)}</span>` : ""}</li>`).join("")}</ul>`
    : `<p class="empty card-empty">${emptyText}</p>`;
}

function progressSummary(plan: WeekPlan, today: string) {
  const f = feedback();
  const due = plan.days.filter((d) => d.date <= today).flatMap((d) => d.blocks);
  if (!due.length) return "";
  const count = (st: BlockStatus) => due.filter((b) => f[blockKey(b)] === st).length;
  return `<div class="score">
    <span class="s-ok">✓ ${count("completo")}</span><span class="s-half">½ ${count("parziale")}</span><span class="s-ko">✗ ${count("non fatto")}</span><span class="s-open">? ${due.filter((b) => !f[blockKey(b)]).length}</span>
  </div>`;
}

function homeView(cache: Cache) {
  const today = todayInRome();
  const plan = weekPlan(cache, currentMonday());
  const todayPlan = plan.days.find((d) => d.date === today);
  const now = romeParts(new Date()).minutes;
  const h = now / 60;
  const hello = h < 13 ? "Buongiorno" : h < 18 ? "Buon pomeriggio" : "Buonasera";
  const tests = cache.agenda
    .filter((a) => (a.kind === "verifica" || a.kind === "interrogazione") && a.date >= today && a.date <= addDays(today, 7))
    .sort((a, b) => a.date.localeCompare(b.date));
  const blocks = todayPlan?.blocks ?? [];
  const next = blocks.find((b) => toMinutes(b.end) > now);
  const pending = toConfirm(today).filter((b) => b.date < today);
  return `
    <section class="hero">
      <p class="eyebrow">${dayLabel(today)}</p>
      <h1>${hello}, Gabriele</h1>
      <blockquote class="quote">${esc(phraseOfTheDay(today))}</blockquote>
    </section>
    <div class="stats">
      <div class="stat"><b>${blocks.length}</b><span>attività oggi</span></div>
      <div class="stat"><b>${hours(blocks.reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0))} h</b><span>di studio</span></div>
      <div class="stat${tests.length ? " warn" : ""}"><b>${tests.length}</b><span>prove in 7 giorni</span></div>
    </div>
    ${
      pending.length
        ? `<section class="pending"><h2>Com'è andata? <span class="count">${pending.length}</span></h2>
          <p class="hint">Se non rispondi, queste attività vengono riprogrammate come non svolte.</p>
          ${pending.map((b) => `<div class="pending-item"><p class="pending-when">${shortDate(b.date)} · ${b.start}</p>${blockHtml(b, today)}</div>`).join("")}</section>`
        : ""
    }
    <section>
      <h2>Oggi</h2>
      ${
        blocks.length
          ? blocks.map((b) => blockHtml(b, today, { now: b === next })).join("")
          : `<p class="empty card-empty">Oggi niente studio in programma. Goditi la giornata.</p>`
      }
    </section>
    <section>
      <h2>Compiti da consegnare</h2>
      ${homeworkHtml(cache.agenda, addDays(today, 1), addDays(today, 7), today)}
    </section>
    <section>
      <h2>Verifiche e interrogazioni</h2>
      ${testsHtml(tests, "Nessuna verifica o interrogazione nei prossimi 7 giorni.")}
    </section>`;
}

function subjectsHtml(plan: WeekPlan) {
  return `<div class="subject-cards">${plan.subjects
    .map((s) => {
      const pct = s.average === null ? 0 : Math.max(0, Math.min(100, (s.average / 10) * 100));
      const goal = s.target === null ? null : (s.target / 10) * 100;
      return `<div class="subject-card${s.gap > 0 ? " below" : ""}">
        <div class="sc-head"><strong>${esc(s.subject)}</strong><span class="avg">${fmtGrade(s.average)}</span></div>
        <div class="bar"><div class="bar-fill" style="width:${pct}%"></div>${goal !== null ? `<div class="bar-goal" style="left:${goal}%"></div>` : ""}</div>
        <div class="sc-foot"><span>Obiettivo ${fmtGrade(s.target)}</span><span>${s.nextTest ? `${s.nextTest.kind} ${shortDate(s.nextTest.date)}` : ""}</span></div>
      </div>`;
    })
    .join("")}</div>`;
}

function weekView(cache: Cache) {
  const today = todayInRome();
  const plan = weekPlan(cache, weekStart);
  const minutes = plan.days.flatMap((d) => d.blocks).reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0);
  if (!plan.days.some((d) => d.date === selectedDay)) selectedDay = plan.days.some((d) => d.date === today) ? today : weekStart;
  const day = plan.days.find((d) => d.date === selectedDay)!;
  const f = feedback();
  const strip = plan.days
    .map((d) => {
      const [wd, n] = dayLabel(d.date).split(" ");
      const open = d.date <= today && d.blocks.some((b) => !f[blockKey(b)]);
      return `<button data-day="${d.date}" class="${d.date === selectedDay ? "on" : ""}${d.date === today ? " is-today" : ""}${d.date < today ? " is-past" : ""}">
        <span class="wd">${esc(wd.slice(0, 3))}</span><span class="dn">${esc(n)}</span><span class="dots">${d.blocks.length ? `${d.blocks.length}` : "·"}${open ? `<i class="dot-open"></i>` : ""}</span></button>`;
    })
    .join("");
  return `
    <header class="top">
      <p class="eyebrow">Piano di studio</p>
      <h1>Settimana dal ${shortDate(weekStart)}</h1>
      <p class="sub">${hours(minutes)} ore di studio in ${plan.days.filter((d) => d.blocks.length).length} giorni</p>
      ${weekStart === currentMonday() ? progressSummary(plan, today) : ""}
      <nav class="weeknav">
        <button data-week="-7" aria-label="Settimana precedente">←</button>
        <button data-week="0">Questa settimana</button>
        <button data-week="7" aria-label="Settimana successiva">→</button>
      </nav>
    </header>
    <nav class="daystrip" aria-label="Giorni">${strip}</nav>
    ${plan.unmet.length ? `<section class="unmet"><h2>Non ci sta tutto</h2><ul>${plan.unmet.map((u) => `<li><strong>${esc(u.subject)}</strong>: mancano ${u.minutes} minuti</li>`).join("")}</ul></section>` : ""}
    <section class="days">${dayHtml(day, today)}</section>
    <section class="subjects"><h2>Materie</h2>${subjectsHtml(plan)}</section>`;
}

function nextWeekView(cache: Cache) {
  const today = todayInRome();
  const start = addDays(currentMonday(), 7);
  const end = addDays(start, 6);
  const plan = computePlan(cache, start, today);
  const tests = cache.agenda
    .filter((a) => a.date >= start && a.date <= end && (a.kind === "verifica" || a.kind === "interrogazione"))
    .sort((a, b) => a.date.localeCompare(b.date));
  const minutes = plan.days.flatMap((d) => d.blocks).reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0);
  const perSubject = new Map<string, number>();
  for (const b of plan.days.flatMap((d) => d.blocks)) {
    perSubject.set(b.subject, (perSubject.get(b.subject) ?? 0) + toMinutes(b.end) - toMinutes(b.start));
  }
  const max = Math.max(1, ...perSubject.values());
  return `
    <p class="eyebrow">Riepilogo</p>
    <h1>Settimana prossima</h1>
    <p class="sub">dal ${shortDate(start)} al ${shortDate(end)} · ${hours(minutes)} ore di studio previste</p>
    <section><h2>Verifiche e interrogazioni</h2>${testsHtml(tests, "Nessuna verifica o interrogazione segnata su ClasseViva.")}</section>
    <section><h2>Compiti da consegnare</h2>${homeworkHtml(cache.agenda, start, end, today)}</section>
    <section>
      <h2>Tempo per materia</h2>
      ${
        perSubject.size
          ? `<div class="bars">${[...perSubject.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([s, m]) => `<div class="bar-row"><span>${esc(s)}</span><div class="bar"><div class="bar-fill" style="width:${(m / max) * 100}%"></div></div><b>${hours(m)} h</b></div>`)
              .join("")}</div>`
          : `<p class="empty card-empty">Nessuna attività prevista per ora.</p>`
      }
    </section>
    <section>
      <h2>Giorno per giorno</h2>
      ${plan.days
        .map(
          (d) => `<div class="mini-day"><strong>${dayLabel(d.date)}</strong>${
            d.blocks.length
              ? `<ul>${d.blocks.map((b) => `<li><span class="time">${b.start}</span> <span class="mini-subject">${esc(b.subject)}</span> <span class="tag-small k-${b.kind}">${kindLabel[b.kind]}</span></li>`).join("")}</ul>`
              : `<p class="empty">Libero</p>`
          }</div>`,
        )
        .join("")}
      <p class="hint">Il piano della settimana prossima si aggiorna con i nuovi voti, i compiti e le attività non svolte.</p>
    </section>`;
}

function topicCheckHtml(cache: Cache | null) {
  if (!cache?.lessons.length) return "";
  const names = [...goals.map((g) => g.subject), ...cache.grades.map((g) => g.subject)];
  const { report } = coherentLessons(cache.lessons, names);
  return `<section class="settings check">
    <h2>Controllo argomenti delle lezioni</h2>
    <p class="hint">Gli argomenti non sono mostrati nell'app: servono a decidere quando ripassare. Qui il controllo che ogni argomento sia della materia giusta.</p>
    <ul class="check-list">
      <li><b>${report.ok}</b> coerenti con la materia</li>
      <li><b>${report.generic}</b> non sono argomenti nuovi (verifiche, correzioni, assemblee…): ignorati</li>
      <li><b>${report.moved.length}</b> scritti sotto un'altra materia: contati per quella giusta</li>
    </ul>
    ${report.moved.length ? `<details><summary>Dettaglio</summary><ul>${report.moved.map((m) => `<li>${shortDate(m.date)}: da ${esc(m.from)} a ${esc(m.to)}</li>`).join("")}</ul></details>` : ""}
  </section>`;
}

function settingsView(current: Settings | null, message = "") {
  return `
    <p class="eyebrow">Assistente studio</p>
    <h1>Impostazioni</h1>
    ${message ? `<p class="notice error">${esc(message)}</p>` : ""}
    <form class="settings" id="settings-form">
      <label>Utente ClasseViva di Gabriele
        <input name="user" autocomplete="username" required value="${esc(current?.user ?? "")}" />
      </label>
      <label>Password ClasseViva
        <input name="pass" type="password" autocomplete="current-password" required value="${esc(current?.pass ?? "")}" />
      </label>
      <label>Indirizzo dell'app web (per il calendario)
        <input name="server" type="url" value="${esc(current?.server ?? DEFAULT_SERVER)}" />
      </label>
      <label>PIN di famiglia
        <input name="pin" type="password" inputmode="numeric" value="${esc(current?.pin ?? "")}" />
      </label>
      <p class="hint">Le credenziali restano solo su questo telefono, nella memoria protetta.</p>
      <button type="submit">Salva e aggiorna</button>
    </form>
    ${topicCheckHtml(loadCache())}`;
}

const svg = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const icons = {
  home: svg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  week: svg('<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M3 9h18M8 2v4M16 2v4"/>'),
  next: svg('<path d="M9 11l3 3 8-8"/><path d="M20 12v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h9"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  refresh: svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  book: svg('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5V21h16"/>'),
};

const tabs: [View, string][] = [
  ["home", "Oggi"],
  ["week", "Settimana"],
  ["next", "Prossima"],
  ["settings", "Impostazioni"],
];

async function render(message = "") {
  const cache = loadCache();
  const settings = await loadSettings();
  if (!settings || !cache) view = view === "settings" || !settings ? "settings" : view;
  let body: string;
  if (view === "settings" || !cache) body = settingsView(settings, message);
  else if (view === "week") body = weekView(cache);
  else if (view === "next") body = nextWeekView(cache);
  else body = homeView(cache);

  const status = cache ? `<p class="updated">Aggiornato ${fmtTime(cache.updatedAt)}${cache.calendar?.updatedAt ? ` · Calendario ${fmtTime(cache.calendar.updatedAt)}` : ""}</p>` : `<p class="updated">Da configurare</p>`;
  app.innerHTML = `
    <div class="toolbar">
      <div class="brand"><span class="logo">${icons.book}</span><div class="brand-text"><strong>Assistente studio</strong>${status}</div></div>
      <button id="refresh" class="primary${refreshing ? " spinning" : ""}" ${settings && !refreshing ? "" : "disabled"}>${icons.refresh}Aggiorna</button>
    </div>
    ${body}
    <nav class="tabbar">${tabs.map(([v, l]) => `<button data-view="${v}" class="${v === view ? "on" : ""}">${icons[v]}<span>${l}</span></button>`).join("")}</nav>`;
  bind(settings);
}

function bind(settings: Settings | null) {
  document.getElementById("refresh")?.addEventListener("click", () => settings && refresh(settings));
  app.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((b) =>
    b.addEventListener("click", () => {
      view = b.dataset.view as View;
      if (view === "week") (weekStart = currentMonday()), (selectedDay = todayInRome());
      render();
      window.scrollTo(0, 0);
    }),
  );
  app.querySelectorAll<HTMLButtonElement>("[data-week]").forEach((b) =>
    b.addEventListener("click", () => {
      const n = Number(b.dataset.week);
      weekStart = n === 0 ? currentMonday() : addDays(weekStart, n);
      selectedDay = n === 0 ? todayInRome() : weekStart;
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>("[data-day]").forEach((b) =>
    b.addEventListener("click", () => {
      selectedDay = b.dataset.day!;
      render();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>("[data-status]").forEach((b) =>
    b.addEventListener("click", () => {
      const key = b.dataset.key!;
      const st = b.dataset.status as BlockStatus;
      setFeedback(key, feedback()[key] === st ? null : st);
      render();
      syncSoon();
    }),
  );
  document.getElementById("settings-form")?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target as HTMLFormElement);
    const s: Settings = {
      user: String(f.get("user") ?? "").trim(),
      pass: String(f.get("pass") ?? ""),
      server: String(f.get("server") ?? "").trim(),
      pin: String(f.get("pin") ?? "").trim(),
    };
    await saveSettings(s);
    view = "home";
    await refresh(s);
  });
}

async function start() {
  openSession();
  const s = await loadSettings();
  await render();
  const cache = loadCache();
  if (s && (!cache || Date.now() - Date.parse(cache.updatedAt) > 3 * 36e5)) await refresh(s);
  else syncSoon();
}

start();
