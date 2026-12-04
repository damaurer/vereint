import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { CatalogApiService, type DrinkSummaryDto } from './catalog-api.service';
import { DrinkStockComponent } from './drink-stock.component';

const drinks: DrinkSummaryDto[] = [
  { id: 'd-1', name: 'Helles', defaultPrice: 3.5, currency: 'EUR', status: 'approved', active: true, catalogVersion: 1, stock: 12 },
  { id: 'd-2', name: 'Cola', defaultPrice: 2, currency: 'EUR', status: 'approved', active: true, catalogVersion: 1, stock: 0 },
  { id: 'd-3', name: 'Wasser', defaultPrice: 1.5, currency: 'EUR', status: 'approved', active: true, catalogVersion: 1, stock: null },
  { id: 'd-4', name: 'Altbestand', defaultPrice: 1, currency: 'EUR', status: 'approved', active: false, catalogVersion: 1 },
  { id: 'd-5', name: 'Vorschlag', defaultPrice: 1, currency: 'EUR', status: 'proposed', active: true, catalogVersion: 1 },
];

describe('DrinkStockComponent', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;

  const create = async () => {
    TestBed.configureTestingModule({
      imports: [DrinkStockComponent],
      providers: [provideRouter([]), { provide: CatalogApiService, useValue: api }],
    });
    const fixture = TestBed.createComponent(DrinkStockComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  const rowOf = (el: HTMLElement, name: string) =>
    Array.from(el.querySelectorAll<HTMLElement>('.stock-row')).find((row) => row.textContent?.includes(name))!;

  beforeEach(() => {
    api = {
      listDrinks: vi.fn(() => of(drinks)),
      setStock: vi.fn((drinkId: string, quantity: number | null) => of({ drinkId, quantity })),
    };
  });

  it('lists only approved drinks in the range with their stock state', async () => {
    const el = (await create()).nativeElement as HTMLElement;
    const rows = el.querySelectorAll('.stock-row');
    expect(rows.length).toBe(3);
    expect(rowOf(el, 'Cola').classList).toContain('is-out');
    expect(el.textContent).not.toContain('Altbestand');
    expect(el.textContent).not.toContain('Vorschlag');
  });

  it('saves a whole number, an empty field as unlimited and rejects negatives', async () => {
    const fixture = await create();
    const el = fixture.nativeElement as HTMLElement;

    const helles = rowOf(el, 'Helles');
    const input = helles.querySelector('input') as HTMLInputElement;
    input.value = '24';
    helles.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(api['setStock']).toHaveBeenLastCalledWith('d-1', 24);

    input.value = '';
    helles.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(api['setStock']).toHaveBeenLastCalledWith('d-1', null);

    api['setStock'].mockClear();
    input.value = '-3';
    helles.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(api['setStock']).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('stops counting a drink', async () => {
    const el = (await create()).nativeElement as HTMLElement;
    const buttons = rowOf(el, 'Helles').querySelectorAll<HTMLButtonElement>('button[type="button"]');
    buttons[buttons.length - 1].click();
    expect(api['setStock']).toHaveBeenCalledWith('d-1', null);
  });
});
