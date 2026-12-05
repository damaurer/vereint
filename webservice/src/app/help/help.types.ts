import type { GroupFeature } from '../auth/auth.types';

/**
 * Zielgruppe eines Handbuch-Abschnitts. `member` gilt für alle Angemeldeten,
 * `tablet` für das Thekenterminal, `platform` für die Anwendungs-Administration.
 */
export type HelpAudience = 'all' | 'member' | 'board' | 'admin' | 'tablet' | 'platform';

/** Ein Abschnitt des Handbuchs (Überschrift `##` oder `###`), erzeugt von `scripts/help-search`. */
export interface HelpSection {
  id: string;
  /** Kennung der Quelldatei, z. B. `mitglied`, `vorstand`, `screens`. */
  doc: string;
  docTitle: string;
  title: string;
  /** Übergeordnete `##`-Überschrift bei `###`-Abschnitten. */
  parent?: string;
  audience: HelpAudience;
  /** Bereich der Gruppenart; fehlt er der Gruppe, entfällt der Abschnitt. */
  feature?: GroupFeature;
  /** Passende Seite der App für den Knopf „Zur Seite“. */
  route?: string;
  /** Gewicht der Quelldatei in der Suche (Standard 1). */
  weight?: number;
  /** Vorbereitetes HTML aus dem Handbuch (nur eigene Inhalte). */
  html: string;
  /** Reiner Text für Suche und Textauszug. */
  text: string;
}

/** Eine Zeile aus „Auf einen Blick“: „Ich möchte …“ und „So geht's“. */
export interface HelpQuickAnswer {
  id: string;
  sectionId: string;
  question: string;
  answerHtml: string;
  answer: string;
  audience: HelpAudience;
  feature?: GroupFeature;
}

export interface HelpIndex {
  format: number;
  lang: string;
  /** SHA-256 der Quelldateien, damit veraltete Indizes im Test auffallen. */
  sources: Record<string, string>;
  sections: HelpSection[];
  quick: HelpQuickAnswer[];
  images: { name: string; hash: string; width: number; height: number }[];
}

/** Ein Treffer der Suche: ein Abschnitt oder eine Kurzantwort. */
export type HelpHit =
  | { kind: 'section'; id: string; score: number; section: HelpSection }
  | { kind: 'quick'; id: string; score: number; quick: HelpQuickAnswer };
