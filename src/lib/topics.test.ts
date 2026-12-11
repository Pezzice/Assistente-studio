import { describe, expect, it } from "vitest";
import { checkTopic, coherentLessons } from "./topics";

describe("topic check", () => {
  it("accepts topics consistent with their subject", () => {
    expect(checkTopic("Matematica", "Sistemi lineari: metodo di Cramer")).toEqual({ status: "ok", subject: "matematica" });
    expect(checkTopic("LINGUA E CULTURA LATINA", "Ablativo assoluto")).toEqual({ status: "ok", subject: "latino" });
    expect(checkTopic("Fisica", "Moto rettilineo uniforme")).toEqual({ status: "ok", subject: "fisica" });
    // nothing distinctive: benefit of the doubt
    expect(checkTopic("Storia e geografia", "Approfondimento in classe sul capitolo 5")).toMatchObject({ status: "ok" });
  });

  it("ignores lessons that are not a new topic", () => {
    for (const t of ["Verifica scritta", "Correzione della verifica", "Interrogazioni", "-", "Assemblea di classe", "Esercizi"]) {
      expect(checkTopic("Matematica", t).status, t).toBe("generico");
    }
  });

  it("moves a topic written in the wrong subject", () => {
    expect(checkTopic("Fisica", "Scomposizione dei polinomi")).toEqual({ status: "altra materia", subject: "matematica" });
    expect(checkTopic("Scienze naturali", "Present perfect vs past simple")).toEqual({ status: "altra materia", subject: "inglese" });
  });

  it("does not move drawing lessons on geometric figures", () => {
    expect(checkTopic("Disegno e storia dell'arte", "Costruzione di poligoni regolari")).toMatchObject({ status: "ok", subject: "arte" });
  });

  it("reports subjects and dates only, and counts a repeated topic once", () => {
    const { lessons, report } = coherentLessons(
      [
        { subject: "Fisica", date: "2026-12-01", topic: "Scomposizione dei polinomi" },
        { subject: "Matematica", date: "2026-12-02", topic: "Equazioni fratte" },
        { subject: "Matematica", date: "2026-12-02", topic: "Equazioni fratte" },
        { subject: "Matematica", date: "2026-12-03", topic: "Verifica" },
      ],
      ["Matematica", "Fisica"],
    );
    expect(lessons.map((l) => l.subject)).toEqual(["Matematica", "Matematica"]);
    expect(report).toEqual({ ok: 1, generic: 1, moved: [{ date: "2026-12-01", from: "Fisica", to: "Matematica" }] });
  });
});
