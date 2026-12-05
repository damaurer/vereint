import {
  editDistance,
  foldText,
  separableVerbStems,
  stem,
  synonymsOf,
  tokenize,
} from './help-text';
import type { HelpHit, HelpIndex, HelpQuickAnswer, HelpSection } from './help.types';

/**
 * Stichwortsuche über das Handbuch (Stufe 1 der Hilfe-Suche).
 *
 * BM25 mit Titelgewicht, dazu Stammformen, Synonyme, Wortanfänge,
 * zusammengesetzte Wörter und Tippfehler (Abstand 1, ab acht Zeichen 2).
 * Reines TypeScript ohne Abhängigkeiten, antwortet auf jedem Gerät in wenigen
 * Millisekunden. Das Suchmodell (Stufe 2) sortiert diese Treffer später nur um.
 */

interface IndexedDoc {
  hit: { kind: 'section'; section: HelpSection } | { kind: 'quick'; quick: HelpQuickAnswer };
  id: string;
  length: number;
  weight: number;
}

/**
 * Häufigkeit eines Begriffs in einem Dokument, getrennt nach Titel (schon
 * gewichtet) und Fließtext. Nur der Fließtext wird nach Länge normiert (BM25F),
 * damit ein Treffer im Titel eines langen Abschnitts nicht verblasst.
 */
interface Posting {
  doc: number;
  title: number;
  body: number;
}

const K1 = 1.2;
const B = 0.75;
const TITLE_WEIGHT = 3;
const PARENT_WEIGHT = 1.5;

/** Gewicht der Varianten eines Suchbegriffs gegenüber dem genauen Treffer. */
const VARIANT = { exact: 1, synonym: 0.75, prefix: 0.65, typo: 0.6, compound: 0.5 } as const;

/** Gibt es den Begriff selbst im Handbuch, zählen Wortanfänge und Wortteile weniger. */
const PARTIAL_WHEN_EXACT = 0.35;

export interface KeywordSearchOptions {
  limit?: number;
  /** Nur Dokumente, für die das `true` liefert (Rollen, Gruppenart). */
  filter?: (hit: IndexedDoc['hit']) => boolean;
}

export interface KeywordSearchResult {
  hits: HelpHit[];
  /** Stammformen, die zu Treffern geführt haben (für die Hervorhebung im Textauszug). */
  terms: ReadonlySet<string>;
}

export class KeywordSearch {
  private readonly docs: IndexedDoc[] = [];
  private readonly postings = new Map<string, Posting[]>();
  private readonly vocabulary: string[];
  private readonly averageLength: number;

  constructor(index: Pick<HelpIndex, 'sections' | 'quick'>) {
    for (const section of index.sections) {
      this.add(
        { kind: 'section', section },
        section.id,
        section.title,
        [section.parent ?? '', section.docTitle].join(' '),
        section.text,
        section.weight ?? 1,
      );
    }
    for (const quick of index.quick) {
      this.add({ kind: 'quick', quick }, quick.id, quick.question, '', quick.answer, 1);
    }
    this.vocabulary = [...this.postings.keys()];
    this.averageLength =
      this.docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(1, this.docs.length);
  }

  private add(
    hit: IndexedDoc['hit'],
    id: string,
    title: string,
    parent: string,
    body: string,
    weight: number,
  ) {
    const doc = this.docs.length;
    const counts = new Map<string, { title: number; body: number }>();
    const count = (tokens: string[], field: 'title' | 'body', factor: number) => {
      for (const token of tokens) {
        const entry = counts.get(token) ?? { title: 0, body: 0 };
        // Im Titel zählt ein Wort nur einmal, ein Untertitel schwächer.
        entry[field] = field === 'title' ? Math.max(entry.title, factor) : entry.body + factor;
        counts.set(token, entry);
      }
    };
    const bodyTokens = tokenize(body);
    count(tokenize(parent), 'title', PARENT_WEIGHT);
    count(tokenize(title), 'title', TITLE_WEIGHT);
    count(bodyTokens, 'body', 1);
    for (const [term, tf] of counts) {
      const list = this.postings.get(term) ?? [];
      list.push({ doc, ...tf });
      this.postings.set(term, list);
    }
    this.docs.push({ hit, id, length: Math.max(1, bodyTokens.length), weight });
  }

  /** Begriffe des Index, die für einen Suchbegriff in Frage kommen, mit Gewicht. */
  expand(term: string, extra: readonly string[] = []): Map<string, number> {
    const variants = new Map<string, number>();
    const put = (candidate: string, weight: number) => {
      if (!this.postings.has(candidate)) return;
      if ((variants.get(candidate) ?? 0) < weight) variants.set(candidate, weight);
    };
    // „melde … an“: Gibt es „anmelden“ im Handbuch, ist das gemeint und nicht „melden“.
    const verbs = extra.filter((verb) => this.postings.has(verb));
    put(term, verbs.length > 0 ? VARIANT.compound : VARIANT.exact);
    for (const verb of verbs) put(verb, VARIANT.exact);
    for (const synonym of synonymsOf(term)) put(synonym, VARIANT.synonym);
    const exact = this.postings.has(term);
    const prefix = exact ? PARTIAL_WHEN_EXACT : VARIANT.prefix;
    const compound = exact ? PARTIAL_WHEN_EXACT : VARIANT.compound;
    const maxTypos = term.length >= 8 ? 2 : term.length >= 5 ? 1 : 0;
    for (const candidate of this.vocabulary) {
      if (candidate === term) continue;
      if (term.length >= 3 && candidate.startsWith(term)) put(candidate, prefix);
      else if (term.length >= 4 && candidate.includes(term)) put(candidate, compound);
      else if (term.length >= 7 && candidate.length >= 5 && term.includes(candidate))
        put(candidate, compound);
      else if (!exact && maxTypos > 0 && editDistance(term, candidate, maxTypos) <= maxTypos) {
        put(candidate, VARIANT.typo);
      }
    }
    return variants;
  }

  search(query: string, options: KeywordSearchOptions = {}): KeywordSearchResult {
    const limit = options.limit ?? 8;
    const queryTerms = [...new Set(tokenize(query))];
    const matched = new Set<string>();
    if (queryTerms.length === 0) return { hits: [], terms: matched };

    const allowed = this.docs.map((doc) => (options.filter ? options.filter(doc.hit) : true));
    const total = allowed.filter(Boolean).length || 1;
    const scores = new Map<number, number>();
    const coverage = new Map<number, number>();

    const separable = separableVerbStems(query);
    for (const term of queryTerms) {
      const best = new Map<number, number>();
      // Zusammengesetzte Verben gehören zu dem Wort, aus dem sie gebildet sind.
      const verbs = separable.filter((verb) => verb.endsWith(term) && verb !== term);
      for (const [candidate, variantWeight] of this.expand(term, verbs)) {
        const postings = this.postings.get(candidate) ?? [];
        const df = postings.filter((posting) => allowed[posting.doc]).length;
        if (df === 0) continue;
        const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
        for (const { doc, title, body } of postings) {
          if (!allowed[doc]) continue;
          const tf = title + body / (1 - B + (B * this.docs[doc].length) / this.averageLength);
          const value = variantWeight * idf * ((tf * (K1 + 1)) / (tf + K1));
          if (value > (best.get(doc) ?? 0)) best.set(doc, value);
          matched.add(candidate);
        }
      }
      for (const [doc, value] of best) {
        scores.set(doc, (scores.get(doc) ?? 0) + value);
        coverage.set(doc, (coverage.get(doc) ?? 0) + 1);
      }
    }

    const hits: HelpHit[] = [...scores]
      .map(([doc, score]) => {
        const share = (coverage.get(doc) ?? 0) / queryTerms.length;
        // Wer mehr Begriffe der Frage trifft, steht vorn; das Gewicht der Datei zählt mit.
        const total = score * (0.4 + 0.6 * share) * this.docs[doc].weight;
        const entry = this.docs[doc];
        return entry.hit.kind === 'section'
          ? { kind: 'section' as const, id: entry.id, score: total, section: entry.hit.section }
          : { kind: 'quick' as const, id: entry.id, score: total, quick: entry.hit.quick };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return { hits, terms: matched };
  }
}

/** Ein Stück Text, hervorgehoben oder nicht. */
export interface TextSegment {
  text: string;
  mark: boolean;
}

/**
 * Textauszug rund um die Stelle mit den meisten Treffern, als Segmente für die
 * Hervorhebung (ohne `innerHTML`).
 */
export function snippet(text: string, terms: ReadonlySet<string>, maxWords = 28): TextSegment[] {
  const parts = text.split(/([\p{L}\p{N}]+)/u);
  const isHit = (index: number) => index % 2 === 1 && terms.has(stem(foldText(parts[index])));
  const wordIndexes = parts.map((_, index) => index).filter((index) => index % 2 === 1);

  let bestStart = 0;
  let bestCount = -1;
  for (let i = 0; i < wordIndexes.length; i++) {
    let count = 0;
    for (let j = i; j < Math.min(i + maxWords, wordIndexes.length); j++)
      if (isHit(wordIndexes[j])) count++;
    if (count > bestCount) {
      bestCount = count;
      bestStart = i;
    }
  }
  // Ein paar Wörter Vorlauf vor dem ersten Treffer, damit der Satz lesbar bleibt.
  const startWord = Math.max(0, bestStart - 4);
  const endWord = Math.min(wordIndexes.length, startWord + maxWords);
  if (wordIndexes.length === 0) return [{ text, mark: false }];
  const from = startWord === 0 ? 0 : wordIndexes[startWord];
  const to = endWord >= wordIndexes.length ? parts.length : wordIndexes[endWord];

  const segments: TextSegment[] = [];
  if (from > 0) segments.push({ text: '… ', mark: false });
  for (let index = from; index < to; index++) {
    const mark = isHit(index);
    const last = segments[segments.length - 1];
    if (last && last.mark === mark) last.text += parts[index];
    else segments.push({ text: parts[index], mark });
  }
  if (to < parts.length) segments.push({ text: ' …', mark: false });
  return segments;
}
