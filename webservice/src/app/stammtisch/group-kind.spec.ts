import { describe, expect, it } from 'vitest';
import type { AuthSessionUser } from '../auth/auth.types';
import { featuresOfKind, hasGroupFeature } from './group-kind';

const session = (stammtisch: AuthSessionUser['stammtisch']): AuthSessionUser => ({
  uid: 'u-1',
  email: null,
  provider: 'keycloak',
  stammtisch,
});

describe('group kinds', () => {
  it('maps each kind to its areas', () => {
    expect(featuresOfKind('full')).toEqual(['credit', 'drinks', 'statistics']);
    expect(featuresOfKind('noCredit')).toEqual(['drinks', 'statistics']);
    expect(featuresOfKind('light')).toEqual([]);
    expect(featuresOfKind(undefined)).toEqual(['credit', 'drinks', 'statistics']);
  });

  it('treats a missing group or missing kind as a full group', () => {
    expect(hasGroupFeature(null, 'credit')).toBe(true);
    expect(hasGroupFeature(session(null), 'credit')).toBe(true);
    expect(hasGroupFeature(session({ id: 's', name: 'S' }), 'credit')).toBe(true);
  });

  it('reads the areas of the selected group', () => {
    expect(hasGroupFeature(session({ id: 's', name: 'S', kind: 'noCredit' }), 'credit')).toBe(false);
    expect(hasGroupFeature(session({ id: 's', name: 'S', kind: 'noCredit' }), 'drinks')).toBe(true);
    expect(hasGroupFeature(session({ id: 's', name: 'S', features: [] }), 'statistics')).toBe(false);
  });
});
