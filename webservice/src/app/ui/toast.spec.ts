import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/api-client.service';
import { ToastHostComponent } from './toast-host.component';
import { ToastService } from './toast.service';

/** Rückmeldung nach dem Speichern: Erfolg und Fehler als Toast. */
describe('ToastService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows "Gespeichert" and hides it again after a few seconds', () => {
    const toast = TestBed.inject(ToastService);
    toast.saved();
    expect(toast.toasts()).toEqual([{ id: 1, kind: 'success', text: 'Gespeichert' }]);
    vi.advanceTimersByTime(4000);
    expect(toast.toasts()).toEqual([]);
  });

  it('prefixes the server reason with "Speichern fehlgeschlagen"', () => {
    const toast = TestBed.inject(ToastService);
    toast.failed(new ApiError(400, 'name_taken', 'Der Name ist schon vergeben.'));
    expect(toast.toasts()[0]).toMatchObject({
      kind: 'error',
      text: 'Speichern fehlgeschlagen: Der Name ist schon vergeben.',
    });
    vi.advanceTimersByTime(4000);
    expect(toast.toasts()).toHaveLength(1);
  });

  it('keeps at most three messages', () => {
    const toast = TestBed.inject(ToastService);
    for (let i = 0; i < 5; i++) toast.show('success', `M${i}`);
    expect(toast.toasts().map((t) => t.text)).toEqual(['M2', 'M3', 'M4']);
  });

  it('renders the messages and closes one on click', () => {
    const fixture = TestBed.createComponent(ToastHostComponent);
    const toast = TestBed.inject(ToastService);
    toast.saved();
    toast.failed(new ApiError(0, 'network_error', ''));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="toast-success"]')?.getAttribute('role')).toBe('status');
    expect(root.querySelector('[data-testid="toast-error"]')?.getAttribute('role')).toBe('alert');
    (root.querySelector('.ui-toast-close') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelectorAll('.ui-toast')).toHaveLength(1);
  });
});
