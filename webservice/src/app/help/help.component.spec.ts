import { PLATFORM_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSessionUser } from '../auth/auth.types';
import { AuthService } from '../auth/auth.service';
import { HelpComponent } from './help.component';
import { HelpIndexService, prepare } from './help-index.service';
import type { HelpIndex } from './help.types';

const INDEX: HelpIndex = {
  format: 1,
  lang: 'de',
  sources: {},
  images: [],
  sections: [
    {
      id: 'mitglied-guthaben',
      doc: 'mitglied',
      docTitle: 'Leitfaden Mitglied',
      title: 'Guthaben',
      audience: 'member',
      feature: 'credit',
      route: '/wallet',
      html: '<p>Dein Guthaben lädst du beim Kassenwart auf. Siehe <a href="/hilfe?abschnitt=mitglied-chat">Chat</a>.</p>',
      text: 'Dein Guthaben lädst du beim Kassenwart auf. Siehe Chat.',
    },
    {
      id: 'mitglied-chat',
      doc: 'mitglied',
      docTitle: 'Leitfaden Mitglied',
      title: 'Chat',
      audience: 'member',
      route: '/chat',
      html: '<p>Schreib allen in der Gruppe.</p>',
      text: 'Schreib allen in der Gruppe.',
    },
    {
      id: 'vorstand-kasse',
      doc: 'vorstand',
      docTitle: 'Leitfaden Vorstand',
      title: 'Kasse und Guthaben einbuchen',
      audience: 'board',
      feature: 'credit',
      html: '<p>Bargeld als Guthaben einbuchen.</p>',
      text: 'Bargeld als Guthaben einbuchen.',
    },
  ],
  quick: [
    {
      id: 'q-1',
      sectionId: 'mitglied-guthaben',
      question: 'Guthaben aufladen',
      answerHtml: 'Bargeld beim <strong>Kassenwart</strong> abgeben',
      answer: 'Bargeld beim Kassenwart abgeben',
      audience: 'member',
      feature: 'credit',
    },
  ],
};

const member: AuthSessionUser = {
  uid: 'u',
  email: null,
  provider: 'keycloak',
  roles: ['member'],
  permissions: [],
};

describe('HelpComponent', () => {
  let session: AuthSessionUser | null;

  beforeEach(() => {
    session = member;
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'hilfe', component: HelpComponent }]),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: HelpIndexService, useValue: { load: vi.fn(async () => prepare(INDEX)) } },
        { provide: AuthService, useValue: { getSession: vi.fn(async () => session) } },
      ],
    });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  });

  const open = async (url: string) => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
    harness.detectChanges();
    return harness;
  };

  it('zeigt ohne Frage häufige Fragen und das Inhaltsverzeichnis für die eigene Rolle', async () => {
    const harness = await open('/hilfe');
    const text = harness.routeNativeElement?.textContent ?? '';
    expect(text).toContain('Häufige Fragen');
    expect(text).toContain('Guthaben aufladen');
    expect(text).toContain('Leitfaden Mitglied');
    expect(text).not.toContain('Leitfaden Vorstand');
  });

  it('sucht die Frage aus der Adresse und zeigt Kurzantwort und Abschnitt', async () => {
    const harness = await open('/hilfe?q=Guthaben%20aufladen');
    const element = harness.routeNativeElement as HTMLElement;
    expect(element.querySelector('input')?.value).toBe('Guthaben aufladen');
    const text = element.textContent ?? '';
    expect(text).toContain('Kurz gesagt');
    expect(text).toContain('Bargeld beim Kassenwart abgeben');
    expect(text).toContain('Guthaben');
    expect(text).not.toContain('Kasse und Guthaben einbuchen');
  });

  it('nimmt auf Wunsch die Anleitungen anderer Rollen dazu', async () => {
    const harness = await open('/hilfe?q=einbuchen');
    const element = harness.routeNativeElement as HTMLElement;
    expect(element.textContent).toContain('Nichts Passendes gefunden');
    const toggle = element.querySelector<HTMLInputElement>('.help-toggle input')!;
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    harness.detectChanges();
    expect(element.textContent).toContain('Kasse und Guthaben einbuchen');
  });

  it('zeigt einen Abschnitt mit Knopf zur Seite und blättert im Kapitel', async () => {
    const harness = await open('/hilfe?abschnitt=mitglied-guthaben&q=geld');
    const element = harness.routeNativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain('Guthaben');
    expect(element.textContent).toContain('beim Kassenwart auf');
    expect(element.querySelector('a[href="/wallet"]')).not.toBeNull();
    expect(element.querySelector('.help-next')?.textContent).toContain('Chat');
    expect(element.querySelector('.member-back')?.getAttribute('href')).toBe('/hilfe?q=geld');
  });

  it('öffnet Verweise im Handbuch innerhalb der Hilfe', async () => {
    const harness = await open('/hilfe?abschnitt=mitglied-guthaben');
    const link = (harness.routeNativeElement as HTMLElement).querySelector<HTMLAnchorElement>(
      '.help-article-body a',
    )!;
    link.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).querySelector('h1')?.textContent).toContain(
      'Chat',
    );
  });

  it('blendet Abschnitte aus, die die Gruppenart nicht hat', async () => {
    session = { ...member, stammtisch: { id: 'g', name: 'G', kind: 'light', features: [] } };
    const harness = await open('/hilfe?q=Guthaben');
    expect(harness.routeNativeElement?.textContent).toContain('Nichts Passendes gefunden');
  });
});
