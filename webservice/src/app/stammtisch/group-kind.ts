import type { AuthSessionUser, GroupFeature, GroupKind } from '../auth/auth.types';

/** Alle Gruppenarten in der Reihenfolge der Auswahl. */
export const GROUP_KINDS: readonly GroupKind[] = ['full', 'noCredit', 'light'];

const FEATURES: Record<GroupKind, readonly GroupFeature[]> = {
  full: ['credit', 'drinks', 'statistics'],
  noCredit: ['drinks', 'statistics'],
  light: [],
};

/** Bereiche einer Gruppenart (Spiegel von `GroupKind` im Fachservice). */
export function featuresOfKind(kind: GroupKind | null | undefined): readonly GroupFeature[] {
  return FEATURES[kind ?? 'full'] ?? FEATURES.full;
}

/**
 * Hat die gewählte Gruppe den Bereich? Ohne gewählte Gruppe oder ohne Angabe
 * (ältere Session) gilt die volle Gruppe; der Fachservice sperrt ohnehin.
 */
export function hasGroupFeature(session: AuthSessionUser | null | undefined, feature: GroupFeature): boolean {
  const stammtisch = session?.stammtisch;
  if (!stammtisch) return true;
  const features = stammtisch.features ?? featuresOfKind(stammtisch.kind);
  return features.includes(feature);
}
