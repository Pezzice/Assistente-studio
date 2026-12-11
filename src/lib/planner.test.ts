import { describe, expect, it } from "vitest";
import { adaptiveLoad, defaultSettings, normalizeSubject, planWeek, subjectStatuses, weightedAverage } from "./planner";
import { sampleData } from "./sample-data";
import { addDays, romeToIso, toMinutes } from "./dates";
import type { PastBlock, StudentData } from "./types";

const MON = "2026-11-30";

describe("weightedAverage", () => {
  it("weights grades and ignores empty input", () => {
    expect(weightedAverage([])).toBeNull();
    expect(
      weightedAverage([
        { subject: "M", value: 6, date: MON, weight: 1 },
        { subject: "M", value: 9, date: MON, weight: 2 },
      ]),
    ).toBe(8);
  });
});

describe("subjectStatuses", () => {
  it("computes gap to target and next test, case-insensitively", () => {
    const data: StudentData = {
      grades: [{ subject: "MATEMATICA", value: 6, date: MON, weight: 1 }],
      goals: [{ subject: "Matematica", target: 7 }],
      agenda: [{ id: "1", subject: "matematica", date: "2026-12-03", kind: "verifica", text: "" }],
      lessons: [],
      commitments: [],
    };
    const [m] = subjectStatuses(data, MON);
    expect(m.average).toBe(6);
    expect(m.gap).toBe(1);
    expect(m.nextTest?.date).toBe("2026-12-03");
  });
});

describe("planWeek with sample data", () => {
  const data = sampleData(MON);
  const plan = planWeek(data, MON, MON);
  const blocks = plan.days.flatMap((d) => d.blocks);

  it("prepares the maths test on days before it, spread out", () => {
    const maths = blocks.filter((b) => b.kind === "verifica" && b.subject === "Matematica");
    expect(maths.length).toBe(5); // 3h + 45 min because maths is below target
    expect(maths.every((b) => b.date < "2026-12-03")).toBe(true);
    const perDay = new Map<string, number>();
    for (const b of maths) perDay.set(b.date, (perDay.get(b.date) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(defaultSettings.maxBlocksPerSubjectPerDay);
    expect(maths[0].reason).toContain("ripassa ");
  });

  it("schedules homework before the due date, without the ClasseViva text", () => {
    const hw = blocks.filter((b) => b.kind === "compito");
    expect(hw.map((b) => b.subject).sort()).toEqual(["Fisica", "Lingua e letteratura italiana"]);
    for (const b of hw) expect(b.date < (b.subject === "Fisica" ? "2026-12-02" : "2026-12-04")).toBe(true);
    for (const b of hw) {
      expect(b.reason).toContain("ClasseViva");
      expect(b.reason).not.toMatch(/pag\. 112|Promessi/);
    }
  });

  it("never carries the lesson topics in the plan", () => {
    const text = JSON.stringify(plan.days);
    for (const l of data.lessons) expect(text).not.toContain(l.topic);
  });

  it("starts preparing next week's oral test", () => {
    expect(blocks.some((b) => b.kind === "interrogazione" && b.subject === "Lingua e cultura latina")).toBe(true);
  });

  it("never overlaps commitments (with travel buffer) and respects windows and daily cap", () => {
    for (const day of plan.days) {
      const used = day.blocks.reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0);
      expect(used).toBeLessThanOrEqual(defaultSettings.maxMinutesPerDay[new Date(`${day.date}T00:00:00Z`).getUTCDay()]);
      const windows = defaultSettings.windows[new Date(`${day.date}T00:00:00Z`).getUTCDay()];
      for (const b of day.blocks) {
        expect(windows.some((w) => b.start >= w.start && b.end <= w.end), `${b.date} ${b.start}`).toBe(true);
      }
      for (const b of day.blocks) {
        for (const c of day.commitments.filter((c) => !c.allDay)) {
          const overlap =
            toMinutes(b.start) < toMinutes(c.end) + defaultSettings.bufferMinutes &&
            toMinutes(b.end) > toMinutes(c.start) - defaultSettings.bufferMinutes;
          expect(overlap, `${b.date} ${b.start} ${b.subject} vs ${c.title}`).toBe(false);
        }
      }
    }
  });

  it("blocks within a day do not overlap", () => {
    for (const day of plan.days) {
      const sorted = [...day.blocks].sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 1; i < sorted.length; i++) expect(sorted[i].start >= sorted[i - 1].end).toBe(true);
    }
  });

  it("adds recovery blocks for subjects below target", () => {
    expect(blocks.some((b) => b.kind === "recupero" && b.subject === "Lingua e cultura latina")).toBe(true);
  });
});

describe("planWeek edge cases", () => {
  it("does not plan days already past", () => {
    const plan = planWeek(sampleData(MON), MON, "2026-12-02");
    expect(plan.days.slice(0, 2).every((d) => d.blocks.length === 0)).toBe(true);
  });

  it("reports what does not fit", () => {
    const data = sampleData(MON);
    // a commitment covering the whole study window every day
    data.commitments = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(MON, i);
      return { title: "Impegno", start: romeToIso(date, "09:00"), end: romeToIso(date, "21:00"), allDay: false };
    });
    const plan = planWeek(data, MON, MON);
    expect(plan.days.flatMap((d) => d.blocks)).toHaveLength(0);
    expect(plan.unmet.some((u) => u.subject === "Matematica" && u.kind === "verifica")).toBe(true);
  });
});

describe("timetable", () => {
  it("starts studying after school, travel and lunch", () => {
    expect(defaultSettings.windows[1]).toEqual([{ start: "15:25", end: "19:30" }]); // Monday ends 13:55
    expect(defaultSettings.windows[2]).toEqual([{ start: "14:35", end: "19:30" }]); // Tuesday ends 13:05
    expect(defaultSettings.windows[6]).toEqual([{ start: "15:00", end: "17:00" }]); // Saturday morning: housework
  });

  it("matches ClasseViva names to short timetable names", () => {
    expect(normalizeSubject("LINGUA E CULTURA LATINA")).toBe(normalizeSubject("Latino"));
    expect(normalizeSubject("Disegno e storia dell'arte")).toBe("arte");
    expect(normalizeSubject("Scienze motorie e sportive")).toBe("motoria");
    expect(normalizeSubject("Storia e geografia")).toBe("storia");
  });

  it("puts recovery blocks on the day before a lesson of that subject when possible", () => {
    const data = sampleData(MON);
    data.agenda = [];
    data.commitments = [];
    const plan = planWeek(data, MON, MON);
    const latin = plan.days.flatMap((d) => d.blocks).filter((b) => b.subject === "Lingua e cultura latina");
    expect(latin.length).toBeGreaterThan(0);
    // Latin is on Tuesday and Thursday: study on Monday and Wednesday
    for (const b of latin) expect(["2026-11-30", "2026-12-02"]).toContain(b.date);
    expect(latin[0].reason).toContain("domani c'è lezione");
  });
});

describe("adaptive load", () => {
  const base = { subject: "Fisica", nextTest: null, newTopics: 0 };
  it("adds recovery after a fail and when grades fall, removes it when they rise", () => {
    const s = defaultSettings;
    expect(adaptiveLoad({ ...base, average: 6.8, target: 7, gap: 0.2, lastGrade: 7, trend: 0 }, s).recovery).toBe(1);
    expect(adaptiveLoad({ ...base, average: 7.2, target: 7, gap: 0, lastGrade: 5.5, trend: -1.5 }, s).recovery).toBe(2);
    expect(adaptiveLoad({ ...base, average: 6.8, target: 7, gap: 0.2, lastGrade: 7.5, trend: 1 }, s).recovery).toBe(0);
    expect(adaptiveLoad({ ...base, average: 8, target: 7, gap: 0, lastGrade: 8, trend: 0 }, s)).toMatchObject({
      recovery: 0,
      testMinutes: -45,
    });
  });

  it("keeps Sunday for deadlines only and adds review blocks for new topics", () => {
    const data = sampleData(MON);
    data.agenda = [];
    data.goals = [];
    data.lessons = ["2026-11-30", "2026-12-01", "2026-12-02"].map((date, i) => ({ subject: "Fisica", date, topic: `Argomento ${i}` }));
    const plan = planWeek(data, MON, "2026-12-03");
    const blocks = plan.days.flatMap((d) => d.blocks);
    expect(blocks.filter((b) => b.kind === "ripasso").map((b) => b.subject)).toEqual(["Fisica"]);
    expect(plan.days[6].blocks).toHaveLength(0);
  });
});

describe("homework", () => {
  it("is always scheduled first, even when the week is full of tests", () => {
    const data = sampleData(MON);
    data.commitments = [];
    for (let i = 0; i < 6; i++) {
      data.agenda.push({ id: `t${i}`, subject: ["Fisica", "Storia e geografia", "Scienze naturali"][i % 3], date: "2026-12-03", kind: "verifica", text: "" });
    }
    const plan = planWeek(data, MON, MON);
    const hw = plan.days.flatMap((d) => d.blocks).filter((b) => b.kind === "compito");
    expect(hw).toHaveLength(2);
    expect(plan.unmet.some((u) => u.kind === "compito")).toBe(false);
  });
});

describe("answers on past blocks", () => {
  const TUE = "2026-12-01";
  const base = () => {
    const data = sampleData(MON);
    data.commitments = [];
    return data;
  };
  const mondayBlocks = () => planWeek(base(), MON, MON).days[0].blocks;
  const withStatus = (status: PastBlock["status"]) => mondayBlocks().map((b) => ({ ...b, status }));
  const minutesOf = (blocks: { start: string; end: string }[]) => blocks.reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0);
  const fromTuesday = (history: PastBlock[]) => {
    const data = base();
    data.history = history;
    return planWeek(data, MON, TUE);
  };

  it("does not plan again work marked complete", () => {
    const done = withStatus("completo");
    const hwDone = done.filter((b) => b.kind === "compito").map((b) => b.demandId);
    const plan = fromTuesday(done);
    const later = plan.days.slice(1).flatMap((d) => d.blocks);
    for (const id of hwDone) expect(later.some((b) => b.demandId === id)).toBe(false);
    expect(later.some((b) => b.rescheduled)).toBe(false);
    // Monday still shows what was planned
    expect(plan.days[0].blocks).toHaveLength(done.length);
  });

  it("plans again work not done, partly done or never answered", () => {
    const planned = mondayBlocks();
    expect(planned.length).toBeGreaterThan(0);
    for (const status of ["non fatto", null] as const) {
      const later = fromTuesday(withStatus(status)).days.slice(1).flatMap((d) => d.blocks);
      const again = later.filter((b) => b.rescheduled);
      expect(again.length, String(status)).toBeGreaterThan(0);
      expect(again[0].reason).toContain("riprogrammato");
    }
    const all = minutesOf(fromTuesday(withStatus(null)).days.slice(1).flatMap((d) => d.blocks));
    const half = minutesOf(fromTuesday(withStatus("parziale")).days.slice(1).flatMap((d) => d.blocks));
    const none = minutesOf(fromTuesday(withStatus("completo")).days.slice(1).flatMap((d) => d.blocks));
    expect(all).toBeGreaterThanOrEqual(half);
    expect(half).toBeGreaterThanOrEqual(none);
    expect(all).toBeGreaterThan(none);
  });

  it("keeps today's confirmed blocks where they are", () => {
    const today = planWeek(base(), MON, MON).days[0].blocks.map((b) => ({ ...b, status: "completo" as const }));
    const data = base();
    data.history = today.slice(0, 1);
    const plan = planWeek(data, MON, MON);
    expect(plan.days[0].blocks[0]).toMatchObject({ start: today[0].start, subject: today[0].subject });
  });

  it("brings last week's recovery not done into this week", () => {
    const data = base();
    data.agenda = [];
    data.goals = [];
    data.history = [
      { date: addDays(MON, -2), start: "15:00", end: "15:45", subject: "Storia e geografia", kind: "recupero", reason: "", demandId: `rec:${addDays(MON, -7)}|storia`, status: "non fatto" },
    ];
    const blocks = planWeek(data, MON, MON).days.flatMap((d) => d.blocks);
    expect(blocks.filter((b) => b.reason.startsWith("Da recuperare")).map((b) => b.subject)).toEqual(["Storia e geografia"]);
  });
});
