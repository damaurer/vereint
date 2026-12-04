import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { ApiError } from '../api/api-client.service';
import type { EventSummary, MemberBalance, MemberProfile } from '../api/api.types';
import { DashboardComponent } from './dashboard.component';
import { MemberApiService } from './member-api.service';

const profile = { id: 'm-1', displayName: 'Alice', roles: ['member'] } as unknown as MemberProfile;

const balance: MemberBalance = {
  memberId: 'm-1',
  currency: 'EUR',
  creditBalance: '5.00',
  topupTotal: '5.00',
  payoutTotal: '0.00',
  purchaseTotal: '0.00',
  correctionTotal: '0.00',
  entryCount: 1,
};

const events: EventSummary[] = [
  {
    id: 'e-1',
    title: 'Sommerfest',
    status: 'active',
    startsAt: '2026-07-01T18:00:00Z',
    endsAt: null,
    ownerId: 'o-1',
    ownerDisplayName: 'Bob',
    myRsvp: 'invited',
  },
];

describe('DashboardComponent', () => {
  let api: {
    loadProfile: ReturnType<typeof vi.fn>;
    getBalance: ReturnType<typeof vi.fn>;
    listEvents: ReturnType<typeof vi.fn>;
    respondToEvent: ReturnType<typeof vi.fn>;
  };

  const create = async () => {
    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [provideRouter([]), { provide: MemberApiService, useValue: api }],
    });
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  const html = (fixture: { nativeElement: unknown }) =>
    (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    api = {
      loadProfile: vi.fn(() => of(profile)),
      getBalance: vi.fn(() => of(balance)),
      listEvents: vi.fn(() => of(events)),
      respondToEvent: vi.fn((id: string, status: string) => of({ id, myRsvp: status })),
    };
  });

  it('greets the member and shows the next event and balance via ui primitives', async () => {
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;

    expect(html(fixture)).toContain('Servus');
    expect(html(fixture)).toContain('Alice');
    expect(html(fixture)).toContain('5,00');
    expect(html(fixture)).toContain('Sommerfest');

    // Reuse of shared ui/ primitives instead of bespoke member markup.
    expect(root.querySelector('vereint-hero-greeting')).toBeTruthy();
    expect(root.querySelector('vereint-event-card')).toBeTruthy();
    expect(root.querySelector('vereint-balance-card')).toBeTruthy();
    expect(root.querySelectorAll('vereint-stat-card').length).toBe(2);
  });

  it('lets an invited member accept the next event via the rsvp endpoint', async () => {
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    const accept = root.querySelector('.dash-rsvp-primary') as HTMLButtonElement;
    expect(accept.textContent).toContain('Zusagen');
    accept.click();
    fixture.detectChanges();
    expect(api.respondToEvent).toHaveBeenCalledWith('e-1', 'accepted');
    expect(html(fixture)).toContain('Du bist dabei');
  });

  it('shows attendance without buttons and lets a declined member accept again', async () => {
    api.listEvents.mockReturnValue(of([{ ...events[0], myRsvp: 'accepted' }]));
    const attending = await create();
    expect(html(attending)).toContain('Du bist dabei');
    expect((attending.nativeElement as HTMLElement).querySelector('.dash-rsvp button')).toBeNull();
    TestBed.resetTestingModule();

    api.listEvents.mockReturnValue(of([{ ...events[0], myRsvp: 'declined' }]));
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    expect(html(fixture)).toContain('Du hast abgesagt');
    (root.querySelector('.dash-rsvp-primary') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(api.respondToEvent).toHaveBeenCalledWith('e-1', 'accepted');
  });

  it('offers no RSVP when the member is not invited', async () => {
    api.listEvents.mockReturnValue(of([{ ...events[0], myRsvp: null }]));
    const fixture = await create();
    expect((fixture.nativeElement as HTMLElement).querySelector('.dash-rsvp')).toBeNull();
  });

  it('offers no RSVP for cancelled events', async () => {
    api.listEvents.mockReturnValue(of([{ ...events[0], status: 'cancelled' }]));
    const fixture = await create();
    expect((fixture.nativeElement as HTMLElement).querySelector('.dash-rsvp')).toBeNull();
  });

  it('shows an empty next-event hint when there are no events', async () => {
    api.listEvents.mockReturnValue(of([]));
    const fixture = await create();
    expect(html(fixture)).toContain('Aktuell keine Events');
    expect((fixture.nativeElement as HTMLElement).querySelector('vereint-event-card')).toBeNull();
  });

  it('links to paying and the statement instead of a top-up button', async () => {
    api.loadProfile.mockReturnValue(of({ ...profile, roles: ['member', 'board'] }));
    const fixture = await create();
    const card = (fixture.nativeElement as HTMLElement).querySelector('vereint-balance-card')!;
    expect(card.querySelector('button')).toBeNull();
    const book = card.querySelector('a[href="/scan"]');
    expect(book?.textContent).toContain('Buchen');
    expect(card.querySelector('a[href="/wallet"]')).toBeTruthy();
  });

  it('links the event and booking tiles to their pages', async () => {
    const fixture = await create();
    const tiles = (fixture.nativeElement as HTMLElement).querySelectorAll('vereint-stat-card a.ui-stat-card');
    expect(Array.from(tiles).map((tile) => tile.getAttribute('href'))).toEqual(['/events', '/wallet']);
  });

  it('shows a retry state on error', async () => {
    api.getBalance.mockReturnValue(throwError(() => new ApiError(503, 'service_unavailable', '')));
    const fixture = await create();
    expect(html(fixture)).toContain('nicht verfügbar');
  });

  it('shows recording instead of the balance in a group without credit', async () => {
    api.getBalance.mockReturnValue(throwError(() => new ApiError(403, 'group_feature_disabled', '')));
    const fixture = await create();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('vereint-balance-card')).toBeNull();
    expect(root.querySelector('[data-testid="dash-record"]')).not.toBeNull();
    expect(html(fixture)).not.toContain('nicht verfügbar');
  });
});
