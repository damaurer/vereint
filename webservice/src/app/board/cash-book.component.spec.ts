import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ApiError } from '../api/api-client.service';
import type { CashBook, CashBookEntry } from '../api/api.types';
import { BoardApiService } from './board-api.service';
import { CashBookComponent, normalizeAmount } from './cash-book.component';

const purchase: CashBookEntry = {
  id: 'c-1',
  direction: 'withdrawal',
  amount: '40.00',
  currency: 'EUR',
  reason: 'Getränkeeinkauf',
  actorDisplayName: 'Kassenwart',
  createdAt: '2026-12-01T18:00:00Z',
  reversesEntryId: null,
  reversed: false,
};

const book: CashBook = {
  currency: 'EUR',
  cashBalance: '110.00',
  memberCredit: '80.00',
  profit: '30.00',
  memberDeposits: '150.00',
  salesWithoutCredit: '0.00',
  manualDeposits: '0.00',
  manualWithdrawals: '40.00',
  entries: [purchase],
};

describe('normalizeAmount', () => {
  it('accepts German and English decimals', () => {
    expect(normalizeAmount('12,50')).toBe('12.50');
    expect(normalizeAmount(' 12.5 € ')).toBe('12.5');
    expect(normalizeAmount('1.234,50')).toBe('1234.50');
  });

  it('rejects zero, negative and too many decimals', () => {
    expect(normalizeAmount('0')).toBeNull();
    expect(normalizeAmount('-3')).toBeNull();
    expect(normalizeAmount('1,234')).toBeNull();
    expect(normalizeAmount('abc')).toBeNull();
  });
});

describe('CashBookComponent', () => {
  let api: {
    getCashBook: ReturnType<typeof vi.fn>;
    bookCash: ReturnType<typeof vi.fn>;
    reverseCash: ReturnType<typeof vi.fn>;
  };

  const settle = async (fixture: ComponentFixture<CashBookComponent>) => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };

  const create = async () => {
    TestBed.configureTestingModule({
      imports: [CashBookComponent],
      providers: [{ provide: BoardApiService, useValue: api }],
    });
    const fixture = TestBed.createComponent(CashBookComponent);
    await settle(fixture);
    return fixture;
  };

  const root = (fixture: ComponentFixture<CashBookComponent>) => fixture.nativeElement as HTMLElement;
  const buttonWith = (fixture: ComponentFixture<CashBookComponent>, text: string) =>
    Array.from(root(fixture).querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;
  const fill = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  beforeEach(() => {
    api = {
      getCashBook: vi.fn(() => of(book)),
      bookCash: vi.fn(() => of(purchase)),
      reverseCash: vi.fn(() => of({ ...purchase, id: 'c-2', direction: 'deposit', reversesEntryId: 'c-1' })),
    };
  });

  it('shows cash balance, member credit, profit and the cash book', async () => {
    const fixture = await create();
    const text = root(fixture).textContent ?? '';
    expect(text).toContain('Kassenstand');
    expect(text).toContain('110,00');
    expect(text).toContain('80,00');
    expect(text).toContain('30,00');
    expect(text).toContain('Getränkeeinkauf');
    expect(text).toContain('Kassenwart');
  });

  it('books a withdrawal with amount and reason', async () => {
    const fixture = await create();
    const withdrawal = root(fixture).querySelector<HTMLInputElement>('input[value="withdrawal"]')!;
    withdrawal.click();
    await settle(fixture);
    fill(root(fixture).querySelector<HTMLInputElement>('input[name="cashAmount"]')!, '12,50');
    fill(root(fixture).querySelector<HTMLInputElement>('input[name="cashReason"]')!, 'Eis');
    await settle(fixture);

    buttonWith(fixture, 'Abbuchen').click();
    await settle(fixture);

    expect(api.bookCash).toHaveBeenCalledWith(
      { direction: 'withdrawal', amount: '12.50', reason: 'Eis' },
      expect.any(String),
    );
    expect(root(fixture).textContent).toContain('Abbuchung gespeichert.');
    expect(api.getCashBook).toHaveBeenCalledTimes(2);
  });

  it('keeps the idempotency key when a failed booking is retried', async () => {
    api.bookCash.mockReturnValueOnce(throwError(() => new ApiError(503, 'unavailable', 'Kurz nicht erreichbar')));
    const fixture = await create();
    fill(root(fixture).querySelector<HTMLInputElement>('input[name="cashAmount"]')!, '5');
    fill(root(fixture).querySelector<HTMLInputElement>('input[name="cashReason"]')!, 'Spende');
    await settle(fixture);

    buttonWith(fixture, 'Zubuchen').click();
    await settle(fixture);
    buttonWith(fixture, 'Zubuchen').click();
    await settle(fixture);

    const keys = api.bookCash.mock.calls.map((call) => call[1]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it('asks before reversing an entry', async () => {
    const fixture = await create();
    buttonWith(fixture, 'Stornieren').click();
    await settle(fixture);
    expect(api.reverseCash).not.toHaveBeenCalled();

    buttonWith(fixture, 'Wirklich stornieren').click();
    await settle(fixture);
    expect(api.reverseCash).toHaveBeenCalledWith('c-1', expect.any(String));
    expect(root(fixture).textContent).toContain('Buchung storniert.');
  });
});
