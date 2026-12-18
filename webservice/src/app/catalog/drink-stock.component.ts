import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CatalogApiService, type DrinkSummaryDto } from './catalog-api.service';
import { AsyncState } from '../member/async-state';
import { describeApiError } from '../api/api-client.service';
import { StateComponent } from '../ui/state.component';
import { TranslatePipe } from '../i18n';
import { translate } from '../i18n/i18n.service';
import { ToastService } from '../ui/toast.service';

/**
 * Getränkebestand der Gruppe: Der Vorstand trägt ein, wie viele Flaschen eines
 * Getränks noch da sind. Jede Buchung zieht eine ab, jede Rücknahme legt sie
 * zurück; bei 0 ist das Getränk ausverkauft. Ein leeres Feld heißt „nicht
 * zählen“ (unbegrenzt). Berechtigung (`catalog.approve`) prüft der Fachservice.
 */
@Component({
  selector: 'app-drink-stock',
  imports: [StateComponent, TranslatePipe],
  template: `
    <main class="page-shell">
      <section class="page-card member-card" aria-labelledby="stock-title">
        <span class="eyebrow">{{ 'catalog.stock.eyebrow' | t }}</span>
        <h1 id="stock-title">{{ 'catalog.stock.title' | t }}</h1>
        <p class="stock-info">{{ 'catalog.stock.intro' | t }}</p>

        @if (error(); as err) {
          <p class="stock-error" role="alert">{{ err }}</p>
        }

        @if (load.isLoading()) {
          <vereint-state kind="loading" [title]="'common.loading' | t" />
        } @else if (load.isError()) {
          <vereint-state kind="error" [title]="'catalog.stock.loadError' | t" [message]="load.errorMessage()" (retry)="reload()" />
        } @else if (drinks().length === 0) {
          <vereint-state kind="empty" [title]="'catalog.stock.empty' | t" />
        } @else {
          <label class="form-field stock-search">
            <span>{{ 'catalog.stock.search' | t }}</span>
            <input type="search" autocomplete="off" [value]="query()" (input)="query.set($any($event.target).value)" />
          </label>
          <ul class="stock-list">
            @for (drink of filtered(); track drink.id) {
              <li class="stock-row" [class.is-out]="drink.stock === 0">
                <div class="stock-name">
                  <strong>{{ drink.name }}</strong>
                  <span class="stock-state">
                    @if (drink.stock === null || drink.stock === undefined) {
                      {{ 'catalog.stock.unlimited' | t }}
                    } @else if (drink.stock === 0) {
                      {{ 'catalog.stock.soldOut' | t }}
                    } @else {
                      {{ 'catalog.stock.left' | t: { count: drink.stock } }}
                    }
                  </span>
                </div>
                <form class="stock-form" (submit)="save($event, drink, quantityInput.value)">
                  <input
                    #quantityInput
                    type="number"
                    inputmode="numeric"
                    min="0"
                    step="1"
                    [attr.aria-label]="'catalog.stock.quantity' | t"
                    [placeholder]="'catalog.stock.unlimited' | t"
                    [value]="drink.stock ?? ''"
                  />
                  <button type="submit" class="btn-secondary-sm" [disabled]="busy()">{{ 'catalog.stock.save' | t }}</button>
                  @if (drink.stock !== null && drink.stock !== undefined) {
                    <button type="button" class="btn-secondary-sm" [disabled]="busy()" (click)="apply(drink, null)">
                      {{ 'catalog.stock.stopCounting' | t }}
                    </button>
                  }
                </form>
              </li>
            } @empty {
              <li class="stock-muted">{{ 'catalog.stock.noMatch' | t }}</li>
            }
          </ul>
        }
      </section>
    </main>
  `,
  styles: [
    `
      /* Formularfelder und kleine Knöpfe; die globalen Styles kennen diese Klassen nicht. */
      .form-field {
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
        font-size: 0.9rem;
        font-weight: 600;
      }
      .form-field input,
      .form-field select,
      .stock-form input {
        box-sizing: border-box;
        min-height: var(--vereint-control-height);
        padding: 0.5rem 0.75rem;
        border: 1px solid var(--color-border);
        border-radius: var(--vereint-control-radius);
        background-color: var(--color-surface-raised);
        color: var(--color-text);
        font: inherit;
        font-weight: normal;
      }
      .btn-secondary-sm {
        min-height: 2.25rem;
        padding: 0.4rem 0.8rem;
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        background-color: var(--color-surface-subtle);
        color: var(--color-text);
        font: inherit;
        font-size: 0.85rem;
        font-weight: 600;
        cursor: pointer;
      }
      .btn-secondary-sm:hover:not(:disabled) {
        border-color: var(--color-border-dark);
      }
      .btn-secondary-sm:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .stock-info {
        padding: var(--space-2) var(--space-3);
        border-radius: var(--radius-md);
        background: var(--color-brand-soft);
        color: var(--color-text);
      }
      .stock-error {
        color: var(--color-danger);
        font-weight: 600;
      }
      .stock-search {
        margin-bottom: var(--space-2);
      }
      .stock-list {
        display: grid;
        gap: var(--space-1);
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .stock-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        padding: var(--space-2) var(--space-3);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        background: var(--color-surface-raised);
      }
      .stock-name {
        display: flex;
        flex-direction: column;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .stock-state {
        font-size: 0.9rem;
        color: var(--color-text-muted);
      }
      .stock-row.is-out .stock-state {
        color: var(--color-danger);
        font-weight: 600;
      }
      .stock-form {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1);
      }
      .stock-form input {
        width: 7rem;
        min-height: var(--vereint-control-height);
        text-align: right;
        font-weight: 700;
      }
      .stock-muted {
        color: var(--color-text-muted);
      }
    `,
  ],
})
export class DrinkStockComponent implements OnInit, OnDestroy {
  private readonly api = inject(CatalogApiService);
  private readonly toast = inject(ToastService);

  protected readonly load = new AsyncState<DrinkSummaryDto[]>();
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly query = signal('');

  /** Freigegebene Getränke im Sortiment, alphabetisch. */
  protected readonly drinks = computed(() =>
    (this.load.data() ?? [])
      .filter((d) => d.status === 'approved' && d.active)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (!q) return this.drinks();
    return this.drinks().filter((d) => d.name.toLowerCase().includes(q) || (d.category ?? '').toLowerCase().includes(q));
  });

  ngOnInit(): void {
    this.reload();
  }

  ngOnDestroy(): void {
    this.load.destroy();
  }

  protected reload(): void {
    this.load.run(this.api.listDrinks());
  }

  protected save(event: Event, drink: DrinkSummaryDto, raw: string): void {
    event.preventDefault();
    const value = raw.trim();
    if (value === '') {
      this.apply(drink, null);
      return;
    }
    const quantity = Number(value);
    if (!Number.isInteger(quantity) || quantity < 0) {
      this.error.set(translate('catalog.stock.invalid'));
      return;
    }
    this.apply(drink, quantity);
  }

  protected apply(drink: DrinkSummaryDto, quantity: number | null): void {
    this.busy.set(true);
    this.error.set(null);
    this.api.setStock(drink.id, quantity).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.saved('catalog.stock.saved', { name: drink.name });
        this.reload();
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.toast.failed(err);
        this.error.set(describeApiError(err));
      },
    });
  }
}
