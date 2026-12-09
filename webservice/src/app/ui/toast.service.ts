import { Injectable, signal } from '@angular/core';
import { ApiError } from '../api/api-client.service';
import { translate } from '../i18n';
import { apiErrorText } from '../stammtisch/stammtisch-api.service';

/** Art der Rückmeldung: gespeichert oder fehlgeschlagen. */
export type ToastKind = 'success' | 'error';

export interface Toast {
  readonly id: number;
  readonly kind: ToastKind;
  readonly text: string;
}

/** Anzeigedauer in Millisekunden; Fehler bleiben länger stehen. */
const DURATION: Record<ToastKind, number> = { success: 3500, error: 7000 };
/** Höchstens so viele Meldungen gleichzeitig, die älteste fällt heraus. */
const MAX_VISIBLE = 3;

/**
 * App-weite Rückmeldung nach dem Speichern („Gespeichert“ / „Speichern
 * fehlgeschlagen: …“).
 *
 * Die Meldungen erscheinen unabhängig von der Scrollposition unten am Rand
 * (mobil über der Navigationsleiste) und verschwinden von selbst. Seiten rufen
 * `saved()` im `next`- und `failed()` im `error`-Zweig ihrer Speicheraktion auf.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly items = signal<readonly Toast[]>([]);

  /** Aktuell sichtbare Meldungen, älteste zuerst. */
  readonly toasts = this.items.asReadonly();

  /** Erfolg; ohne Text erscheint „Gespeichert“. `key` ist ein i18n-Schlüssel. */
  saved(key = 'toast.saved', params?: Record<string, string | number>): void {
    this.show('success', translate(key, params));
  }

  /**
   * Fehler; der Text des Fachservice wird an „Speichern fehlgeschlagen“
   * angehängt, damit klar ist, dass nichts übernommen wurde.
   */
  failed(error: unknown, key = 'toast.failed'): void {
    const reason = error instanceof ApiError || !(error instanceof Error) ? apiErrorText(error) : error.message;
    this.show('error', `${translate(key)}: ${reason}`);
  }

  show(kind: ToastKind, text: string): void {
    const toast: Toast = { id: this.nextId++, kind, text };
    const visible = [...this.items(), toast];
    for (const dropped of visible.slice(0, Math.max(0, visible.length - MAX_VISIBLE))) {
      this.clearTimer(dropped.id);
    }
    this.items.set(visible.slice(-MAX_VISIBLE));
    if (typeof setTimeout === 'function') {
      this.timers.set(
        toast.id,
        setTimeout(() => this.dismiss(toast.id), DURATION[kind]),
      );
    }
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.items.update((list) => list.filter((toast) => toast.id !== id));
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(id);
  }
}
