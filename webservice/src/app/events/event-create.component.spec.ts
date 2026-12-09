import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ApiError } from '../api/api-client.service';
import type { DirectoryMember } from '../api/api.types';
import { MemberApiService } from '../member/member-api.service';
import { EventCreateComponent } from './event-create.component';

const directory: DirectoryMember[] = [
  { id: 'u-2', displayName: 'Bruno', boardRole: null, roles: ['member'] },
  { id: 'u-1', displayName: 'Anna', boardRole: null, roles: ['member'] },
  { id: 'u-3', displayName: 'Carla', boardRole: 'chair', roles: ['member', 'board'] },
];

describe('EventCreateComponent', () => {
  let api: {
    listDirectory: ReturnType<typeof vi.fn>;
    loadProfile: ReturnType<typeof vi.fn>;
    createEvent: ReturnType<typeof vi.fn>;
    previewRecurrence?: ReturnType<typeof vi.fn>;
  };
  let navigate: ReturnType<typeof vi.fn>;

  const create = async () => {
    TestBed.configureTestingModule({
      imports: [EventCreateComponent],
      providers: [provideRouter([]), { provide: MemberApiService, useValue: api }],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true) as never;
    const fixture = TestBed.createComponent(EventCreateComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  type Form = {
    title: string;
    description: string;
    location: string;
    startsAt: string;
    endsAt: string;
    timing: 'onPublish' | 'at';
    notifyAt: string;
    reminderHours: number | null;
    statisticsEnabled: boolean;
  };
  const cmp = (fixture: { componentInstance: unknown }) =>
    fixture.componentInstance as unknown as {
      form: Form;
      selectedIds: string[];
      inviteAll: boolean;
      submit(status: 'draft' | 'published'): void;
    };
  const text = (fixture: { nativeElement: unknown }) => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    api = {
      listDirectory: vi.fn(() => of(directory)),
      loadProfile: vi.fn(() => of({ id: 'u-9', displayName: 'Ich' })),
      createEvent: vi.fn(() => of({ id: 'e-42' })),
      previewRecurrence: vi.fn(() => of({ dates: [], more: false, rrule: null })),
    } as typeof api;
  });

  it('lists members by name, sorted, with a search filter', async () => {
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    const names = Array.from(root.querySelectorAll('.picker-item span')).map((el) => el.textContent?.trim());
    expect(names).toEqual(['Anna', 'Bruno', 'Carla']);

    const search = root.querySelector('.picker-search input') as HTMLInputElement;
    search.value = 'car';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const filtered = Array.from(root.querySelectorAll('.picker-item span')).map((el) => el.textContent?.trim());
    expect(filtered).toEqual(['Carla']);
  });

  it('leaves the creator out of the invite list and says they are accepted', async () => {
    api.loadProfile = vi.fn(() => of({ id: 'u-2', displayName: 'Bruno' }));
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    const names = Array.from(root.querySelectorAll('.picker-item span')).map((el) => el.textContent?.trim());
    expect(names).toEqual(['Anna', 'Carla']);
    expect(root.querySelector('[data-testid="owner-accepted-hint"]')).not.toBeNull();
  });

  it('keeps the full list when the profile cannot be loaded', async () => {
    api.loadProfile = vi.fn(() => throwError(() => new Error('offline')));
    const fixture = await create();
    const names = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.picker-item span')).map((el) =>
      el.textContent?.trim(),
    );
    expect(names).toEqual(['Anna', 'Bruno', 'Carla']);
  });

  it('offers both submit buttons and the reminder options', async () => {
    const fixture = await create();
    expect(text(fixture)).toContain('Als Entwurf speichern');
    expect(text(fixture)).toContain('Veröffentlichen und einladen');
    expect(text(fixture)).toContain('Alle Mitglieder einladen');
    const options = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('select[name="reminder"] option'));
    expect(options.length).toBe(5);
  });

  it('publishes with the selected invitees and opens the manage page', async () => {
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    const c = cmp(fixture);
    c.form.title = '  Grillabend ';
    c.form.startsAt = '2026-11-01T18:00';
    c.form.endsAt = '2026-11-01T23:00';
    c.form.reminderHours = 24;
    (root.querySelectorAll('.picker-item input')[0] as HTMLInputElement).click();
    fixture.detectChanges();
    c.submit('published');

    expect(api.createEvent).toHaveBeenCalledWith({
      title: 'Grillabend',
      description: null,
      location: null,
      startsAt: new Date('2026-11-01T18:00').toISOString(),
      endsAt: new Date('2026-11-01T23:00').toISOString(),
      status: 'published',
      invitationNotifyAt: null,
      reminderHoursBefore: 24,
      statisticsEnabled: true,
      inviteUserIds: ['u-1'],
    });
    expect(navigate).toHaveBeenCalledWith(['/events', 'e-42', 'manage']);
  });

  it('saves a draft that invites all members at a chosen time', async () => {
    const fixture = await create();
    const c = cmp(fixture);
    c.form.title = 'Jahreshauptversammlung';
    c.form.startsAt = '2026-12-01T19:00';
    c.form.timing = 'at';
    c.form.notifyAt = '2026-11-20T09:00';
    c.inviteAll = true;
    c.submit('draft');

    const payload = api.createEvent.mock.calls[0][0];
    expect(payload.status).toBe('draft');
    expect(payload.inviteAllMembers).toBe(true);
    expect(payload.inviteUserIds).toBeUndefined();
    expect(payload.invitationNotifyAt).toBe(new Date('2026-11-20T09:00').toISOString());
    expect(payload.reminderHoursBefore).toBeNull();
  });

  it('sends the statistics switch of the event', async () => {
    const fixture = await create();
    const c = cmp(fixture);
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="event-statistics-switch"]')).not.toBeNull();
    c.form.title = 'Ohne Statistik';
    c.form.startsAt = '2026-11-20T19:00';
    c.form.statisticsEnabled = false;
    c.submit('draft');

    expect(api.createEvent.mock.calls[0][0].statisticsEnabled).toBe(false);
  });

  it('validates title, start and the end time before sending', async () => {
    const fixture = await create();
    const c = cmp(fixture);
    c.submit('published');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Titel');
    c.form.title = 'X';
    c.form.startsAt = '2026-12-01T19:00';
    c.form.endsAt = '2026-12-01T18:00';
    c.submit('published');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Ende');
    expect(api.createEvent).not.toHaveBeenCalled();
  });

  it('shows the server error and stays on the page', async () => {
    api.createEvent.mockReturnValue(throwError(() => new ApiError(403, 'permission_denied', '')));
    const fixture = await create();
    const c = cmp(fixture);
    c.form.title = 'X';
    c.form.startsAt = '2026-12-01T19:00';
    c.submit('published');
    fixture.detectChanges();
    expect(text(fixture)).toContain('Rechte');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('creates a recurring event: last Saturday of the month with a preview', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.previewRecurrence = vi.fn(() =>
      of({ dates: ['2026-11-28T18:00:00Z', '2026-12-26T18:00:00Z'], more: true, rrule: 'FREQ=MONTHLY;BYDAY=-1SA' }),
    );
    const fixture = await create();
    const c = cmp(fixture);
    c.form.title = 'Wirt öffnet';
    const root = fixture.nativeElement as HTMLElement;
    const start = root.querySelector('input[name="startsAt"]') as HTMLInputElement;
    start.value = '2026-11-28T19:00';
    start.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const select = root.querySelector('[data-testid="recurrence-preset"]') as HTMLSelectElement;
    const labels = Array.from(select.options).map((o) => o.textContent?.trim());
    expect(labels).toContain('Monatlich am letzten Samstag');
    expect(labels).toContain('Wöchentlich am Samstag');
    select.value = 'monthlyLast';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    expect(text(fixture)).toContain('Monatlich am letzten Samstag');
    expect(api.previewRecurrence).toHaveBeenCalled();
    expect(root.querySelectorAll('.rec-preview-list li').length).toBe(2);
    // Bei Serien gibt es den Einladungsvorlauf statt des Einladungszeitpunkts.
    expect(root.querySelector('input[name="timing"]')).toBeNull();

    c.submit('published');
    const payload = api.createEvent.mock.calls[0][0];
    expect(payload.recurrence).toEqual(
      expect.objectContaining({ frequency: 'MONTHLY', weekdays: ['SA'], positions: [-1], inviteLeadDays: 7 }),
    );
    expect(payload.invitationNotifyAt).toBeNull();
    vi.useRealTimers();
  });
});
