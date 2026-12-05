import type { AuthSessionUser } from '../auth/auth.types';
import {
  PANEL_NAV,
  PRIMARY_NAV,
  SECONDARY_NAV,
  TABLET_PERMISSION,
  isNavItemVisible,
} from '../shell/nav-model';
import { hasGroupFeature } from '../stammtisch/group-kind';
import type { HelpAudience, HelpQuickAnswer, HelpSection } from './help.types';

/**
 * Welche Handbuch-Abschnitte die Hilfe zeigt. Das dient der Übersicht, nicht
 * dem Schutz: Das Handbuch ist ohnehin öffentlich. Ein Mitglied sieht also keine
 * Anleitungen für den Vorstand, eine Light-Gruppe nichts zu Guthaben und Theke.
 */
export function canSeeAudience(audience: HelpAudience, session: AuthSessionUser | null): boolean {
  const roles = session?.roles ?? [];
  const contexts = session?.appContexts ?? [];
  const board =
    roles.includes('board') ||
    roles.includes('admin') ||
    contexts.some((context) => context.startsWith('board') || context === 'admin');
  switch (audience) {
    case 'all':
      return true;
    case 'member':
      return session !== null;
    case 'board':
      return board;
    case 'admin':
      return roles.includes('admin') || contexts.includes('admin');
    case 'tablet':
      return board || (session?.permissions ?? []).includes(TABLET_PERMISSION);
    case 'platform':
      return session?.platformAdmin === true;
  }
}

/** Sichtbar, wenn Zielgruppe und Bereich der Gruppenart passen. */
export function isHelpEntryVisible(
  entry: Pick<HelpSection | HelpQuickAnswer, 'audience' | 'feature'>,
  session: AuthSessionUser | null,
  allRoles = false,
): boolean {
  if (entry.feature && session && !hasGroupFeature(session, entry.feature)) return false;
  return allRoles || canSeeAudience(entry.audience, session);
}

const NAV_ITEMS = [...PRIMARY_NAV, ...SECONDARY_NAV, ...PANEL_NAV];

/**
 * Ob der Knopf „Zur Seite …“ erscheint: Die Seite muss für die Session in der
 * Navigation sichtbar sein. Seiten ohne eigenen Navigationseintrag (etwa die
 * Moment-Verwaltung) folgen der Zielgruppe des Abschnitts.
 */
export function isHelpRouteVisible(section: HelpSection, session: AuthSessionUser | null): boolean {
  if (!section.route || !session) return false;
  if (section.route === '/plattform') return session.platformAdmin === true;
  const item = NAV_ITEMS.find((nav) => nav.route === section.route);
  return item ? isNavItemVisible(item, session) : canSeeAudience(section.audience, session);
}
