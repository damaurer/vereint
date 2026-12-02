import { describe, expect, it } from 'vitest';
import { AuthSessionUser } from '../auth/auth.types';
import {
  buildMoreNav,
  buildNavSections,
  buildPanelNav,
  buildPrimaryNav,
  TABLET_PERMISSION,
} from './nav-model';

/**
 * Nachweis der rollen-/permissionbasierten Navigationsableitung (TICKET-032).
 * Fehlt eine geforderte Rolle oder Permission, wird der Eintrag ausgeblendet
 * (`deny by default`).
 */

function session(partial: Partial<AuthSessionUser>): AuthSessionUser {
  return {
    uid: 'u-1',
    email: null,
    provider: 'keycloak',
    roles: ['member'],
    permissions: [],
    ...partial,
  };
}

const ids = (items: { id: string }[]): string[] => items.map((item) => item.id);

describe('nav-model', () => {
  it('puts the four most frequent destinations into the primary navigation', () => {
    const items = buildPrimaryNav(session({ roles: ['member'], permissions: [] }));
    expect(ids(items)).toEqual(['home', 'events', 'chat', 'wallet']);
  });

  it('shows the member pages, including statistics, without extra permissions', () => {
    const items = buildMoreNav(session({ roles: ['member'], permissions: [] }));
    expect(ids(items)).toContain('profil');
    expect(ids(items)).toContain('notifications');
    expect(ids(items)).toContain('statistik');
    expect(ids(items)).toContain('calendar');
    expect(ids(items)).toContain('friends');
  });

  it('hides the tablet terminal without its permission (deny by default)', () => {
    const items = buildMoreNav(session({ roles: ['member'], permissions: [] }));
    expect(ids(items)).not.toContain('tablet');
  });

  it('makes every page reachable on every device via primary + more', () => {
    const admin = session({
      roles: ['admin'],
      permissions: [TABLET_PERMISSION],
    });
    const reachable = [...ids(buildPrimaryNav(admin)), ...ids(buildMoreNav(admin))];
    const sectioned = buildNavSections(admin).flatMap((section) => ids(section.items));
    expect(new Set(reachable)).toEqual(new Set(sectioned));
    expect(reachable).toContain('tablet');
    expect(reachable).toContain('admin');
  });

  it('groups the sidebar into sections and drops the admin section for members', () => {
    const member = buildNavSections(session({ roles: ['member'], permissions: [] }));
    expect(member.map((section) => section.id)).toEqual(['club', 'account', 'bar']);

    const board = buildNavSections(session({ roles: ['board'], permissions: [] }));
    expect(board.map((section) => section.id)).toContain('admin');
  });

  it('hides all panel entries for a plain member', () => {
    const items = buildPanelNav(session({ roles: ['member'], permissions: [] }));
    expect(items).toEqual([]);
  });

  it('shows board panels to board and admin roles', () => {
    const board = buildPanelNav(session({ roles: ['board'], permissions: [] }));
    expect(ids(board)).toEqual(['board', 'treasury', 'communications']);

    const admin = buildPanelNav(session({ roles: ['admin'], permissions: [] }));
    expect(ids(admin)).toContain('admin');
    expect(ids(admin)).toContain('board');
  });

  it('shows the tablet terminal entry only with the tablet permission', () => {
    const withPermission = buildPanelNav(
      session({ roles: ['member'], permissions: [TABLET_PERMISSION] }),
    );
    expect(ids(withPermission)).toEqual(['tablet']);
  });

  it('follows the app contexts of the selected Stammtisch instead of role names', () => {
    // Eigene Rolle „Kassenwart" im Stammtisch: kein `board`, aber Kassenrechte.
    const custom = buildPanelNav(
      session({ roles: ['kasse' as never], permissions: [], appContexts: ['memberPwa', 'boardTreasury'] }),
    );
    expect(ids(custom)).toEqual(['treasury']);

    // Vorstand in diesem Stammtisch ohne Admin-Kontext: kein Admin-Eintrag.
    const board = buildPanelNav(
      session({ roles: ['admin'], permissions: [], appContexts: ['memberPwa', 'boardGeneral'] }),
    );
    expect(ids(board)).toEqual(['board']);
  });

  it('renders only unrestricted entries without a session (deny by default)', () => {
    const primary = buildPrimaryNav(null);
    expect(ids(primary)).toEqual(['home', 'events', 'chat', 'wallet']);
    expect(ids(buildMoreNav(null))).not.toContain('tablet');
    expect(buildPanelNav(null)).toEqual([]);
  });

  it('hides credit pages in a group without credit and moves Moments into the bottom bar', () => {
    const noCredit = session({
      permissions: [TABLET_PERMISSION],
      stammtisch: { id: 's-1', name: 'Ohne', kind: 'noCredit', features: ['drinks', 'statistics'] },
    });
    expect(ids(buildPrimaryNav(noCredit))).toEqual(['home', 'events', 'chat', 'moments']);
    const more = ids(buildMoreNav(noCredit));
    expect(more).not.toContain('moments');
    expect(more).not.toContain('wallet');
    expect(more).not.toContain('purchases');
    expect(more).toContain('scan');
    expect(more).toContain('catalog');
    expect(more).toContain('tablet');
    expect(more).toContain('statistik');
  });

  it('keeps only chat, events and moments in a light group', () => {
    const light = session({
      permissions: [TABLET_PERMISSION],
      stammtisch: { id: 's-2', name: 'Light', kind: 'light', features: [] },
    });
    expect(ids(buildPrimaryNav(light))).toEqual(['home', 'events', 'chat', 'moments']);
    const sectioned = buildNavSections(light).flatMap((section) => ids(section.items));
    for (const hidden of ['wallet', 'scan', 'purchases', 'catalog', 'sublists', 'statistik', 'tablet']) {
      expect(sectioned).not.toContain(hidden);
    }
    expect(sectioned).toContain('calendar');
    expect(sectioned).toContain('meine-statistik');
  });
});
