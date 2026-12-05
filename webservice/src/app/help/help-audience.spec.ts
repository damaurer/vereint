import { describe, expect, it } from 'vitest';
import type { AuthSessionUser } from '../auth/auth.types';
import { canSeeAudience, isHelpEntryVisible, isHelpRouteVisible } from './help-audience';
import type { HelpSection } from './help.types';

const member: AuthSessionUser = {
  uid: 'u',
  email: null,
  provider: 'keycloak',
  roles: ['member'],
  permissions: [],
  stammtisch: { id: 'g', name: 'Gruppe', kind: 'full' },
};
const board: AuthSessionUser = { ...member, roles: ['member', 'board'] };
const light: AuthSessionUser = {
  ...member,
  stammtisch: { id: 'g', name: 'Gruppe', kind: 'light', features: [] },
};

function section(extra: Partial<HelpSection>): HelpSection {
  return {
    id: 'x',
    doc: 'mitglied',
    docTitle: 'Leitfaden',
    title: 'X',
    audience: 'member',
    html: '',
    text: '',
    ...extra,
  };
}

describe('Sichtbarkeit der Hilfe', () => {
  it('zeigt Mitgliedern keine Vorstands-, Admin- oder Plattform-Anleitungen', () => {
    expect(canSeeAudience('all', member)).toBe(true);
    expect(canSeeAudience('member', member)).toBe(true);
    expect(canSeeAudience('board', member)).toBe(false);
    expect(canSeeAudience('admin', member)).toBe(false);
    expect(canSeeAudience('platform', member)).toBe(false);
    expect(canSeeAudience('board', board)).toBe(true);
    expect(canSeeAudience('tablet', board)).toBe(true);
  });

  it('zeigt das Thekenterminal auch mit der Berechtigung dafür', () => {
    expect(canSeeAudience('tablet', member)).toBe(false);
    expect(canSeeAudience('tablet', { ...member, permissions: ['purchase.tablet'] })).toBe(true);
  });

  it('blendet Bereiche aus, die die Gruppenart nicht hat', () => {
    expect(isHelpEntryVisible(section({ feature: 'credit' }), member)).toBe(true);
    expect(isHelpEntryVisible(section({ feature: 'credit' }), light)).toBe(false);
    expect(isHelpEntryVisible(section({}), light)).toBe(true);
  });

  it('nimmt auf Wunsch andere Rollen dazu, aber nie fehlende Bereiche der Gruppe', () => {
    expect(isHelpEntryVisible(section({ audience: 'board' }), member, true)).toBe(true);
    expect(isHelpEntryVisible(section({ audience: 'board', feature: 'credit' }), light, true)).toBe(
      false,
    );
  });

  it('zeigt „Zur Seite“ nur für Seiten, die man öffnen darf', () => {
    expect(isHelpRouteVisible(section({ route: '/wallet' }), member)).toBe(true);
    expect(isHelpRouteVisible(section({ route: '/wallet' }), light)).toBe(false);
    expect(isHelpRouteVisible(section({ route: '/board' }), member)).toBe(false);
    expect(isHelpRouteVisible(section({ route: '/plattform' }), member)).toBe(false);
    expect(isHelpRouteVisible(section({}), member)).toBe(false);
  });
});
