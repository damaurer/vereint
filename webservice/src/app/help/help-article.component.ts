import { Component, ViewEncapsulation, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../i18n';
import type { HelpSection } from './help.types';

/**
 * Ein Abschnitt des Handbuchs in der App. Das HTML stammt aus dem eigenen
 * Handbuch (beim Build erzeugt) und läuft zusätzlich durch Angulars Bereinigung.
 * Verweise auf andere Abschnitte (`/hilfe?abschnitt=…`) bleiben in der App (`sectionLink`).
 */
@Component({
  selector: 'app-help-article',
  imports: [RouterLink, TranslatePipe],
  // Ohne Kapselung, damit die Regeln auch für das eingesetzte Handbuch-HTML gelten.
  encapsulation: ViewEncapsulation.None,
  template: `
    <article class="help-article" aria-labelledby="help-article-title">
      <span class="eyebrow">
        {{ section().docTitle }}
        @if (section().parent) {
          · {{ section().parent }}
        }
      </span>
      <h1 id="help-article-title">{{ section().title }}</h1>
      @if (germanOnly()) {
        <p class="help-article-note">{{ 'help.germanOnly' | t }}</p>
      }
      <div
        class="help-article-body"
        [innerHTML]="section().html"
        (click)="onBodyClick($event)"
      ></div>
      @if (showRoute()) {
        <p class="help-article-route">
          <a class="member-button" [routerLink]="section().route">{{ 'help.openPage' | t }}</a>
        </p>
      }
    </article>
  `,
  styles: [
    `
      .help-article h1 {
        margin: 0.25rem 0 var(--space-3);
      }
      .help-article-note {
        color: var(--color-text-muted);
        font-size: 0.9rem;
      }
      .help-article-body {
        line-height: 1.55;
        overflow-wrap: anywhere;
      }
      .help-article-body h1,
      .help-article-body h2,
      .help-article-body h3 {
        font-size: 1.05rem;
        margin: var(--space-4) 0 var(--space-2);
      }
      .help-article-body figure {
        margin: var(--space-3) 0;
        text-align: center;
      }
      .help-article-body img {
        display: block;
        max-width: min(100%, 260px);
        height: auto;
        margin: var(--space-3) auto;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
      }
      .help-article-body img[width='1100'] {
        max-width: 100%;
      }
      .help-article-body table {
        display: block;
        overflow-x: auto;
        border-collapse: collapse;
        font-size: 0.9rem;
      }
      .help-article-body th,
      .help-article-body td {
        padding: 0.35rem 0.5rem;
        border-bottom: 1px solid var(--color-border);
        text-align: left;
        vertical-align: top;
      }
      .help-article-body blockquote {
        margin: var(--space-3) 0;
        padding: var(--space-2) var(--space-3);
        border-left: 3px solid var(--color-brand);
        background-color: var(--color-surface-raised);
        border-radius: var(--radius-md, 6px);
      }
      .help-article-body code {
        font-size: 0.9em;
      }
      .help-article-route {
        margin-top: var(--space-4);
      }
    `,
  ],
})
export class HelpArticleComponent {
  readonly section = input.required<HelpSection>();
  readonly showRoute = input(false);
  readonly germanOnly = input(false);
  /** Ein Verweis auf einen anderen Abschnitt wurde angetippt. */
  readonly sectionLink = output<string>();

  onBodyClick(event: MouseEvent): void {
    const link = (event.target as Element | null)?.closest?.('a[href^="/hilfe?abschnitt="]');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const id = new URLSearchParams(link.getAttribute('href')?.split('?')[1] ?? '').get('abschnitt');
    if (!id) return;
    event.preventDefault();
    this.sectionLink.emit(id);
  }
}
