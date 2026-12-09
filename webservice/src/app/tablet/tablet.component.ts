import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { IconComponent } from '../ui/icon.component';
import { forkJoin } from 'rxjs';
import { AsyncState } from '../member/async-state';
import { ApiError, describeApiError } from '../api/api-client.service';
import { eventStatusLabel, formatMoney } from '../member/member-format';
import { newIdempotencyKey, RetryableIdempotencyKey } from '../api/idempotency';
import { TabletApiService } from './tablet-api.service';
import { KioskApiService, type KioskSession } from '../kiosk/kiosk-api.service';
import { KioskStartDialogComponent } from '../kiosk/kiosk-start-dialog.component';
import { KioskModeService } from '../kiosk/kiosk-mode.service';
import { TallyGridComponent, type TallyCell } from './tally-grid.component';
import { TallyPickerComponent, isSoldOut, type TallyPickItem } from './tally-picker.component';
import { ModalComponent, StatusBadgeComponent } from '../ui';
import { RoundCardComponent } from '../rounds/round-card.component';
import { describeRound, payerLabel, validityText } from '../rounds/round-format';
import type { EventDrink, EventFood } from '../events/event-manage.types';
import type {
  LedgerEntry,
  TabletBoard,
  TabletEvent,
  TabletMember,
  Round,
} from '../api/api.types';
import { StateComponent } from '../ui/state.component';
import { TranslatePipe } from '../i18n';
import { translate } from '../i18n/i18n.service';

/** Abstand, in dem das Terminal Strichliste und Runden nachlädt. */
export const BOARD_REFRESH_MS = 30_000;

interface EventContext {
  members: TabletMember[];
  drinks: EventDrink[];
  food: EventFood[];
  board: TabletBoard;
}

/** Ein in dieser Sitzung gebuchter Strich (für die Rückgängig-Leiste). */
interface BookedTally {
  entryId: string;
  cell: TallyCell;
  label: string;
}

/** Offene Auswahl, wenn ein Feld mehrere Artikel umfasst. */
interface PickerState {
  cell: TallyCell;
  title: string;
  subtitle: string;
  items: TallyPickItem[];
}

/**
 * Thekenterminal mit der Strichliste nach Kategorien (Issue #80).
 *
 * Eine Zeile je Mitglied, eine Spalte je Strich-Kategorie, rechts „Sonstiges“
 * für Getränke ohne Kategorie und Speisen. Ein Tipp in ein Feld bucht ein
 * konkretes Getränk der Kategorie zum Kategoriepreis; liegen mehrere Getränke
 * in der Kategorie, wählt der Thekendienst eines aus. Preis, Währung,
 * Abrechnungsmodus und Herkunft bestimmt ausschließlich der Fachservice; die
 * Berechtigung `purchase.tablet` prüft er bei jedem Aufruf (`deny by default`).
 * Jeder Schreibvorgang trägt einen Idempotency-Key. Runden gibt jede Person
 * am eigenen Handy aus (Issue #81); das Terminal zeigt im Zeilenkopf, auf
 * wessen Kosten getrunken wird, und rechts die laufenden Runden. Die Ansicht
 * wird ausschließlich im Browser gerendert.
 */
@Component({
  selector: 'app-tablet',
  imports: [
    StateComponent,
    IconComponent,
    StatusBadgeComponent,
    TallyGridComponent,
    TallyPickerComponent,
    ModalComponent,
    RoundCardComponent,
    KioskStartDialogComponent,
    TranslatePipe,
  ],
  template: `
    <main class="page-shell" [class.terminal-standalone]="standalone()">
      <section class="page-card member-card terminal-card" aria-labelledby="tablet-title">
        @if (standalone()) {
          <div class="terminal-bar">
            <span class="terminal-flag">
              <span class="terminal-dot" aria-hidden="true"></span> {{ 'tablet.terminal.kioskActive' | t }}
            </span>
          </div>
        } @else {
          <span class="eyebrow">{{ 'tablet.header.eyebrow' | t }}</span>
        }
        <h1 id="tablet-title">{{ (standalone() ? 'tablet.header.terminalTitle' : 'tablet.header.title') | t }}</h1>
        @if (!standalone()) {
          <p>{{ 'tablet.header.intro' | t }}</p>
        }
        <button
          type="button"
          class="member-button ghost terminal-toggle"
          [attr.aria-pressed]="standalone()"
          (click)="toggleStandalone()"
        >
          <vereint-icon name="lock" />
          {{ (standalone() ? 'tablet.terminal.leaveKiosk' : 'tablet.terminal.startKiosk') | t }}
        </button>
        @if (!standalone()) {
          <p class="member-hint">{{ 'tablet.terminal.startHint' | t }}</p>
        }
        <app-kiosk-start-dialog
          [open]="kioskStartOpen()"
          (started)="onKioskStarted($event)"
          (closed)="kioskStartOpen.set(false)"
        />

        @if (actionError(); as err) {
          <p class="manage-action-error" role="alert">{{ err }}</p>
        }
        @if (actionInfo(); as info) {
          <p class="manage-action-info" role="status">{{ info }}</p>
        }

        @if (events.isLoading()) {
          <vereint-state
            kind="loading"
            [title]="'common.loading' | t"
            [message]="'tablet.state.eventsLoading' | t"
          />
        } @else if (events.isError()) {
          <vereint-state
            kind="error"
            [title]="'tablet.state.unavailable' | t"
            [message]="events.errorMessage()"
            (retry)="reload()"
          />
        } @else if (events.data(); as list) {
          @if (lockedEvent(); as locked) {
            <div class="kiosk-event-lock" role="status">
              <vereint-icon name="lock" />
              <div>
                <p class="kiosk-event-lock-title">{{ 'tablet.kiosk.lockedTitle' | t: { title: locked.title } }}</p>
                <p class="member-hint">{{ 'tablet.kiosk.lockedHint' | t }}</p>
              </div>
            </div>
          } @else {
          <h2 class="member-subtitle">{{ 'tablet.events.heading' | t: { count: list.length } }}</h2>
          @if (list.length === 0) {
            <vereint-state
              kind="empty"
              [title]="'tablet.events.emptyTitle' | t"
              [message]="'tablet.events.emptyMessage' | t"
            />
          } @else {
            <ul class="member-list">
              @for (event of list; track event.id) {
                <li class="member-list-item board-row">
                  <span class="member-list-title">{{ event.title }}</span>
                  <vereint-status-badge
                    [label]="eventStatusLabel(event.status)"
                    [tone]="'success'"
                  />
                  <button
                    type="button"
                    class="member-button"
                    [class.is-active]="selectedEventId() === event.id"
                    (click)="selectEvent(event.id)"
                  >
                    {{ 'tablet.events.select' | t }}
                  </button>
                </li>
              }
            </ul>
            @if (standalone()) {
              <p class="member-hint">{{ 'tablet.kiosk.chooseHint' | t }}</p>
            }
          }
          }
        }

        @if (selectedEventId()) {
          @if (context.isLoading()) {
            <vereint-state
              kind="loading"
              [title]="'common.loading' | t"
              [message]="'tablet.state.contextLoading' | t"
            />
          } @else if (context.isError()) {
            <p class="manage-action-error" role="alert">{{ context.errorMessage() }}</p>
          } @else if (context.data(); as ctx) {
            @if (board(); as b) {
              @if (b.members.length === 0 || !hasBookableItems(b, ctx)) {
                <vereint-state
                  kind="empty"
                  [title]="'tablet.state.notPossibleTitle' | t"
                  [message]="'tablet.state.notPossibleMessage' | t"
                />
              } @else {
                <div class="terminal-layout">
                  <div class="terminal-main">
                    <p class="tally-hint">{{ 'tablet.board.hint' | t }}</p>
                    <app-tally-grid
                      [columns]="b.columns"
                      [rows]="b.members"
                      [showOther]="otherItems(ctx).length > 0"
                      [disabled]="busy()"
                      [payers]="payers()"
                      [last]="lastBooking()?.cell ?? null"
                      (cellTap)="onCellTap($event)"
                    />

                  </div>

                  <aside class="terminal-side" [attr.aria-label]="'tablet.board.todayTitle' | t">
                    <h2 class="side-title">{{ 'tablet.board.todayTitle' | t }}</h2>
                    <div class="side-stats">
                      <div class="side-stat">
                        <span class="side-label">{{ 'tablet.board.tallies' | t }}</span>
                        <span class="side-value">{{ b.tallyCount }}</span>
                      </div>
                      <div class="side-stat">
                        <span class="side-label">{{ 'tablet.board.revenue' | t }}</span>
                        <span class="side-value is-money">{{ formatMoney(b.revenue + '', b.currency) }}</span>
                      </div>
                    </div>

                    <h3 class="side-subtitle">{{ 'rounds.terminal.title' | t }}</h3>
                    @if (rounds().length === 0) {
                      <p class="side-muted">{{ 'rounds.terminal.none' | t }}</p>
                    } @else {
                      <ul class="side-rounds">
                        @for (round of rounds(); track round.id) {
                          <li class="side-round">
                            <span class="side-round-who">{{ round.sponsorName }}</span>
                            <span class="side-round-what">{{ roundSummary(round) }}</span>
                            <span class="side-round-sum">
                              {{ 'rounds.card.upTo' | t: { amount: formatMoney(round.maxAmount, round.currency) } }}
                            </span>
                          </li>
                        }
                      </ul>
                      <button type="button" class="member-button ghost side-all" (click)="roundsOpen.set(true)">
                        {{ 'rounds.terminal.showAll' | t }}
                      </button>
                    }
                    <p class="side-muted side-hint">{{ 'rounds.terminal.hint' | t }}</p>
                  </aside>
                </div>

                @if (lastBooking(); as last) {
                  <div class="undo-bar" role="status">
                    <vereint-icon name="check" />
                    <span class="undo-text">{{ 'tablet.tally.booked' | t: { label: last.label } }}</span>
                    <button type="button" class="undo-button" [disabled]="busy()" (click)="undoLast()">
                      <vereint-icon name="arrow-left" /> {{ 'tablet.tally.undo' | t }}
                    </button>
                  </div>
                }

                <app-tally-picker
                  [open]="!!picker()"
                  [title]="picker()?.title ?? ''"
                  [subtitle]="picker()?.subtitle ?? ''"
                  [items]="picker()?.items ?? []"
                  (pick)="onPick($event)"
                  (closed)="picker.set(null)"
                />

                <vereint-modal
                  [open]="roundsOpen()"
                  [title]="'rounds.terminal.overviewTitle' | t"
                  [dismissible]="true"
                  (closed)="roundsOpen.set(false)"
                >
                  <p class="rounds-hint">
                    <strong>{{ 'rounds.terminal.displayOnly' | t }}</strong> · {{ 'rounds.terminal.overviewHint' | t }}
                  </p>
                  <div class="rounds-grid">
                    @for (round of rounds(); track round.id) {
                      <app-round-card [round]="round" />
                    }
                  </div>
                </vereint-modal>
              }
            }
          }
        }
      </section>
    </main>
  `,
  styles: [
    `
      .kiosk-event-lock {
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
        margin: 1rem 0;
        padding: 0.75rem 1rem;
        border: 1px solid var(--color-border, #cbd5e1);
        border-radius: 0.75rem;
        background: var(--color-surface-muted, var(--color-surface, #f8fafc));
      }
      .kiosk-event-lock p {
        margin: 0;
      }
      .kiosk-event-lock-title {
        font-weight: 600;
      }
      .board-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.75rem;
        justify-content: space-between;
      }
      .manage-action-error {
        color: var(--color-danger);
        font-weight: 600;
      }
      .manage-action-info {
        color: var(--color-success);
        font-weight: 600;
      }
      .terminal-card {
        max-width: none;
      }
      .terminal-layout {
        display: grid;
        gap: var(--space-3);
        margin: var(--space-2) 0 var(--space-3);
      }
      @media (min-width: 1000px) {
        .terminal-layout {
          grid-template-columns: minmax(0, 1fr) 20rem;
          align-items: start;
        }
      }
      .tally-hint {
        margin: 0 0 var(--space-2);
        color: var(--color-text-muted);
      }
      .terminal-side {
        padding: var(--space-3);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        background: var(--color-surface-raised);
      }
      .side-title {
        margin: 0 0 var(--space-2);
        font-size: 1.15rem;
      }
      .side-stats {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: var(--space-1);
      }
      .side-stat {
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
        padding: var(--space-2);
        border-radius: var(--radius-md);
        background: var(--color-surface-subtle);
      }
      .side-label {
        font-size: 0.75rem;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--color-text-muted);
      }
      .side-value {
        font-size: 1.6rem;
        font-weight: 800;
      }
      .side-value.is-money {
        color: var(--color-brand);
      }
      .undo-bar {
        position: sticky;
        bottom: 0.75rem;
        z-index: 5;
        display: flex;
        align-items: center;
        gap: 0.6rem;
        margin: 0 0 1rem;
        padding: 0.6rem 0.6rem 0.6rem 1rem;
        border-radius: var(--radius-md);
        background: var(--vereint-ink);
        color: var(--color-on-brand);
        box-shadow: var(--vereint-shadow);
      }
      :host-context([data-viewport='mobile']) .undo-bar {
        bottom: calc(var(--shell-bottom-height) + env(safe-area-inset-bottom) + 0.5rem);
      }
      .undo-text {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .undo-button {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        min-height: 3rem;
        padding: 0 1rem;
        border: 1px solid currentColor;
        border-radius: 999px;
        background: transparent;
        color: inherit;
        font: inherit;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
      }
      .side-subtitle {
        margin: var(--space-3) 0 var(--space-1);
        font-size: 1rem;
      }
      .side-muted {
        margin: 0;
        color: var(--color-text-muted);
      }
      .side-hint {
        margin-top: var(--space-2);
        font-size: 0.85rem;
      }
      .side-rounds {
        display: grid;
        gap: var(--space-1);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .side-round {
        display: grid;
        gap: 0.1rem;
        padding: var(--space-2);
        border-radius: var(--radius-md);
        background: var(--color-surface-subtle);
      }
      .side-round-who {
        font-weight: 800;
      }
      .side-round-what {
        color: var(--color-text-muted);
        font-size: 0.9rem;
      }
      .side-round-sum {
        color: var(--color-brand);
        font-weight: 700;
      }
      .side-all {
        margin-top: var(--space-1);
        min-height: 44px;
      }
      .rounds-hint {
        margin: 0 0 var(--space-2);
        color: var(--color-text-muted);
      }
      .rounds-grid {
        display: grid;
        gap: var(--space-2);
      }
      .member-button.ghost {
        background: transparent;
        border: 1px solid var(--color-border-dark);
        color: inherit;
      }
      .member-button.is-active {
        outline: 2px solid var(--color-brand);
      }
      .terminal-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        margin-bottom: 0.75rem;
      }
      .terminal-flag {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        font-weight: 600;
        opacity: 0.85;
      }
      .terminal-dot {
        width: 0.6rem;
        height: 0.6rem;
        border-radius: 50%;
        background: var(--color-brand);
      }
      .terminal-toggle {
        align-self: flex-start;
        min-height: 44px;
      }
    `,
  ],
})
export class TabletComponent implements OnInit, OnDestroy {
  private readonly api = inject(TabletApiService);
  private readonly kiosk = inject(KioskModeService);
  private readonly kioskApi = inject(KioskApiService);
  /** Event, für das gerade die Festlegung am Server läuft (gegen doppelte Anfragen aus dem Timer). */
  private bindingEventId: string | null = null;

  protected readonly events = new AsyncState<TabletEvent[]>();
  protected readonly context = new AsyncState<EventContext>();
  /** Strichliste des gewählten Events; wird nach jeder Buchung neu geladen. */
  protected readonly board = signal<TabletBoard | null>(null);

  protected readonly selectedEventId = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly actionError = signal<string | null>(null);
  protected readonly actionInfo = signal<string | null>(null);

  /** Kiosk-Modus dieses Geräts; bleibt über Neuladen und Neustart erhalten. */
  protected readonly standalone = this.kiosk.active;
  protected readonly kioskStartOpen = signal(false);

  /**
   * Event, auf dem das Gerät im Kiosk-Modus bleibt. Solange es unter den aktiven
   * Events steht, zeigt das Terminal keine Auswahl; ist es vorbei, ist das Gerät
   * wieder frei.
   */
  protected readonly lockedEvent = computed<TabletEvent | null>(() => {
    if (!this.kiosk.active()) return null;
    const id = this.kiosk.eventId();
    if (!id) return null;
    return this.events.data()?.find((event) => event.id === id) ?? null;
  });
  protected readonly picker = signal<PickerState | null>(null);

  /** Auf wessen Kosten je Mitglied getrunken wird; ohne Eintrag die eigene Rechnung. */
  protected readonly payers = computed<Record<string, string>>(() => {
    const result: Record<string, string> = {};
    for (const row of this.board()?.members ?? []) {
      if (row.fundedBy) result[row.memberId] = payerLabel(row.fundedBy);
    }
    return result;
  });

  /** Laufende Runden (nur Anzeige; ausgegeben wird am eigenen Handy). */
  protected readonly rounds = computed<Round[]>(() => this.board()?.rounds ?? []);
  protected readonly roundsOpen = signal(false);
  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Schlüssel für Striche. Bricht eine Buchung ab (z. B. nach einer
   * Zeitüberschreitung), schickt ein erneuter Tipp mit denselben Daten denselben
   * Schlüssel, damit eine schon gespeicherte Buchung nicht doppelt entsteht.
   */
  private readonly purchaseKey = new RetryableIdempotencyKey();
  /** In dieser Sitzung gebuchte Striche, der letzte zuoberst (für Rückgängig). */
  private readonly booked = signal<BookedTally[]>([]);
  /** Letzter erfasster Strich für die Rückgängig-Leiste. */
  protected readonly lastBooking = signal<BookedTally | null>(null);

  protected readonly formatMoney = formatMoney;
  protected readonly eventStatusLabel = eventStatusLabel;

  ngOnInit(): void {
    this.reload();
    // Neue Runden vom Handy und Striche anderer Geräte regelmäßig nachladen.
    if (typeof window !== 'undefined') {
      this.refreshTimer = setInterval(() => {
        if (this.busy()) return;
        this.refreshBoard();
        this.refreshEvents();
      }, BOARD_REFRESH_MS);
    }
  }

  ngOnDestroy(): void {
    this.events.destroy();
    this.context.destroy();
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  protected reload(): void {
    this.events.run(this.api.listEvents(), (list) => this.syncKioskEvent(list));
  }

  /**
   * Wählt ein Event. Im Kiosk-Modus legt der Server das Gerät dabei auf dieses
   * Event fest; solange es aktiv ist, lässt sich kein anderes wählen.
   */
  protected selectEvent(eventId: string): void {
    const sessionId = this.kiosk.active() ? this.kiosk.sessionId() : null;
    if (!sessionId) {
      this.openEvent(eventId);
      return;
    }
    const locked = this.lockedEvent();
    if (locked && locked.id !== eventId) {
      this.actionError.set(translate('tablet.kiosk.lockedError', { title: locked.title }));
      return;
    }
    this.bindKioskEvent(sessionId, eventId, () => {
      if (this.selectedEventId() !== eventId) this.openEvent(eventId);
    });
  }

  /**
   * Hält das Terminal im Kiosk-Modus auf seinem Event: Nach dem Neuöffnen geht
   * es dort weiter. Ist das Event nicht mehr aktiv, ist das Gerät wieder frei;
   * gibt es dann genau ein aktives Event, übernimmt das Terminal es von selbst.
   */
  private syncKioskEvent(list: TabletEvent[]): void {
    if (!this.kiosk.active()) return;
    const locked = this.kiosk.eventId();
    if (locked && list.some((event) => event.id === locked)) {
      if (this.selectedEventId() !== locked) this.selectEvent(locked);
      return;
    }
    if (locked) this.kiosk.rememberEvent(null);
    const selected = this.selectedEventId();
    if (selected && !list.some((event) => event.id === selected)) this.clearEvent();
    if (!this.selectedEventId() && list.length === 1) this.selectEvent(list[0].id);
  }

  private bindKioskEvent(sessionId: string, eventId: string, done: () => void): void {
    if (this.bindingEventId === eventId) return;
    this.bindingEventId = eventId;
    this.kioskApi.selectEvent(sessionId, eventId).subscribe({
      next: (session) => {
        this.bindingEventId = null;
        if (this.kiosk.sessionId() !== sessionId) return;
        this.kiosk.rememberEvent(session.eventId ?? eventId);
        done();
      },
      error: (err: unknown) => {
        this.bindingEventId = null;
        this.actionError.set(describeApiError(err));
        // Ein anderes Event hält das Gerät schon (etwa nach Neustart): dieses übernehmen.
        if (err instanceof ApiError && err.status === 409) {
          this.kioskApi.state(sessionId).subscribe({
            next: (session) => {
              if (session.active && session.eventId && this.kiosk.sessionId() === sessionId) {
                this.kiosk.rememberEvent(session.eventId);
                if (this.selectedEventId() !== session.eventId) this.openEvent(session.eventId);
              }
            },
            error: () => undefined,
          });
        }
      },
    });
  }

  private clearEvent(): void {
    this.selectedEventId.set(null);
    this.roundsOpen.set(false);
    this.picker.set(null);
    this.board.set(null);
    this.booked.set([]);
    this.lastBooking.set(null);
  }

  private openEvent(eventId: string): void {
    this.selectedEventId.set(eventId);
    this.kiosk.rememberEvent(eventId);
    this.roundsOpen.set(false);
    this.picker.set(null);
    this.board.set(null);
    this.booked.set([]);
    this.lastBooking.set(null);
    this.actionError.set(null);
    this.actionInfo.set(null);
    this.context.run(
      forkJoin({
        members: this.api.listMembers(eventId),
        drinks: this.api.listDrinks(eventId),
        food: this.api.listFood(eventId),
        board: this.api.loadBoard(eventId),
      }),
      (data) => this.board.set(data.board),
    );
  }

  /**
   * Öffnet den Start-Dialog, in dem das Gerät seine PIN vergibt, oder fragt zum
   * Verlassen die PIN ab. Event- und Strichlisten-Zustand bleiben beim
   * Umschalten erhalten.
   */
  protected toggleStandalone(): void {
    if (this.kiosk.active()) {
      this.kiosk.requestUnlock();
      return;
    }
    this.actionError.set(null);
    this.kioskStartOpen.set(true);
  }

  protected onKioskStarted(session: KioskSession): void {
    this.kioskStartOpen.set(false);
    this.kiosk.activate(session.id, null);
    // Das schon gewählte Event wird das Event des Geräts; ohne Wahl gilt die Regel aus syncKioskEvent.
    const selected = this.selectedEventId();
    if (selected) {
      this.bindKioskEvent(session.id, selected, () => undefined);
    } else {
      this.syncKioskEvent(this.events.data() ?? []);
    }
  }

  /** Getränke ohne Kategorie und Speisen: Spalte „Sonstiges“. */
  protected otherItems(ctx: EventContext): TallyPickItem[] {
    const drinks = ctx.drinks
      .filter((drink) => !drink.tallyCategoryId)
      .map<TallyPickItem>((drink) => ({
        kind: 'drink',
        id: drink.id,
        name: drink.drinkName,
        price: String(drink.effectivePrice ?? drink.price),
        currency: drink.currency,
        stock: drink.stock,
      }));
    const food = ctx.food.map<TallyPickItem>((item) => ({
      kind: 'food',
      id: item.id,
      name: item.foodName,
      price: String(item.effectivePrice),
      currency: item.currency,
    }));
    return [...drinks, ...food];
  }

  /** Buchbar ist das Terminal, sobald eine Spalte ein Getränk hat oder „Sonstiges“ etwas anbietet. */
  protected hasBookableItems(board: TabletBoard, ctx: EventContext): boolean {
    return board.columns.some((column) => column.drinks.length > 0) || this.otherItems(ctx).length > 0;
  }

  /**
   * Tipp in ein Feld: Liegt in der Kategorie genau ein Getränk des Events,
   * wird es sofort gebucht; bei mehreren öffnet sich die Auswahl, damit die
   * Statistik das richtige Getränk zählt. „Sonstiges“ öffnet die Auswahl der
   * Getränke ohne Kategorie und der Speisen.
   */
  protected onCellTap(cell: TallyCell): void {
    const ctx = this.context.data();
    const board = this.board();
    if (!ctx || !board) return;
    const member = board.members.find((m) => m.memberId === cell.memberId);
    const memberName = member?.displayName ?? translate('tablet.fallback.member');
    this.actionError.set(null);

    if (cell.categoryId) {
      const column = board.columns.find((c) => c.categoryId === cell.categoryId);
      if (!column) return;
      const items = column.drinks.map<TallyPickItem>((drink) => ({
        kind: 'drink',
        id: drink.eventDrinkId,
        name: drink.drinkName,
        price: String(column.price),
        currency: column.currency,
        stock: drink.stock,
      }));
      if (items.length === 0) {
        this.actionError.set(translate('tablet.messages.noDrinksInCategory', { name: column.name }));
        return;
      }
      if (items.every(isSoldOut)) {
        this.actionError.set(translate('tablet.messages.soldOut', { name: items.length === 1 ? items[0].name : column.name }));
        return;
      }
      if (items.length === 1) {
        this.book(cell, items[0]);
        return;
      }
      this.picker.set({
        cell,
        title: translate('tablet.picker.categoryTitle', { name: column.name }),
        subtitle: translate('tablet.picker.forMember', { name: memberName }),
        items,
      });
      return;
    }

    const items = this.otherItems(ctx);
    if (items.length === 1 && isSoldOut(items[0])) {
      this.actionError.set(translate('tablet.messages.soldOut', { name: items[0].name }));
      return;
    }
    if (items.length === 1) {
      this.book(cell, items[0]);
      return;
    }
    this.picker.set({
      cell,
      title: translate('tablet.picker.otherTitle'),
      subtitle: translate('tablet.picker.forMember', { name: memberName }),
      items,
    });
  }

  protected onPick(item: TallyPickItem): void {
    const state = this.picker();
    this.picker.set(null);
    if (state) this.book(state.cell, item);
  }

  /** Zählt den Strich sofort im Feld; der Server bestätigt oder es wird zurückgenommen. */
  private adjustCount(cell: TallyCell, delta: number): void {
    this.board.update((board) => {
      if (!board) return board;
      const members = board.members.map((row) => {
        if (row.memberId !== cell.memberId) return row;
        if (!cell.categoryId) return { ...row, otherCount: Math.max(0, row.otherCount + delta) };
        const current = row.counts?.[cell.categoryId] ?? 0;
        return { ...row, counts: { ...row.counts, [cell.categoryId]: Math.max(0, current + delta) } };
      });
      return { ...board, members, tallyCount: Math.max(0, board.tallyCount + delta) };
    });
  }

  /** Bucht genau einen Strich (Idempotency-Key, Wiederholung nach Abbruch mit gleichem Schlüssel). */
  private book(cell: TallyCell, item: TallyPickItem): void {
    const eventId = this.selectedEventId();
    if (!eventId) return;
    const member =
      this.board()?.members.find((m) => m.memberId === cell.memberId)?.displayName ?? translate('tablet.fallback.member');
    const column = cell.categoryId
      ? this.board()?.columns.find((c) => c.categoryId === cell.categoryId)?.name
      : null;
    const label = column ? `${member} · ${column} (${item.name})` : `${member} · ${item.name}`;
    const payload = {
      memberId: cell.memberId,
      eventDrinkId: item.kind === 'drink' ? item.id : undefined,
      eventFoodId: item.kind === 'food' ? item.id : undefined,
    };
    const keyData = { eventId, ...payload };
    const key = this.purchaseKey.for(keyData);
    this.adjustCount(cell, 1);
    this.busy.set(true);
    this.actionInfo.set(null);
    this.api.recordPurchase(eventId, payload, key).subscribe({
      next: (entry: LedgerEntry) => {
        this.busy.set(false);
        this.purchaseKey.reset();
        if (entry?.id && this.booked().some((b) => b.entryId === entry.id)) {
          // Der Server hat eine schon gezählte Buchung als Wiederholung geliefert.
          this.adjustCount(cell, -1);
          return;
        }
        if (entry?.id) {
          const booking: BookedTally = { entryId: entry.id, cell, label };
          this.booked.update((list) => [booking, ...list]);
          this.lastBooking.set(booking);
        }
        this.refreshBoard();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.purchaseKey.failed(keyData, key);
        this.adjustCount(cell, -1);
        this.actionError.set(describeApiError(error));
      },
    });
  }

  /**
   * Rückgängig-Leiste: nimmt den zuletzt erfassten Strich zurück. Der Server
   * bucht eine Gegenbuchung (nur eigene Striche dieses Terminals, 10 Minuten).
   */
  protected undoLast(): void {
    const eventId = this.selectedEventId();
    const last = this.lastBooking();
    if (!eventId || !last) {
      this.actionError.set(translate('tablet.messages.undoNotPossible'));
      return;
    }
    this.adjustCount(last.cell, -1);
    this.busy.set(true);
    this.actionError.set(null);
    this.actionInfo.set(null);
    this.api.undoPurchase(eventId, last.entryId, newIdempotencyKey()).subscribe({
      next: () => {
        this.busy.set(false);
        const rest = this.booked().filter((b) => b.entryId !== last.entryId);
        this.booked.set(rest);
        this.lastBooking.set(rest[0] ?? null);
        this.actionInfo.set(translate('tablet.messages.undone'));
        this.refreshBoard();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.adjustCount(last.cell, 1);
        this.actionError.set(describeApiError(error));
      },
    });
  }

  /** Lädt Striche und Umsatz still nach; Fehler lassen die bisherige Anzeige stehen. */
  /**
   * Liste der aktiven Events still nachladen: Events gehen zur Startzeit von
   * selbst auf aktiv und sollen am offenen Terminal ohne Neuladen erscheinen.
   */
  private refreshEvents(): void {
    if (!this.events.isSuccess()) return;
    this.api.listEvents().subscribe({
      next: (list) => {
        this.events.data.set(list);
        this.syncKioskEvent(list);
      },
      error: () => undefined,
    });
  }

  private refreshBoard(): void {
    const eventId = this.selectedEventId();
    if (!eventId) return;
    this.api.loadBoard(eventId).subscribe({
      next: (board) => {
        if (this.selectedEventId() === eventId) this.board.set(board);
      },
      error: () => undefined,
    });
  }

  /** Kurzform einer Runde in der Spalte „Heute an der Theke“. */
  protected roundSummary(round: Round): string {
    return translate('rounds.terminal.summary', {
      what: describeRound(round),
      redeemed: round.invitees.filter((person) => person.redeemed).length,
      total: round.invitees.length,
      validity: validityText(round),
    });
  }
}
