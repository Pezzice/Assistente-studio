import type { Lesson } from "./types";

/**
 * Coherence check between the topics written on ClasseViva and their subject.
 * The topics are never shown in the app: they only decide which subjects need a review.
 */

/** Canonical subject keys, kept in sync with normalizeSubject in planner.ts. */
const SUBJECT_KEYS: [RegExp, string][] = [
  [/motori/, "motoria"],
  [/arte|disegno/, "arte"],
  [/italian/, "italiano"],
  [/latin/, "latino"],
  [/ingles|english/, "inglese"],
  [/matemat/, "matematica"],
  [/fisic/, "fisica"],
  [/scienz/, "scienze"],
  [/stori|geograf/, "storia"],
  [/religion/, "religione"],
  [/alternativ/, "alternativa"],
  [/civic/, "civica"],
];

/** Canonical subject key, so "LINGUA E CULTURA LATINA" and "Latino" match. */
export function normalizeSubject(s: string): string {
  const t = s.trim().toLowerCase().replace(/\s+/g, " ");
  return SUBJECT_KEYS.find(([re]) => re.test(t))?.[1] ?? t;
}

/** Lessons that are not a new topic: tests, corrections, assemblies, substitutions… */
const GENERIC =
  /^(?:[-–.\s]*|.{0,3}|.*\b(?:verifica|compito in classe|prova (?:scritta|orale|comune)|interrogazion[ei]|correzione|assemblea|uscita didattica|visita (?:guidata|d'istruzione)|gita|sostituzione|supplenza|sorveglianza|orientamento|sciopero|consegna (?:delle )?verifiche|lettura (?:dei )?voti|recupero|ripasso)\b.*|(?:lezione|spiegazione|esercizi|esercitazione|attività|lavoro di gruppo|discussione|presentazione|introduzione)\.?)$/i;

/**
 * Words that clearly belong to one subject in a second year of liceo scientifico.
 * Only distinctive words: "esercizi", "analisi", "storia" etc. are left out on purpose.
 */
const KEYWORDS: Record<string, RegExp> = {
  matematica:
    /\b(?:equazion\w*|disequazion\w*|sistem[ai] linear\w*|radical\w*|polinom\w*|monom\w*|scomposizion\w*|frazioni algebriche|piano cartesiano|rett[ae] nel piano|retta|coefficiente angolare|funzion[ei] linear\w*|teorema di (?:pitagora|talete|euclide)|parallelogramm\w*|trapezi\w*|triangol\w*|circonferenz\w*|poligon\w*|similitudin\w*|statistica|probabilità|insiemi numerici|insiemistica|matric\w*|cramer|determinante|vettori? applicat\w*|geometria|algebra)\b/i,
  fisica:
    /\b(?:forz[ae]|equilibrio|moto (?:rettilineo|uniforme|accelerato|circolare|parabolico)|velocità|accelerazion\w*|cinematica|dinamica|leggi di newton|principi(?:o)? della dinamica|attrito|vettori|grandezze fisiche|misur[ae] e errori|errore (?:assoluto|relativo)|pressione|spinta di archimede|idrostatica|leva|momento (?:di una forza|torcente)|lavoro e energia|energia (?:cinetica|potenziale)|ottica|riflessione|rifrazione|lent[ei]|temperatura|calore|termologia|dilatazione termica|newton)\b/i,
  scienze:
    /\b(?:cellul\w*|procariot\w*|eucariot\w*|mitosi|meiosi|dna|rna|protein[ae]|carboidrat\w*|lipid\w*|enzim\w*|biologia|chimica|atom[oi]|molecol\w*|tavola periodica|legam[ei] chimic\w*|mole|soluzion[ei]|acidi e basi|ph|reazion[ei] chimic\w*|stechiometria|evoluzion\w*|darwin|mendel|genetica|organell\w*|membrana|fotosintesi|respirazione cellulare|ecosistem\w*|virus|batteri)\b/i,
  latino:
    /\b(?:declinazion\w*|coniugazion\w*|ablativo|genitivo|dativo|accusativo|vocativo|nominativo|perfetto|piuccheperfetto|supino|gerundi(?:o|vo)|participio congiunto|ablativo assoluto|perifrastica|consecutio|cum narrativo|versione|cesare|cicerone|fedro|catullo|nepote|grammatica latina|latino)\b/i,
  italiano:
    /\b(?:promessi sposi|manzoni|antologia|poesia|poetica|figure retoriche|metrica|sonetto|endecasillab\w*|parafrasi|testo (?:argomentativo|espositivo|narrativo|poetico)|tema|riassunto|analisi (?:logica|del periodo|del testo)|complemento (?:oggetto|di)|proposizion\w* (?:subordinat\w*|coordinat\w*|principal\w*)|subordinat\w*|grammatica italiana|leopardi|pascoli|ungaretti|montale|dante|petrarca|boccaccio|narratologia|epica)\b/i,
  inglese:
    /\b(?:present (?:perfect|simple|continuous)|past (?:simple|continuous|perfect)|future|going to|will|modal verbs?|reading|listening|speaking|vocabulary|grammar|unit \d+|phrasal verbs?|conditional|passive|reported speech|relative clauses|writing|essay|shakespeare|english|invalsi inglese|b1|b2|pet|fce)\b/i,
  storia:
    /\b(?:roma(?:no|na|ni|ne)?|repubblica romana|impero|augusto|giulio cesare|guerre puniche|cartagine|grecia|greci|atene|sparta|alessandro magno|ellenismo|medioevo|carlo magno|feudalesimo|longobardi|bizantin\w*|islam|maometto|cristianesimo|barbari|geografia|continent\w*|popolazione|migrazion\w*|globalizzazione|climi?|cartin[ae]|demografia|urbanizzazione|stato e nazione)\b/i,
  arte:
    /\b(?:disegno|proiezion\w* (?:ortogonal\w*|assonometric\w*)|assonometria|prospettiva|tavola|squadrette|arte (?:romana|greca|paleocristiana|bizantina|romanica|gotica)|architettura|tempio|ordini architettonici|scultura|pittura|mosaic\w*|basilica|colosseo|pantheon|giotto|triangol\w*|poligon\w*|geometria descrittiva)\b/i,
  motoria: /\b(?:pallavolo|basket|pallacanestro|calcio|atletica|corsa|riscaldamento|stretching|palestra|resistenza|coordinazione|giochi sportivi|badminton|tennis tavolo)\b/i,
};

export type TopicCheck =
  | { status: "ok"; subject: string }
  | { status: "generico" }
  | { status: "altra materia"; subject: string };

/** Subject keys whose distinctive words appear in the topic. */
export function topicSubjects(topic: string): string[] {
  return Object.entries(KEYWORDS)
    .filter(([, re]) => re.test(topic))
    .map(([k]) => k);
}

/**
 * - "generico": not a new topic (test, correction, assembly…), so it does not count for reviews.
 * - "altra materia": the words clearly belong to another single subject and none to its own
 *   (a lesson written in the wrong subject on the register): it counts for that subject.
 * - "ok": consistent, or nothing distinctive either way (benefit of the doubt).
 */
export function checkTopic(subject: string, topic: string): TopicCheck {
  const t = topic.trim();
  if (GENERIC.test(t)) return { status: "generico" };
  const own = normalizeSubject(subject);
  const found = topicSubjects(t);
  if (found.length === 0 || found.includes(own)) return { status: "ok", subject: own };
  if (found.length === 1) return { status: "altra materia", subject: found[0] };
  return { status: "ok", subject: own };
}

export type TopicReport = {
  ok: number;
  generic: number;
  moved: { date: string; from: string; to: string }[];
};

/**
 * Lessons with a real topic, each under the subject it belongs to, and a report of the check.
 * The report carries subjects and dates only, never the topic text.
 */
export function coherentLessons(lessons: Lesson[], subjectNames: string[] = []): { lessons: Lesson[]; report: TopicReport } {
  const report: TopicReport = { ok: 0, generic: 0, moved: [] };
  const nameOf = (key: string) => subjectNames.find((n) => normalizeSubject(n) === key) ?? key;
  const out: Lesson[] = [];
  const seen = new Set<string>();
  for (const l of lessons) {
    const c = checkTopic(l.subject, l.topic);
    if (c.status === "generico") {
      report.generic++;
      continue;
    }
    // The same topic written twice the same day (two hours in a row) counts once
    const dup = `${l.date}|${c.subject}|${l.topic.trim().toLowerCase()}`;
    if (seen.has(dup)) continue;
    seen.add(dup);
    if (c.status === "altra materia") {
      report.moved.push({ date: l.date, from: l.subject, to: nameOf(c.subject) });
      out.push({ ...l, subject: nameOf(c.subject) });
    } else {
      report.ok++;
      out.push(l);
    }
  }
  return { lessons: out, report };
}
