import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

function findRepoFile(relativePath: string): string {
  const fromCwd = resolve(process.cwd(), relativePath);
  if (existsSync(fromCwd)) return fromCwd;
  const fromParent = resolve(process.cwd(), '..', relativePath);
  if (existsSync(fromParent)) return fromParent;
  return resolve(__dirname, '../../../../', relativePath);
}

/**
 * Härtungsprüfungen des Realm-Exports. Die Suite erkennt Regressionen wie
 * Wildcard-Redirects, offene Web-Origins, reaktivierte Direct Access Grants,
 * fehlende Refresh-Token-Rotation oder eingebettete Klartext-Secrets.
 */
describe('Keycloak Realm Configuration', () => {
  const realmPath = findRepoFile('keycloak/realm-export.json');
  const devRealmPath = findRepoFile('keycloak/dev/realm-export-dev.json');
  let realmConfig: any;
  let devRealmConfig: any;

  const readRealm = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

  /** Nur Platzhalter der Form `${ENV_VAR}` sind erlaubt. */
  const isEnvPlaceholder = (value: unknown): boolean =>
    typeof value === 'string' && /^\$\{[A-Z0-9_]+\}$/.test(value);

  beforeAll(() => {
    realmConfig = readRealm(realmPath);
    devRealmConfig = readRealm(devRealmPath);
  });

  it('has valid realm name and base settings', () => {
    expect(realmConfig.realm).toBe('vereint');
    expect(realmConfig.enabled).toBe(true);
    // Vereint hält jede Anmeldung 30 Tage ohne Nutzung; ein Häkchen
    // „Angemeldet bleiben“ würde etwas anderes versprechen.
    expect(realmConfig.rememberMe).toBe(false);
    // Ohne Mailversand bleibt "Passwort vergessen" in Produktion aus (#27).
    expect(realmConfig.resetPasswordAllowed).toBe(false);
  });

  it('requires TLS at least for external requests', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(['external', 'all']).toContain(config.sslRequired);
    }
  });

  it('rotates refresh tokens without reuse', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.revokeRefreshToken).toBe(true);
      expect(config.refreshTokenMaxReuse).toBe(0);
    }
  });

  it('keeps the SSO session aligned with the BFF session: 30 days idle, 365 days max', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.ssoSessionIdleTimeout).toBe(30 * 24 * 60 * 60);
      expect(config.ssoSessionIdleTimeoutRememberMe).toBe(30 * 24 * 60 * 60);
      expect(config.ssoSessionMaxLifespan).toBe(365 * 24 * 60 * 60);
      expect(config.ssoSessionMaxLifespanRememberMe).toBe(365 * 24 * 60 * 60);
      // Client-Sessions erben die Realm-Werte (0 = wie SSO-Session).
      expect(config.clientSessionIdleTimeout).toBe(0);
      expect(config.clientSessionMaxLifespan).toBe(0);
      expect(config.accessTokenLifespan).toBe(300);
    }
  });

  it('offers passkeys with user verification', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.webAuthnPolicyPasswordlessPasskeysEnabled).toBe(true);
      expect(config.webAuthnPolicyPasswordlessResidentKey).toBe('required');
      expect(config.webAuthnPolicyPasswordlessUserVerificationRequirement).toBe('required');
      expect(config.webAuthnPolicyPasswordlessRpEntityName).toBe(config.displayName);
    }
  });

  it('enforces a strict brute force threshold', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.bruteForceProtected).toBe(true);
      expect(config.failureFactor).toBeLessThanOrEqual(10);
      expect(config.failureFactor).toBeGreaterThanOrEqual(5);
      expect(config.maxTemporaryLockouts).toBeGreaterThan(0);
      expect(config.waitIncrementSeconds).toBeGreaterThanOrEqual(60);
    }
  });

  it('requires passwords of 10 to 128 characters, like the invite registration', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.passwordPolicy).toContain('length(10)');
      expect(config.passwordPolicy).toContain('maxLength(128)');
      expect(config.passwordPolicy).toContain('notUsername');
      expect(config.passwordPolicy).toContain('notEmail');
    }
  });

  it('records login and admin events for later investigation', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      expect(config.eventsEnabled).toBe(true);
      expect(config.enabledEventTypes).toEqual(expect.arrayContaining(['LOGIN', 'LOGIN_ERROR', 'UPDATE_PASSWORD']));
      expect(config.eventsExpiration).toBeGreaterThanOrEqual(30 * 24 * 3600);
      expect(config.adminEventsEnabled).toBe(true);
    }
  });

  it('defines all required realm roles according to the specifications', () => {
    const roles: string[] = realmConfig.roles.realm.map((r: any) => r.name);

    // UserRole
    expect(roles).toContain('member');
    expect(roles).toContain('board');
    expect(roles).toContain('admin');

    // BoardRole
    expect(roles).toContain('chair');
    expect(roles).toContain('treasurer');
    expect(roles).toContain('secretary');
    expect(roles).toContain('assessor');

    // Technical Context Role
    expect(roles).toContain('tabletRecorder');
  });

  it('configures default role to include member', () => {
    const defaultRole = realmConfig.roles.realm.find((r: any) => r.name === 'default-roles-vereint');
    expect(defaultRole).toBeDefined();
    expect(defaultRole.composite).toBe(true);
    expect(defaultRole.composites.realm).toContain('member');
  });

  it('configures vereint-web client with PKCE S256 and Standard Flow', () => {
    const webClient = realmConfig.clients.find((c: any) => c.clientId === 'vereint-web');
    expect(webClient).toBeDefined();
    expect(webClient.enabled).toBe(true);
    expect(webClient.standardFlowEnabled).toBe(true);
    expect(webClient.implicitFlowEnabled).toBe(false);
    expect(webClient.publicClient).toBe(false);
    expect(webClient.attributes['pkce.code.challenge.method']).toBe('S256');
    expect(webClient.redirectUris).toEqual([
      '${PUBLIC_BASE_URL}/api/auth/callback',
      '${PUBLIC_BASE_URL}/login/oauth2/code/keycloak',
    ]);
    expect(webClient.webOrigins).toEqual(['${PUBLIC_BASE_URL}']);
  });

  it('never uses wildcard redirect URIs or open web origins', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      for (const client of config.clients) {
        for (const uri of client.redirectUris ?? []) {
          expect(uri).not.toContain('*');
          expect(uri).toMatch(/^(https?:\/\/|\$\{PUBLIC_BASE_URL\})[^*]*\/[^*]+$/);
        }
        for (const origin of client.webOrigins ?? []) {
          expect(origin).not.toBe('+');
          expect(origin).not.toBe('*');
          expect(origin).toMatch(/^(https?:\/\/|\$\{PUBLIC_BASE_URL\}$)/);
        }
      }
    }
  });

  it('declares explicit post logout redirect URIs without wildcards', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      const webClient = config.clients.find((c: any) => c.clientId === 'vereint-web');
      const postLogout: string = webClient.attributes['post.logout.redirect.uris'];
      expect(postLogout).toBeDefined();
      expect(postLogout).not.toContain('*');
    }
    const postLogout = (config: any) =>
      config.clients.find((c: any) => c.clientId === 'vereint-web').attributes['post.logout.redirect.uris'].split('##');
    expect(postLogout(realmConfig)).toEqual(['${PUBLIC_BASE_URL}/auth/logged-out']);
    expect(postLogout(devRealmConfig)).toContain('http://localhost:8080/auth/logged-out');
  });

  it('disables direct access grants (password grant) for every client', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      for (const client of config.clients) {
        expect(client.directAccessGrantsEnabled).toBe(false);
        expect(client.attributes?.['direct.access.grants.enabled'] ?? 'false').toBe('false');
      }
    }
  });

  it('configures vereint-service client as bearer-only backend API', () => {
    const serviceClient = realmConfig.clients.find((c: any) => c.clientId === 'vereint-service');
    expect(serviceClient).toBeDefined();
    expect(serviceClient.enabled).toBe(true);
    expect(serviceClient.bearerOnly).toBe(true);
    expect(serviceClient.standardFlowEnabled).toBe(false);
  });

  it('configures vereint-tablet as a service account client without browser flows', () => {
    const tabletClient = realmConfig.clients.find((c: any) => c.clientId === 'vereint-tablet');
    expect(tabletClient).toBeDefined();
    expect(tabletClient.enabled).toBe(true);
    expect(tabletClient.serviceAccountsEnabled).toBe(true);
    expect(tabletClient.standardFlowEnabled).toBe(false);
    expect(tabletClient.publicClient).toBe(false);
    expect(tabletClient.redirectUris).toEqual([]);
    expect(tabletClient.webOrigins).toEqual([]);

    const serviceAccount = realmConfig.users.find(
      (u: any) => u.serviceAccountClientId === 'vereint-tablet',
    );
    expect(serviceAccount).toBeDefined();
    expect(serviceAccount.realmRoles).toContain('tabletRecorder');
  });

  it('configures vereint-registration as a service account limited to manage-users', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      const client = config.clients.find((c: any) => c.clientId === 'vereint-registration');
      expect(client).toBeDefined();
      expect(client.serviceAccountsEnabled).toBe(true);
      expect(client.standardFlowEnabled).toBe(false);
      expect(client.implicitFlowEnabled).toBe(false);
      expect(client.publicClient).toBe(false);
      expect(client.redirectUris).toEqual([]);
      expect(client.webOrigins).toEqual([]);
      expect(isEnvPlaceholder(client.secret)).toBe(true);
      // Seit Keycloak 26.8.2 nimmt die Admin-API nur Tokens mit diesem Scope an (sonst 401).
      expect(client.defaultClientScopes).toContain('kc-admin-api');

      const serviceAccount = config.users.find(
        (u: any) => u.serviceAccountClientId === 'vereint-registration',
      );
      expect(serviceAccount).toBeDefined();
      expect(serviceAccount.realmRoles ?? []).toEqual([]);
      expect(serviceAccount.clientRoles).toEqual({ 'realm-management': ['manage-users'] });
    }
  });

  it('never contains a plaintext client secret', () => {
    for (const config of [realmConfig, devRealmConfig]) {
      for (const client of config.clients) {
        if (client.secret === undefined) continue;
        expect(isEnvPlaceholder(client.secret)).toBe(true);
      }
    }
  });

  it('keeps the production import free of seed users and credentials', () => {
    for (const user of realmConfig.users ?? []) {
      expect(user.credentials).toBeUndefined();
      expect(user.serviceAccountClientId).toBeDefined();
    }
  });

  it('provides development seed users with env-based temporary passwords', () => {
    const users = devRealmConfig.users;
    const adminUser = users.find((u: any) => u.username === 'admin');
    const boardUser = users.find((u: any) => u.username === 'board');
    const memberUser = users.find((u: any) => u.username === 'member');

    expect(adminUser).toBeDefined();
    expect(adminUser.realmRoles).toContain('admin');
    expect(adminUser.realmRoles).toContain('member');

    expect(boardUser).toBeDefined();
    expect(boardUser.realmRoles).toContain('board');
    expect(boardUser.realmRoles).toContain('treasurer');

    expect(memberUser).toBeDefined();
    expect(memberUser.realmRoles).toContain('member');

    for (const user of [adminUser, boardUser, memberUser]) {
      for (const credential of user.credentials) {
        expect(isEnvPlaceholder(credential.value)).toBe(true);
        expect(credential.temporary).toBe(true);
      }
    }
  });

  it('contains no known weak passwords in any import file', () => {
    for (const path of [realmPath, devRealmPath]) {
      const content = readFileSync(path, 'utf8');
      expect(content).not.toContain('password123');
      expect(content).not.toContain('vereint_web_secret');
      expect(content).not.toContain('vereint_tablet_secret');
    }
  });
});
