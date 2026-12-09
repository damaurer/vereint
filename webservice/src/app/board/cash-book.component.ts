import { Component, OnDestroy, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { describeApiError } from '../api/api-client.service';
import { RetryableIdempotencyKey } from '../api/idempotency';
import type { CashBook, CashBookDirection, CashBookEntry } from '../api/api.types';
import { AsyncState } from '../member/async-state';
import { formatDateTime, formatMoney } from '../member/member-format';
import { StatCardComponent, StatusBadgeComponent } from '../ui';
import { StateComponent } from '../ui/state.component';
import { TranslatePipe } from '../i18n';
import { translate } from '../i18n/i18n.service';
import { BoardApiService } from './board-api.service';

/** So viele Kassenbuchungen zeigt die Liste, bis „Alle anzeigen“ gewählt wird. */
const SHORT_LIST = 10;

/**
 * Kassenstand der Gruppe im Bereich „Kasse & Finanzen“.
 *
 * Zeigt das Bargeld in der Kasse, das offene Guthaben der Mitglieder und den
 * Gewinn (Kassenstand minus Guthaben), dazu das Kassenbuch. Der Vorstand
 * bucht Geld mit Grund zu oder ab (z. B. Getränkeeinkauf, Spende,
 * Anfangsbestand) und storniert Fehlbuchungen. Gerechnet wird ausschließlich
 * im Fachservice (`GET /ledger/cash`). [refresh] erhöht die Kassenseite nach
 * jeder Guthabenbuchung, damit der Kassenstand mitzieht.
 */
@Component({
  selector: 'app-board-cash-book',
  imports: [FormsModule, StatCardComponent, StatusBadgeComponent, StateComponent, TranslatePipe],
  template: `
    <section class="cash-book" aria-labelledby="cash-book-title">
      <h2 id="cash-book-title" class="member-subtitle">{{ 'board.treasury.cash.title' | t }}</h2>

      @if (state.isLoading() && !state.data()) {
        <vereint-state kind="loading" [title]="'common.loading' | t" [message]="'board.treasury.cash.loading' | t" />
      } @else if (state.isError() && !state.data()) {
        <vereint-state
          kind="error"
          [title]="'board.treasury.unavailable' | t"
          [message]="state.errorMessage()"
          (retry)="load()"
        />
      } @else if (state.data(); as book) {
        <div class="cash-stats">
          <vereint-stat-card
            class="cash-stat-main"
            [class.cash-negative]="isNegative(book.cashBalance)"
            [label]="'board.treasury.cash.balance' | t"
            [value]="money(book.cashBalance, book.currency)"
            [hint]="'board.treasury.cash.balanceHint' | t"
          />
          <vereint-stat-card
            [label]="'board.treasury.cash.memberCredit' | t"
            [value]="money(book.memberCredit, book.currency)"
            [hint]="'board.treasury.cash.memberCreditHint' | t"
          />
          <vereint-stat-card
            [class.cash-negative]="isNegative(book.profit)"
            [label]="'board.treasury.cash.profit' | t"
            [value]="money(book.profit, book.currency)"
            [hint]="'board.treasury.cash.profitHint' | t"
          />
        </div>

        <details class="cash-breakdown">
          <summary>{{ 'board.treasury.cash.breakdown' | t }}</summary>
          <dl>
            <dt>{{ 'board.treasury.cash.memberDeposits' | t }}</dt>
            <dd>{{ money(book.memberDeposits, book.currency) }}</dd>
            @if (!isZero(book.salesWithoutCredit)) {
              <dt>{{ 'board.treasury.cash.salesWithoutCredit' | t }}</dt>
              <dd>{{ money(book.salesWithoutCredit, book.currency) }}</dd>
            }
            <dt>{{ 'board.treasury.cash.manualDeposits' | t }}</dt>
            <dd>+ {{ money(book.manualDeposits, book.currency) }}</dd>
            <dt>{{ 'board.treasury.cash.manualWithdrawals' | t }}</dt>
            <dd>− {{ money(book.manualWithdrawals, book.currency) }}</dd>
            <dt class="cash-breakdown-total">{{ 'board.treasury.cash.balance' | t }}</dt>
            <dd class="cash-breakdown-total">{{ money(book.cashBalance, book.currency) }}</dd>
          </dl>
          <p class="member-muted">{{ 'board.treasury.cash.explanation' | t }}</p>
        </details>

        <form class="cash-form" (ngSubmit)="submit()">
          <h3 class="cash-form-title">{{ 'board.treasury.cash.formTitle' | t }}</h3>
          <div class="cash-direction" role="radiogroup" [attr.aria-label]="'board.treasury.cash.direction' | t">
            <label [class.cash-direction-active]="form.direction === 'deposit'">
              <input type="radio" name="cashDirection" value="deposit" [(ngModel)]="form.direction" />
              {{ 'board.treasury.cash.deposit' | t }}
            </label>
            <label [class.cash-direction-active]="form.direction === 'withdrawal'">
              <input type="radio" name="cashDirection" value="withdrawal" [(ngModel)]="form.direction" />
              {{ 'board.treasury.cash.withdrawal' | t }}
            </label>
          </div>
          <div class="cash-form-fields">
            <label class="cash-field cash-field-amount">
              <span>{{ 'board.treasury.booking.amount' | t }}</span>
              <input name="cashAmount" [(ngModel)]="form.amount" inputmode="decimal" autocomplete="off" required />
            </label>
            <label class="cash-field">
              <span>{{ 'board.treasury.cash.reason' | t }}</span>
              <input
                name="cashReason"
                [(ngModel)]="form.reason"
                maxlength="255"
                required
                [placeholder]="'board.treasury.cash.reasonPlaceholder' | t"
              />
            </label>
          </div>
          @if (error(); as err) {
            <p class="manage-action-error" role="alert">{{ err }}</p>
          }
          @if (info(); as msg) {
            <p class="manage-action-info" role="status">{{ msg }}</p>
          }
          <button type="submit" class="member-button" [disabled]="busy() || !canSubmit()">
            {{ (form.direction === 'deposit' ? 'board.treasury.cash.bookDeposit' : 'board.treasury.cash.bookWithdrawal') | t }}
          </button>
        </form>

        <h3 class="member-subtitle">{{ 'board.treasury.cash.entriesHeading' | t: { count: book.entries.length } }}</h3>
        @if (book.entries.length === 0) {
          <p class="member-muted">{{ 'board.treasury.cash.noEntries' | t }}</p>
        } @else {
          <ul class="member-list cash-entries">
            @for (entry of visibleEntries(); track entry.id) {
              <li class="member-list-item cash-entry">
                <span class="cash-entry-head">
                  <span class="member-list-title">{{ entry.reason }}</span>
                  <span class="member-list-meta">
                    {{ formatDateTime(entry.createdAt) }} · {{ entry.actorDisplayName }}
                  </span>
                </span>
                <span class="cash-entry-amount" [class.member-amount-negative]="entry.direction === 'withdrawal'">
                  {{ entry.direction === 'withdrawal' ? '−' : '+' }} {{ money(entry.amount, entry.currency) }}
                </span>
                @if (entry.reversed) {
                  <vereint-status-badge [label]="'board.treasury.cash.reversed' | t" tone="neutral" />
                } @else if (entry.reversesEntryId) {
                  <vereint-status-badge [label]="'board.treasury.cash.reversal' | t" tone="neutral" />
                } @else if (confirming() === entry.id) {
                  <span class="cash-entry-confirm">
                    <button
                      type="button"
                      class="member-button member-button-danger"
                      [disabled]="busy()"
                      (click)="reverse(entry)"
                    >
                      {{ 'board.treasury.cash.reverseConfirm' | t }}
                    </button>
                    <button type="button" class="member-button member-button-secondary" (click)="confirming.set(null)">
                      {{ 'common.cancel' | t }}
                    </button>
                  </span>
                } @else {
                  <button
                    type="button"
                    class="member-button member-button-secondary"
                    [attr.aria-label]="'board.treasury.cash.reverseAria' | t: { reason: entry.reason }"
                    (click)="confirming.set(entry.id)"
                  >
                    {{ 'board.treasury.cash.reverse' | t }}
                  </button>
                }
              </li>
            }
          </ul>
          @if (book.entries.length > shortList && !showAll()) {
            <button type="button" class="member-button member-button-secondary cash-more" (click)="showAll.set(true)">
              {{ 'board.treasury.cash.showAll' | t: { count: book.entries.length } }}
            </button>
          }
        }
      }
    </section>
  `,
  styles: [
    `
      .cash-book {
        margin: 0 0 var(--space-4);
      }
      .cash-stats {
        display: grid;
        gap: var(--space-2);
        grid-template-columns: repeat(3, minmax(0, 1fr));
        margin: 0 0 var(--space-2);
      }
      .cash-negative {
        --stat-value-color: var(--color-danger);
        color: var(--color-danger);
      }
      .cash-breakdown {
        margin: 0 0 var(--space-3);
        padding: 0.6rem 0.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        background-color: var(--color-surface);
        font-size: 0.9rem;
      }
      .cash-breakdown summary {
        cursor: pointer;
        font-weight: 600;
      }
      .cash-breakdown dl {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 0.3rem var(--space-3);
        margin: var(--space-2) 0;
      }
      .cash-breakdown dd {
        margin: 0;
        text-align: right;
        font-variant-numeric: tabular-nums;
      }
      .cash-breakdown-total {
        padding-top: 0.3rem;
        border-top: 1px solid var(--color-border);
        font-weight: 700;
      }
      .cash-form {
        display: grid;
        gap: var(--space-2);
        margin: 0 0 var(--space-3);
        padding: var(--space-3);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        background-color: var(--color-surface);
      }
      .cash-form-title {
        margin: 0;
        font-size: 1rem;
      }
      .cash-direction {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: var(--space-2);
      }
      .cash-direction label {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.4rem;
        min-height: 2.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        background-color: var(--color-surface-raised);
        cursor: pointer;
        font-weight: 600;
      }
      .cash-direction input {
        position: absolute;
        opacity: 0;
        pointer-events: none;
      }
      .cash-direction label:focus-within {
        outline: 2px solid var(--color-brand);
        outline-offset: 2px;
      }
      .cash-direction-active {
        border-color: var(--color-brand) !important;
        background-color: var(--color-brand-soft) !important;
      }
      .cash-form-fields {
        display: grid;
        gap: var(--space-2);
        grid-template-columns: minmax(6rem, 10rem) minmax(0, 1fr);
      }
      .cash-field {
        display: grid;
        gap: 0.25rem;
        font-size: 0.85rem;
      }
      .cash-field input {
        box-sizing: border-box;
        width: 100%;
        min-width: 0;
        min-height: 2.75rem;
        padding: 0.5rem 0.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        background-color: var(--color-surface-raised);
        color: inherit;
        font: inherit;
      }
      .cash-entry {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        align-items: center;
        gap: var(--space-2);
      }
      .cash-entry-head {
        display: grid;
        min-width: 0;
      }
      .cash-entry-head .member-list-title {
        overflow-wrap: anywhere;
      }
      .cash-entry-amount {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .cash-entry-confirm {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
        justify-content: flex-end;
      }
      .cash-more {
        margin-top: var(--space-2);
      }
      @media (max-width: 36rem) {
        .cash-stats {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .cash-stats > :first-child {
          grid-column: 1 / -1;
        }
        .cash-form-fields {
          grid-template-columns: minmax(0, 1fr);
        }
        .cash-entry {
          grid-template-columns: minmax(0, 1fr) auto;
        }
        .cash-entry > :nth-child(3) {
          grid-column: 1 / -1;
          justify-self: end;
        }
      }
    `,
  ],
})
export class CashBookComponent implements OnDestroy {
  private readonly api = inject(BoardApiService);

  /** Wird nach jeder Guthabenbuchung der Kassenseite erhöht und lädt den Kassenstand neu. */
  readonly refresh = input(0);

  protected readonly state = new AsyncState<CashBook>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly info = signal<string | null>(null);
  protected readonly showAll = signal(false);
  /** Buchung, deren Storno gerade bestätigt werden soll. */
  protected readonly confirming = signal<string | null>(null);
  protected readonly shortList = SHORT_LIST;

  protected form: { direction: CashBookDirection; amount: string; reason: string } = {
    direction: 'deposit',
    amount: '',
    reason: '',
  };

  private readonly bookKey = new RetryableIdempotencyKey();
  private readonly reverseKey = new RetryableIdempotencyKey();

  protected readonly formatDateTime = formatDateTime;

  protected readonly visibleEntries = computed(() => {
    const entries = this.state.data()?.entries ?? [];
    return this.showAll() ? entries : entries.slice(0, SHORT_LIST);
  });

  constructor() {
    effect(() => {
      const token = this.refresh();
      untracked(() => (token === 0 ? this.load() : this.reloadQuietly()));
    });
  }

  ngOnDestroy(): void {
    this.state.destroy();
  }

  protected load(): void {
    this.state.run(this.api.getCashBook());
  }

  protected money(amount: string, currency: string): string {
    return formatMoney(amount, currency).replace('-', '−');
  }

  protected isNegative(amount: string): boolean {
    return Number(amount) < 0;
  }

  protected isZero(amount: string): boolean {
    return Number(amount) === 0;
  }

  protected canSubmit(): boolean {
    return normalizeAmount(this.form.amount) !== null && this.form.reason.trim().length > 0;
  }

  protected submit(): void {
    const amount = normalizeAmount(this.form.amount);
    const reason = this.form.reason.trim();
    if (!amount) {
      this.error.set(translate('board.treasury.cash.amountInvalid'));
      return;
    }
    if (!reason) return;
    const payload = { direction: this.form.direction, amount, reason };
    const key = this.bookKey.for(payload);
    const doneKey =
      payload.direction === 'deposit' ? 'board.treasury.cash.depositDone' : 'board.treasury.cash.withdrawalDone';
    this.start();
    this.api.bookCash(payload, key).subscribe({
      next: () => {
        this.bookKey.reset();
        this.form = { direction: this.form.direction, amount: '', reason: '' };
        this.finish(translate(doneKey));
      },
      error: (err: unknown) => {
        this.bookKey.failed(payload, key);
        this.fail(err);
      },
    });
  }

  protected reverse(entry: CashBookEntry): void {
    const key = this.reverseKey.for(entry.id);
    this.start();
    this.api.reverseCash(entry.id, key).subscribe({
      next: () => {
        this.reverseKey.reset();
        this.confirming.set(null);
        this.finish(translate('board.treasury.cash.reverseDone'));
      },
      error: (err: unknown) => {
        this.reverseKey.failed(entry.id, key);
        this.fail(err);
      },
    });
  }

  private start(): void {
    this.busy.set(true);
    this.error.set(null);
    this.info.set(null);
  }

  private finish(message: string): void {
    this.busy.set(false);
    this.info.set(message);
    this.reloadQuietly();
  }

  private fail(err: unknown): void {
    this.busy.set(false);
    this.error.set(describeApiError(err));
  }

  /** Lädt ohne Ladezustand neu, damit die Ansicht nicht springt. */
  private reloadQuietly(): void {
    this.api.getCashBook().subscribe({
      next: (book) => {
        this.state.data.set(book);
        this.state.status.set('success');
      },
      error: () => undefined,
    });
  }
}

/**
 * Betrag aus der Eingabe („12,50“, „12.5“, „1.234,50“) als Dezimalzeichenkette
 * mit Punkt; `null`, wenn er nicht positiv ist oder mehr als zwei
 * Nachkommastellen hat.
 */
export function normalizeAmount(raw: string): string | null {
  let value = raw.trim().replace(/\s|€/g, '');
  if (!value) return null;
  if (value.includes(',')) value = value.replace(/\./g, '').replace(',', '.');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(value)) return null;
  return Number(value) > 0 ? value : null;
}
