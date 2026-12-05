import { Component, OnDestroy, OnInit, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import type { AuthSessionUser } from '../auth/auth.types';
import { AuthService } from '../auth/auth.service';
import { I18nService, TranslatePipe } from '../i18n';
import { StateComponent } from '../ui/state.component';
import { HelpArticleComponent } from './help-article.component';
import { isHelpEntryVisible, isHelpRouteVisible } from './help-audience';
import { HelpIndexService, type LoadedHelp } from './help-index.service';
import { snippet, type TextSegment } from './keyword-search';
import type { HelpHit, HelpQuickAnswer, HelpSection } from './help.types';

/** Ein Kapitel des Handbuchs mit seinen sichtbaren Abschnitten (Übersicht ohne Suche). */
interface HelpChapter {
  doc: string;
  title: string;
  sections: HelpSection[];
}

type ResultView =
  | { kind: 'quick'; id: string; quick: HelpQuickAnswer }
  | { kind: 'section'; id: string; section: HelpSection; snippet: TextSegment[] };

/** Wartezeit nach dem letzten Tastendruck, bevor die Adresse die Suche übernimmt. */
const URL_DEBOUNCE_MS = 400;

/**
 * Hilfe (`/hilfe`): freie Fragen an das Benutzerhandbuch.
 *
 * Die Suche läuft vollständig auf dem Gerät; die Frage verlässt es nicht und
 * wird nirgends gespeichert. Gezeigt werden nur Abschnitte aus dem Handbuch,
 * keine erfundenen Antworten. Was die Rolle in der gewählten Gruppe nicht
 * betrifft, bleibt ausgeblendet, lässt sich aber dazunehmen.
 */
@Component({
  selector: 'app-help',
  imports: [RouterLink, TranslatePipe, StateComponent, HelpArticleComponent],
  template: `
    <main class="page-shell">
      <section class="page-card member-card">
        @if (openSection(); as section) {
          <a class="member-back" routerLink="/hilfe" [queryParams]="backParams()">{{
            'help.back' | t
          }}</a>
          <app-help-article
            [section]="section"
            [showRoute]="routeVisible(section)"
            [germanOnly]="germanOnly()"
            (sectionLink)="openById($event)"
          />
          @if (neighbours(); as nb) {
            <nav class="help-neighbours" [attr.aria-label]="'help.moreInChapter' | t">
              @if (nb.previous; as previous) {
                <a routerLink="/hilfe" [queryParams]="sectionParams(previous.id)"
                  >‹ {{ previous.title }}</a
                >
              }
              @if (nb.next; as next) {
                <a class="help-next" routerLink="/hilfe" [queryParams]="sectionParams(next.id)"
                  >{{ next.title }} ›</a
                >
              }
            </nav>
          }
        } @else {
          <span class="eyebrow">{{ 'help.eyebrow' | t }}</span>
          <h1 id="help-title">{{ 'help.title' | t }}</h1>
          <p>{{ 'help.intro' | t }}</p>
          <form class="help-search" role="search" (submit)="$event.preventDefault()">
            <label class="visually-hidden" for="help-query">{{ 'help.searchLabel' | t }}</label>
            <input
              id="help-query"
              type="search"
              enterkeyhint="search"
              autocomplete="off"
              maxlength="200"
              [value]="query()"
              [placeholder]="'help.placeholder' | t"
              (input)="onInput($any($event.target).value)"
            />
          </form>

          @if (loadError()) {
            <vereint-state
              kind="error"
              [title]="'help.unavailable' | t"
              [message]="'help.unavailableMessage' | t"
              (retry)="loadIndex()"
            />
          } @else if (!help()) {
            <vereint-state
              kind="loading"
              [title]="'common.loading' | t"
              [message]="'help.loadingMessage' | t"
            />
          } @else if (query().trim()) {
            @if (results().length === 0) {
              <vereint-state
                kind="empty"
                [title]="'help.noResultsTitle' | t"
                [message]="'help.noResultsMessage' | t"
              />
            } @else {
              <h2 class="help-heading" aria-live="polite">
                {{ 'help.resultsTitle' | t: { count: results().length } }}
              </h2>
              <ul class="help-list">
                @for (result of results(); track result.id) {
                  <li>
                    @if (result.kind === 'quick') {
                      <div class="help-card help-quick">
                        <span class="help-meta">{{ 'help.quickLabel' | t }}</span>
                        <strong>{{ result.quick.question }}</strong>
                        <span [innerHTML]="result.quick.answerHtml"></span>
                        <a
                          routerLink="/hilfe"
                          [queryParams]="sectionParams(result.quick.sectionId)"
                          >{{ 'help.moreAbout' | t }}</a
                        >
                      </div>
                    } @else {
                      <a
                        class="help-card"
                        routerLink="/hilfe"
                        [queryParams]="sectionParams(result.section.id)"
                      >
                        <span class="help-meta"
                          >{{ result.section.docTitle }}
                          @if (result.section.parent) {
                            · {{ result.section.parent }}
                          }
                        </span>
                        <strong>{{ result.section.title }}</strong>
                        <span class="help-snippet">
                          @for (part of result.snippet; track $index) {
                            @if (part.mark) {
                              <mark>{{ part.text }}</mark>
                            } @else {
                              {{ part.text }}
                            }
                          }
                        </span>
                      </a>
                    }
                  </li>
                }
              </ul>
            }
            @if (hasSession()) {
              <label class="help-toggle">
                <input
                  type="checkbox"
                  [checked]="allRoles()"
                  (change)="allRoles.set($any($event.target).checked)"
                />
                {{ 'help.allRoles' | t }}
              </label>
            }
          } @else {
            @if (frequent().length > 0) {
              <h2 class="help-heading">{{ 'help.frequentTitle' | t }}</h2>
              <ul class="help-list">
                @for (quick of frequent(); track quick.id) {
                  <li>
                    <details class="help-card help-quick">
                      <summary>{{ quick.question }}</summary>
                      <span [innerHTML]="quick.answerHtml"></span>
                      <a routerLink="/hilfe" [queryParams]="sectionParams(quick.sectionId)">{{
                        'help.moreAbout' | t
                      }}</a>
                    </details>
                  </li>
                }
              </ul>
            }
            <h2 class="help-heading">{{ 'help.chaptersTitle' | t }}</h2>
            <ul class="help-list">
              @for (chapter of chapters(); track chapter.doc) {
                <li>
                  <details class="help-card">
                    <summary>{{ chapter.title }}</summary>
                    <ul class="help-toc">
                      @for (section of chapter.sections; track section.id) {
                        <li>
                          <a routerLink="/hilfe" [queryParams]="sectionParams(section.id)">{{
                            section.title
                          }}</a>
                        </li>
                      }
                    </ul>
                  </details>
                </li>
              }
            </ul>
          }
          <p class="help-privacy">{{ 'help.privacy' | t }}</p>
        }
      </section>
    </main>
  `,
  styles: [
    `
      .help-search input {
        width: 100%;
        min-height: 2.75rem;
        padding: 0.6rem 0.85rem;
        font-size: 1rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        background-color: var(--color-surface);
        color: inherit;
      }
      .help-heading {
        margin: var(--space-4) 0 var(--space-2);
        font-size: 1.05rem;
      }
      .help-list,
      .help-toc {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: var(--space-2);
      }
      .help-toc {
        margin-top: var(--space-2);
        gap: 0.35rem;
      }
      .help-card {
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
        padding: var(--space-3);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        background-color: var(--color-surface-raised);
        color: inherit;
        text-decoration: none;
        overflow-wrap: anywhere;
      }
      a.help-card:hover,
      a.help-card:focus-visible {
        border-color: var(--color-brand);
      }
      .help-quick {
        border-left: 3px solid var(--color-brand);
      }
      summary {
        cursor: pointer;
        font-weight: 700;
      }
      .help-meta,
      .help-privacy {
        color: var(--color-text-muted);
        font-size: 0.8rem;
        font-weight: 400;
      }
      .help-snippet {
        font-size: 0.9rem;
        font-weight: 400;
      }
      .help-snippet mark {
        background-color: transparent;
        color: inherit;
        font-weight: 700;
      }
      .help-toggle {
        display: flex;
        gap: 0.5rem;
        align-items: center;
        margin-top: var(--space-3);
        font-size: 0.9rem;
      }
      .help-privacy {
        margin-top: var(--space-4);
      }
      .help-neighbours {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: var(--space-2);
        margin-top: var(--space-4);
        padding-top: var(--space-3);
        border-top: 1px solid var(--color-border);
      }
      .help-next {
        margin-left: auto;
        text-align: right;
      }
    `,
  ],
})
export class HelpComponent implements OnInit, OnDestroy {
  private readonly helpIndex = inject(HelpIndexService);
  private readonly auth = inject(AuthService);
  private readonly i18n = inject(I18nService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly subscriptions = new Subscription();
  private urlTimer: ReturnType<typeof setTimeout> | null = null;

  readonly help = signal<LoadedHelp | null>(null);
  readonly loadError = signal(false);
  readonly session = signal<AuthSessionUser | null>(null);
  readonly query = signal('');
  readonly sectionId = signal<string | null>(null);
  /** Auch Anleitungen anderer Rollen zeigen (nur für die Suche). */
  readonly allRoles = signal(false);

  readonly hasSession = computed(() => this.session() !== null);
  readonly germanOnly = computed(() => !this.i18n.language().startsWith('de'));

  readonly openSection = computed(() => {
    const id = this.sectionId();
    return id ? (this.help()?.sections.get(id) ?? null) : null;
  });

  readonly results = computed<ResultView[]>(() => {
    const help = this.help();
    const query = this.query().trim();
    if (!help || !query) return [];
    const session = this.session();
    const allRoles = this.allRoles();
    const { hits, terms } = help.search.search(query, {
      limit: 8,
      filter: (hit) =>
        isHelpEntryVisible(hit.kind === 'section' ? hit.section : hit.quick, session, allRoles),
    });
    return relevantHits(hits).map((hit) =>
      hit.kind === 'quick'
        ? { kind: 'quick', id: hit.id, quick: hit.quick }
        : {
            kind: 'section',
            id: hit.id,
            section: hit.section,
            snippet: snippet(hit.section.text, terms),
          },
    );
  });

  readonly frequent = computed(() => {
    const help = this.help();
    const session = this.session();
    return help
      ? help.index.quick.filter((quick) => isHelpEntryVisible(quick, session)).slice(0, 8)
      : [];
  });

  readonly chapters = computed<HelpChapter[]>(() => {
    const help = this.help();
    if (!help) return [];
    const session = this.session();
    const chapters = new Map<string, HelpChapter>();
    for (const section of help.index.sections) {
      if (!isHelpEntryVisible(section, session)) continue;
      const chapter = chapters.get(section.doc) ?? {
        doc: section.doc,
        title: section.docTitle,
        sections: [],
      };
      chapter.sections.push(section);
      chapters.set(section.doc, chapter);
    }
    return [...chapters.values()];
  });

  /** Vorheriger und nächster sichtbarer Abschnitt desselben Kapitels. */
  readonly neighbours = computed(() => {
    const section = this.openSection();
    if (!section) return null;
    const list = this.chapters().find((chapter) => chapter.doc === section.doc)?.sections ?? [];
    const index = list.findIndex((entry) => entry.id === section.id);
    if (index < 0) return null;
    const previous = list[index - 1] ?? null;
    const next = list[index + 1] ?? null;
    return previous || next ? { previous, next } : null;
  });

  readonly backParams = computed(() => (this.query().trim() ? { q: this.query().trim() } : {}));

  ngOnInit(): void {
    this.subscriptions.add(
      this.route.queryParamMap.subscribe((params) => {
        const id = params.get('abschnitt');
        if (id !== this.sectionId() && this.browser) window.scrollTo({ top: 0 });
        this.sectionId.set(id);
        const q = params.get('q') ?? '';
        if (!this.urlTimer && q !== this.query()) this.query.set(q);
      }),
    );
    if (!this.browser) return;
    void this.auth
      .getSession()
      .then((session) => this.session.set(session))
      .catch(() => undefined);
    void this.loadIndex();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    if (this.urlTimer) clearTimeout(this.urlTimer);
  }

  async loadIndex(): Promise<void> {
    this.loadError.set(false);
    try {
      this.help.set(await this.helpIndex.load());
    } catch {
      this.loadError.set(true);
    }
  }

  onInput(value: string): void {
    this.query.set(value);
    // Die Adresse folgt verzögert, damit „Zurück“ zur Suche mit derselben Frage führt.
    if (this.urlTimer) clearTimeout(this.urlTimer);
    this.urlTimer = setTimeout(() => {
      this.urlTimer = null;
      const q = this.query().trim();
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { q: q || null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }, URL_DEBOUNCE_MS);
  }

  sectionParams(id: string): Record<string, string> {
    const q = this.query().trim();
    return q ? { abschnitt: id, q } : { abschnitt: id };
  }

  openById(id: string): void {
    void this.router.navigate(['/hilfe'], { queryParams: this.sectionParams(id) });
  }

  routeVisible(section: HelpSection): boolean {
    return isHelpRouteVisible(section, this.session());
  }
}

/**
 * Schwache Treffer weglassen: Was weniger als ein Viertel der Punkte des besten
 * Treffers hat, passt meist nur über ein einzelnes Allerweltswort.
 */
export function relevantHits(hits: HelpHit[]): HelpHit[] {
  const best = hits[0]?.score ?? 0;
  return hits.filter((hit, index) => index < 3 || hit.score >= best * 0.25);
}
