import { Signal, inject, signal } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import type { GroupFeature } from '../auth/auth.types';
import { featuresOfKind } from './group-kind';

/** Fehlercode des Fachservice, wenn die Gruppenart einen Bereich nicht hat. */
export const GROUP_FEATURE_DISABLED = 'group_feature_disabled';

/** Bereiche der gewählten Gruppe für eine Seite. */
export interface GroupFeatures {
  /** Bereiche; bis die Session da ist, die der vollen Gruppe. */
  readonly features: Signal<readonly GroupFeature[]>;
  /** Erfüllt sich, sobald die Session gelesen ist. */
  readonly ready: Promise<void>;
  has(feature: GroupFeature): boolean;
}

/**
 * Liest die Gruppenart der gewählten Gruppe aus der Session (im
 * Injektionskontext aufrufen). Ohne Session oder ohne Angabe gilt die volle
 * Gruppe; der Fachservice sperrt fehlende Bereiche ohnehin.
 */
export function injectGroupFeatures(): GroupFeatures {
  const auth = inject(AuthService, { optional: true });
  const features = signal<readonly GroupFeature[]>(featuresOfKind('full'));
  let ready: Promise<void> = Promise.resolve();
  try {
    const session = auth?.getSession?.();
    if (session) {
      ready = session
        .then((value) => {
          const stammtisch = value?.stammtisch;
          if (stammtisch) features.set(stammtisch.features ?? featuresOfKind(stammtisch.kind));
        })
        .catch(() => undefined);
    }
  } catch {
    // Testumgebungen ohne Session: volle Gruppe.
  }
  return { features, ready, has: (feature) => features().includes(feature) };
}
