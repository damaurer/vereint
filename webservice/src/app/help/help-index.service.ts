import { Injectable } from '@angular/core';
import { KeywordSearch } from './keyword-search';
import type { HelpIndex, HelpSection } from './help.types';

/** Geladener Index der Hilfe mit fertiger Stichwortsuche. */
export interface LoadedHelp {
  index: HelpIndex;
  search: KeywordSearch;
  sections: ReadonlyMap<string, HelpSection>;
}

/**
 * Lädt den Index der Hilfe erst, wenn jemand `/hilfe` öffnet. Der Index ist ein
 * eigener Chunk mit Hash im Namen: Der Service Worker legt ihn wie jedes andere
 * Skript ab, die Hilfe funktioniert danach auch ohne Netz.
 */
@Injectable({ providedIn: 'root' })
export class HelpIndexService {
  private loading: Promise<LoadedHelp> | null = null;

  load(): Promise<LoadedHelp> {
    this.loading ??= import('./generated/help-index.de.json')
      .then((module) => prepare((module as unknown as { default: HelpIndex }).default))
      .catch((error: unknown) => {
        // Beim nächsten Versuch neu laden (z. B. nach einem Funkloch).
        this.loading = null;
        throw error;
      });
    return this.loading;
  }
}

export function prepare(index: HelpIndex): LoadedHelp {
  return {
    index,
    search: new KeywordSearch(index),
    sections: new Map(index.sections.map((section) => [section.id, section])),
  };
}
