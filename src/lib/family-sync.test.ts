import { describe, expect, it } from "vitest";
import { homeworkStatus, parseSyncState, statusCount, usageByDay } from "./family-sync";

const base = {
  sentAt: "2026-12-11T15:00:00Z",
  refreshedAt: "2026-12-11T14:00:00Z",
  blocks: [
    { date: "2026-12-09", start: "15:00", end: "15:45", subject: "Fisica", kind: "compito", status: "completo", demandId: "cp:2026-12-10|fisica" },
    { date: "2026-12-10", start: "15:00", end: "15:45", subject: "Matematica", kind: "compito", status: "non fatto", demandId: "cp:2026-12-14|matematica" },
    { date: "2026-12-12", start: "15:00", end: "15:45", subject: "Matematica", kind: "compito", status: null, demandId: "cp:2026-12-14|matematica", rescheduled: true },
    { date: "2026-12-10", start: "16:00", end: "16:45", subject: "Latino", kind: "recupero", status: null },
    { date: "2026-12-11", start: "16:00", end: "16:45", subject: "Latino", kind: "recupero", status: "parziale" },
    { date: "2026-12-11", start: "17:00", end: "17:45", subject: "Storia", kind: "ripasso", status: null },
    { date: "bad", start: "17:00", end: "17:45", subject: "X", kind: "ripasso" },
  ],
  homework: [
    { subject: "Fisica", date: "2026-12-10", text: "should be dropped" },
    { subject: "Matematica", date: "2026-12-14" },
    { subject: "Scienze naturali", date: "2026-12-16" },
  ],
  tests: [{ subject: "Fisica", date: "2026-12-15", kind: "verifica" }],
  usage: [
    { start: "2026-12-10T14:00:00Z", seconds: 300 },
    { start: "2026-12-11T07:00:00Z", seconds: 120 },
    { start: "2026-12-11T15:00:00Z", seconds: 600 },
    { start: "2026-12-11T23:30:00Z", seconds: 60 }, // 00:30 in Rome: next day
  ],
};

describe("parent page data", () => {
  const state = parseSyncState(base);

  it("keeps only valid blocks and never the homework text", () => {
    expect(state.blocks).toHaveLength(6);
    expect(JSON.stringify(state)).not.toContain("should be dropped");
  });

  it("counts openings and minutes per day in Rome time", () => {
    const days = usageByDay(state.usage, "2026-12-10", "2026-12-12");
    expect(days).toEqual([
      { date: "2026-12-10", opens: 1, minutes: 5 },
      { date: "2026-12-11", opens: 2, minutes: 12 },
      { date: "2026-12-12", opens: 1, minutes: 1 },
    ]);
  });

  it("counts answers, missing answers and work still to do", () => {
    expect(statusCount(state.blocks, "2026-12-07", "2026-12-13", "2026-12-11")).toEqual({
      completo: 1,
      parziale: 1,
      nonFatto: 1,
      senzaRisposta: 1,
      daFare: 2,
    });
  });

  it("tells the state of each homework", () => {
    const hw = homeworkStatus(state, "2026-12-11");
    expect(hw.map((h) => [h.subject, h.state])).toEqual([
      ["Fisica", "fatto"],
      ["Matematica", "riprogrammato"],
      ["Scienze naturali", "non programmato"],
    ]);
  });

  it("rejects what is not an object", () => {
    expect(() => parseSyncState(null)).toThrow();
  });
});
