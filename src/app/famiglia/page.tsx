import Link from "next/link";
import { addDays, dayLabel, mondayOf, todayInRome, toMinutes } from "@/lib/dates";
import { homeworkStatus, statusCount, usageByDay, type HomeworkState, type SyncBlock, type SyncState } from "@/lib/family-sync";
import { getJson, storeConfigured, SYNC_KEY } from "@/lib/store";
import type { BlockKind } from "@/lib/types";

export const dynamic = "force-dynamic";

const kindLabel: Record<BlockKind, string> = {
  verifica: "Verifica",
  interrogazione: "Interrogazione",
  compito: "Compiti",
  recupero: "Recupero",
  ripasso: "Ripasso",
};
const shortDate = (d: string) => dayLabel(d).split(" ").slice(0, 3).join(" ");
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });
const fmtMinutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`);

function statusOf(b: SyncBlock, today: string): { label: string; cls: string } {
  if (b.status === "completo") return { label: "Fatto", cls: "ok" };
  if (b.status === "parziale") return { label: "In parte", cls: "half" };
  if (b.status === "non fatto") return { label: "Non fatto", cls: "ko" };
  if (b.date < today) return { label: "Senza risposta", cls: "none" };
  return { label: "Da fare", cls: "todo" };
}

const hwLabel: Record<HomeworkState, { label: string; cls: string }> = {
  fatto: { label: "Fatto", cls: "ok" },
  "in parte": { label: "In parte", cls: "half" },
  "non fatto": { label: "Non fatto", cls: "ko" },
  "senza risposta": { label: "Senza risposta", cls: "none" },
  programmato: { label: "Programmato", cls: "todo" },
  riprogrammato: { label: "Riprogrammato", cls: "half" },
  "non programmato": { label: "Non ancora in piano", cls: "none" },
};

export default async function Famiglia() {
  const today = todayInRome();
  let state: (SyncState & { receivedAt?: string }) | null = null;
  let error = "";
  if (!storeConfigured()) error = "L'archivio su Vercel non è ancora collegato: finché non c'è, l'app non può inviare i dati.";
  else {
    try {
      state = await getJson<SyncState & { receivedAt?: string }>(SYNC_KEY);
    } catch (e) {
      error = (e as Error).message;
    }
  }

  const weekStart = mondayOf(today);
  const usage = state ? usageByDay(state.usage, addDays(today, -13), today) : [];
  const last7 = usage.slice(-7);
  const todayUse = usage.at(-1);
  const maxMin = Math.max(1, ...usage.map((u) => u.minutes));
  const week = state ? statusCount(state.blocks, weekStart, addDays(weekStart, 6), today) : null;
  const homework = state ? homeworkStatus(state, today).filter((h) => h.date >= addDays(today, -7)) : [];
  const days = state
    ? [...new Set(state.blocks.filter((b) => b.date >= addDays(today, -7) && b.date <= addDays(today, 7)).map((b) => b.date))].sort().reverse()
    : [];
  const tests = state ? state.tests.filter((t) => t.date >= today).sort((a, b) => a.date.localeCompare(b.date)) : [];

  return (
    <main className="family">
      <header className="top">
        <div>
          <p className="eyebrow">Per i genitori</p>
          <h1>Come sta andando Gabriele</h1>
          {state && (
            <p className="sub">
              Dati dal telefono di Gabriele, ricevuti il {fmtTime(state.receivedAt ?? state.sentAt)}
              {state.refreshedAt ? ` · ClasseViva aggiornato il ${fmtTime(state.refreshedAt)}` : ""}
            </p>
          )}
        </div>
        <nav className="weeknav">
          <Link href="/">Piano di studio</Link>
        </nav>
      </header>

      {error && <p className="notice error">{error}</p>}
      {!error && !state && (
        <p className="notice">Nessun dato ancora: arriva appena Gabriele apre l&apos;app aggiornata sul telefono.</p>
      )}

      {state && week && (
        <>
          <section className="cards">
            <div className="card">
              <h2>Questa settimana</h2>
              <div className="counts">
                <span className="pill ok">Fatto {week.completo}</span>
                <span className="pill half">In parte {week.parziale}</span>
                <span className="pill ko">Non fatto {week.nonFatto}</span>
                <span className="pill none">Senza risposta {week.senzaRisposta}</span>
                <span className="pill todo">Da fare {week.daFare}</span>
              </div>
              <p className="sub small">Le attività non fatte o senza risposta vengono riprogrammate in automatico.</p>
            </div>
            <div className="card">
              <h2>Uso dell&apos;app</h2>
              <div className="big-stats">
                <div><b>{todayUse?.opens ?? 0}</b><span>aperture oggi</span></div>
                <div><b>{fmtMinutes(todayUse?.minutes ?? 0)}</b><span>tempo oggi</span></div>
                <div><b>{last7.reduce((t, u) => t + u.opens, 0)}</b><span>aperture in 7 giorni</span></div>
                <div><b>{fmtMinutes(last7.reduce((t, u) => t + u.minutes, 0))}</b><span>tempo in 7 giorni</span></div>
              </div>
            </div>
          </section>

          <section className="card">
            <h2>Compiti per data di consegna</h2>
            {homework.length ? (
              <div className="table-wrap flat">
                <table>
                  <thead><tr><th>Consegna</th><th>Materia</th><th>Stato</th></tr></thead>
                  <tbody>
                    {homework.map((h) => (
                      <tr key={`${h.date}${h.subject}`} className={h.date < today ? "done-row" : ""}>
                        <td className="cap">{shortDate(h.date)}</td>
                        <td>{h.subject}</td>
                        <td><span className={`pill ${hwLabel[h.state].cls}`}>{hwLabel[h.state].label}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">Nessun compito segnato su ClasseViva.</p>
            )}
            <p className="sub small">Il dettaglio dei compiti è su ClasseViva.</p>
          </section>

          {tests.length > 0 && (
            <section className="card">
              <h2>Verifiche e interrogazioni in arrivo</h2>
              <ul className="plain">
                {tests.map((t) => (
                  <li key={`${t.date}${t.subject}${t.kind}`}><span className="cap">{shortDate(t.date)}</span> · <strong>{t.subject}</strong> · {t.kind}</li>
                ))}
              </ul>
            </section>
          )}

          <section className="card">
            <h2>Attività proposte, giorno per giorno</h2>
            {days.length === 0 && <p className="empty">Nessuna attività negli ultimi e nei prossimi 7 giorni.</p>}
            {days.map((d) => {
              const blocks = state!.blocks.filter((b) => b.date === d).sort((a, b) => a.start.localeCompare(b.start));
              const minutes = blocks.reduce((t, b) => t + toMinutes(b.end) - toMinutes(b.start), 0);
              return (
                <div key={d} className={`fday${d === today ? " today" : ""}`}>
                  <h3 className="cap">{dayLabel(d)}{d === today ? " · oggi" : ""} <span className="sub">{fmtMinutes(minutes)}</span></h3>
                  <ul className="plain">
                    {blocks.map((b) => {
                      const st = statusOf(b, today);
                      return (
                        <li key={`${b.start}${b.subject}`} className={`act k-${b.kind}`}>
                          <span className="time">{b.start}–{b.end}</span>
                          <span>
                            <strong>{b.subject}</strong>
                            <br />
                            <span className="tag">{kindLabel[b.kind]}</span>
                            {b.rescheduled && <span className="tag again"> · riprogrammato</span>}
                          </span>
                          <span className={`pill ${st.cls}`}>{st.label}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </section>

          <section className="card">
            <h2>Uso dell&apos;app negli ultimi 14 giorni</h2>
            <div className="usage">
              {usage.map((u) => (
                <div key={u.date} className="usage-row">
                  <span className="cap">{dayLabel(u.date).split(" ").slice(0, 2).map((x, i) => (i ? x : x.slice(0, 3))).join(" ")}</span>
                  <div className="ubar"><div style={{ width: `${(u.minutes / maxMin) * 100}%` }} /></div>
                  <span className="num">{u.opens} {u.opens === 1 ? "apertura" : "aperture"} · {fmtMinutes(u.minutes)}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
