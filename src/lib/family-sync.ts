import { addDays, romeParts } from "./dates";
import type { BlockKind, BlockStatus } from "./types";

/**
 * What the phone sends to the web app for the parents' page: planned activities with
 * Gabriele's answers, homework and tests by date (no ClasseViva text, no lesson topics)
 * and how the app is used.
 */
export type SyncBlock = {
  date: string;
  start: string;
  end: string;
  subject: string;
  kind: BlockKind;
  status: BlockStatus | null;
  rescheduled?: boolean;
  demandId?: string;
};

export type UsageSession = { start: string; seconds: number };

export type SyncState = {
  /** When the phone sent it */
  sentAt: string;
  /** Last successful ClasseViva refresh on the phone */
  refreshedAt: string | null;
  blocks: SyncBlock[];
  homework: { subject: string; date: string }[];
  tests: { subject: string; date: string; kind: "verifica" | "interrogazione" }[];
  usage: UsageSession[];
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const KINDS = new Set(["verifica", "interrogazione", "compito", "recupero", "ripasso"]);
const STATUSES = new Set(["completo", "parziale", "non fatto"]);
const str = (x: unknown, max = 120) => (typeof x === "string" ? x.slice(0, max) : "");

/** Validates and trims what arrives from the phone; throws on anything malformed. */
export function parseSyncState(input: unknown): SyncState {
  const o = input as Record<string, unknown>;
  if (!o || typeof o !== "object") throw new Error("dati mancanti");
  const arr = (x: unknown, max: number) => (Array.isArray(x) ? x.slice(-max) : []);
  const blocks = arr(o.blocks, 600).flatMap((b): SyncBlock[] => {
    const x = b as Record<string, unknown>;
    if (!DATE.test(str(x.date)) || !TIME.test(str(x.start)) || !TIME.test(str(x.end)) || !KINDS.has(str(x.kind))) return [];
    return [
      {
        date: str(x.date),
        start: str(x.start),
        end: str(x.end),
        subject: str(x.subject),
        kind: str(x.kind) as BlockKind,
        status: STATUSES.has(str(x.status)) ? (str(x.status) as BlockStatus) : null,
        ...(x.rescheduled ? { rescheduled: true } : {}),
        ...(x.demandId ? { demandId: str(x.demandId) } : {}),
      },
    ];
  });
  const dated = (x: unknown) => DATE.test(str((x as Record<string, unknown>).date));
  return {
    sentAt: new Date(Date.parse(str(o.sentAt)) || Date.now()).toISOString(),
    refreshedAt: Date.parse(str(o.refreshedAt)) ? new Date(Date.parse(str(o.refreshedAt))).toISOString() : null,
    blocks,
    homework: arr(o.homework, 200)
      .filter(dated)
      .map((h) => ({ subject: str((h as Record<string, unknown>).subject), date: str((h as Record<string, unknown>).date) })),
    tests: arr(o.tests, 200)
      .filter(dated)
      .map((t) => {
        const x = t as Record<string, unknown>;
        return { subject: str(x.subject), date: str(x.date), kind: x.kind === "interrogazione" ? "interrogazione" : "verifica" } as const;
      }),
    usage: arr(o.usage, 3000).flatMap((u) => {
      const x = u as Record<string, unknown>;
      const t = Date.parse(str(x.start));
      const s = Number(x.seconds);
      return t && Number.isFinite(s) && s >= 0 ? [{ start: new Date(t).toISOString(), seconds: Math.min(Math.round(s), 6 * 3600) }] : [];
    }),
  };
}

export type UsageDay = { date: string; opens: number; minutes: number };

/** Openings and minutes of use per day (Rome time), from `from` to `to` included. */
export function usageByDay(usage: UsageSession[], from: string, to: string): UsageDay[] {
  const days: UsageDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, opens: 0, minutes: 0 });
  const byDate = new Map(days.map((d) => [d.date, d]));
  const seconds = new Map<string, number>();
  for (const u of usage) {
    const date = romeParts(new Date(u.start)).date;
    const day = byDate.get(date);
    if (!day) continue;
    day.opens++;
    seconds.set(date, (seconds.get(date) ?? 0) + u.seconds);
  }
  for (const d of days) d.minutes = Math.round((seconds.get(d.date) ?? 0) / 60);
  return days;
}

export type StatusCount = { completo: number; parziale: number; nonFatto: number; senzaRisposta: number; daFare: number };

/** Counts answers for the blocks between `from` and `to`; blocks after `now` are still to do. */
export function statusCount(blocks: SyncBlock[], from: string, to: string, today: string): StatusCount {
  const c: StatusCount = { completo: 0, parziale: 0, nonFatto: 0, senzaRisposta: 0, daFare: 0 };
  for (const b of blocks) {
    if (b.date < from || b.date > to) continue;
    if (b.status === "completo") c.completo++;
    else if (b.status === "parziale") c.parziale++;
    else if (b.status === "non fatto") c.nonFatto++;
    else if (b.date < today) c.senzaRisposta++;
    else c.daFare++;
  }
  return c;
}

export type HomeworkState = "fatto" | "in parte" | "non fatto" | "senza risposta" | "programmato" | "riprogrammato" | "non programmato";

/**
 * State of each homework due date and subject, from the homework blocks planned for it:
 * the last answered block wins; otherwise planned / not answered.
 */
export function homeworkStatus(state: SyncState, today: string) {
  const key = (subject: string) => subject.trim().toLowerCase();
  const seen = new Set<string>();
  return state.homework
    .filter((h) => {
      const k = `${h.date}|${key(h.subject)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.subject.localeCompare(b.subject))
    .map((h) => {
      const blocks = state.blocks
        .filter((b) => b.kind === "compito" && (b.demandId ? b.demandId.startsWith(`cp:${h.date}|`) && key(b.subject) === key(h.subject) : key(b.subject) === key(h.subject) && b.date < h.date && b.date >= addDays(h.date, -3)))
        .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      const answered = blocks.filter((b) => b.status);
      const last = answered.at(-1)?.status;
      const ahead = blocks.some((b) => b.date >= today && !b.status);
      let st: HomeworkState;
      if (last === "completo") st = "fatto";
      else if (last && ahead) st = "riprogrammato";
      else if (last === "parziale") st = "in parte";
      else if (last === "non fatto") st = "non fatto";
      else if (blocks.some((b) => b.date < today)) st = blocks.some((b) => b.date >= today) ? "programmato" : "senza risposta";
      else st = blocks.length ? "programmato" : "non programmato";
      return { ...h, state: st, planned: blocks.map((b) => b.date) };
    });
}
