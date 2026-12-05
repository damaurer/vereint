/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AuthSessionUser } from '../auth/auth.types';
import index from './generated/help-index.de.json';
import { isHelpEntryVisible } from './help-audience';
import { KeywordSearch, snippet } from './keyword-search';
import type { HelpIndex } from './help.types';

interface Question {
  frage: string;
  rolle: 'member' | 'board' | 'admin' | 'tablet';
  erwartet: string[];
}

const SCRIPTS = join(process.cwd(), '..', 'scripts', 'help-search');
const questions = (file: string): Question[] =>
  (JSON.parse(readFileSync(join(SCRIPTS, file), 'utf8')) as { fragen: Question[] }).fragen;

const base: AuthSessionUser = {
  uid: 'u',
  email: null,
  provider: 'keycloak',
  roles: ['member'],
  permissions: [],
};
const SESSIONS: Record<Question['rolle'], AuthSessionUser> = {
  member: base,
  board: { ...base, roles: ['member', 'board'] },
  admin: { ...base, roles: ['member', 'admin'] },
  tablet: { ...base, permissions: ['purchase.tablet'] },
};

const search = new KeywordSearch(index as unknown as HelpIndex);

/** Anteil der Fragen, bei denen ein erwarteter Abschnitt unter den ersten drei steht. */
function top3Rate(list: Question[]): number {
  const hits = list.filter((question) => {
    const session = SESSIONS[question.rolle];
    const { hits } = search.search(question.frage, {
      limit: 3,
      filter: (hit) =>
        isHelpEntryVisible(hit.kind === 'section' ? hit.section : hit.quick, session),
    });
    return hits.some((hit) => question.erwartet.includes(hit.id));
  });
  return hits.length / list.length;
}

describe('Stichwortsuche der Hilfe', () => {
  it('findet typische Fragen (abgestimmte Fragenliste)', () => {
    expect(top3Rate(questions('fragen.json'))).toBeGreaterThanOrEqual(0.9);
  });

  it('wird bei ungesehenen Fragen nicht schlechter (Stand 2026-12-05: 25 von 40)', () => {
    expect(top3Rate(questions('fragen-ungesehen.json'))).toBeGreaterThanOrEqual(0.6);
  });

  it('nennt jede erwartete Kennung, die es im Index gibt', () => {
    const ids = new Set([
      ...(index as unknown as HelpIndex).sections.map((section) => section.id),
      ...(index as unknown as HelpIndex).quick.map((quick) => quick.id),
    ]);
    const unknown = [...questions('fragen.json'), ...questions('fragen-ungesehen.json')]
      .flatMap((question) => question.erwartet)
      .filter((id) => !ids.has(id));
    expect(unknown).toEqual([]);
  });

  it('versteht Tippfehler, Umlaut-Ersatz und Vorsilben', () => {
    const first = (query: string) => search.search(query, { limit: 3 }).hits.map((hit) => hit.id);
    expect(first('guthabn aufladn').join()).toMatch(/guthaben|einen-blick-13/);
    expect(first('getraenke katalog').join()).toMatch(/getraenkekatalog/);
    expect(first('wie melde ich mich an')).toContain('start-anmelden');
  });

  it('liefert nichts für leere oder reine Füllwort-Fragen', () => {
    expect(search.search('').hits).toEqual([]);
    expect(search.search('wie kann ich das').hits).toEqual([]);
  });

  it('respektiert den Filter', () => {
    const { hits } = search.search('Kasse', { filter: () => false });
    expect(hits).toEqual([]);
  });

  it('hebt im Textauszug die gefundenen Wörter hervor', () => {
    const { terms } = search.search('Guthaben');
    const parts = snippet('Lorem ipsum. Dein Guthaben steht oben. Mehr Text folgt hier.', terms);
    expect(parts.some((part) => part.mark && part.text === 'Guthaben')).toBe(true);
    expect(parts.map((part) => part.text).join('')).toContain('Dein Guthaben steht oben');
  });
});
