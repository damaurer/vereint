import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestIdentity } from '../auth/auth.types';
import { authorizePages, buildLoginRedirect } from './authorization.middleware';
import { clearAccessDecisionCache } from './authorization.service';
import type { ResolvedAccessDecision } from './authorization.types';

function accessDecision(overrides: Partial<ResolvedAccessDecision> = {}): ResolvedAccessDecision {
  return {
    subject: 'sub-test',
    disabled: false,
    roles: ['member'],
    drinkRecorder: false,
    permissions: [],
    eventScopes: [],
    ownedEvents: [],
    allowedAppContexts: ['memberPwa'],
    matrixVersion: 1,
    ...overrides,
  };
}

/** Resolver-Antwort für `GET /api/v1/auth/access`. */
function stubResolver(decision: ResolvedAccessDecision) {
  const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => decision });
  vi.stubGlobal('fetch', mockFetch);
  return mockFetch;
}

function stubGuest(allowed: boolean) {
  const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ allowed }) });
  vi.stubGlobal('fetch', mockFetch);
  return mockFetch;
}

function createMockReqRes(options: {
  path: string;
  originalUrl?: string;
  identity?: RequestIdentity;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  sessionId?: string;
  accessToken?: string;
}) {
  const req = {
    path: options.path,
    method: 'GET',
    originalUrl: options.originalUrl || options.path,
    identity: options.identity,
    query: options.query || {},
    headers: options.headers || {},
    sessionData: options.identity
      ? {
          sessionId: options.sessionId ?? `session-${options.path}`,
          uid: options.identity.uid,
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          tokens: { accessToken: options.accessToken ?? 'access-token' },
          identity: options.identity,
        }
      : undefined,
  } as unknown as Request;

  const setHeader = vi.fn();
  const redirect = vi.fn();
  const send = vi.fn();
  const json = vi.fn();
  const type = vi.fn();
  const status = vi.fn();

  const res = {
    setHeader,
    redirect,
    send,
    json,
    type,
    status,
  } as unknown as Response;

  type.mockReturnValue(res);
  status.mockReturnValue(res);

  const next = vi.fn();

  return { req, res, next, setHeader, redirect, send, json, status };
}

describe('authorizePages Express Middleware', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearAccessDecisionCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearAccessDecisionCache();
  });

  it('allows public paths and API endpoints without authentication', async () => {
    const publicTestPaths = [
      '/auth/error',
      '/auth/logged-out',
      '/invite/accept',
      '/403',
      '/404',
      '/api/auth/login',
    ];

    for (const path of publicTestPaths) {
      const { req, res, next } = createMockReqRes({ path });
      await authorizePages(req, res, next);
      expect(next).toHaveBeenCalled();
    }
  });

  it('does not set cache headers itself; they belong to the delivery middleware', async () => {
    stubResolver(accessDecision());
    const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

    const { req, res, next, setHeader } = createMockReqRes({ path: '/app', identity });
    await authorizePages(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(setHeader).not.toHaveBeenCalledWith('Cache-Control', expect.anything());
  });

  it('redirects unauthenticated navigation directly to /api/auth/login', async () => {
    const paths = [
      '/dashboard',
      '/app',
      '/board/treasury',
      '/board/communications',
      '/admin',
      '/tablet',
    ];

    for (const path of paths) {
      const { req, res, next, redirect } = createMockReqRes({ path });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith(
        `/api/auth/login?returnTo=${encodeURIComponent(path)}`,
      );
    }
  });

  it('redirects unauthenticated navigation on / to /api/auth/login', async () => {
    const { req, res, next, redirect } = createMockReqRes({ path: '/' });
    await authorizePages(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith('/api/auth/login');
  });

  it('allows authenticated navigation on /', async () => {
    const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };
    const { req, res, next, redirect } = createMockReqRes({ path: '/', identity });
    await authorizePages(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('redirects legacy login and reset paths to /api/auth/login', async () => {
    const legacyPaths = ['/login', '/web/login', '/pwa/login', '/password-reset'];
    for (const path of legacyPaths) {
      const { req, res, next, redirect } = createMockReqRes({ path });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith('/api/auth/login');
    }

    const { req, res, next, redirect } = createMockReqRes({
      path: '/web/login',
      query: { returnUrl: '/board' },
    });
    await authorizePages(req, res, next);
    expect(redirect).toHaveBeenCalledWith(`/api/auth/login?returnTo=${encodeURIComponent('/board')}`);
  });

  it('lets the public registration pages through', async () => {
    for (const path of ['/register', '/gruppe-eroeffnen', '/server']) {
      const { req, res, next, redirect } = createMockReqRes({ path });
      await authorizePages(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(redirect).not.toHaveBeenCalled();
    }
  });

  it('leads to the remembered other server only from the entry pages', async () => {
    const headers = { cookie: 'vereint.server=https%3A%2F%2Fb.example.org' };
    const cases: [string, Record<string, string>, string][] = [
      ['/', headers, '/server'],
      ['/dashboard', headers, '/server'],
      ['/chat', headers, '/api/auth/login?returnTo=%2Fchat'],
      ['/dashboard', { cookie: 'vereint.server=nonsense' }, '/api/auth/login?returnTo=%2Fdashboard'],
    ];
    for (const [path, header, target] of cases) {
      const { req, res, next, redirect } = createMockReqRes({ path, headers: header });
      await authorizePages(req, res, next);
      expect(redirect, path).toHaveBeenCalledWith(target);
    }
  });

  it('moves the former group addresses to the new ones and keeps the query', async () => {
    const cases: [string, string, string][] = [
      ['/stammtisch', '/stammtisch?ref=mail&returnTo=%2Fdashboard', '/gruppe?ref=mail&returnTo=%2Fdashboard'],
      ['/stammtische', '/stammtische?returnTo=%2Fboard', '/gruppen?returnTo=%2Fboard'],
      ['/eroeffnen', '/eroeffnen', '/gruppe-eroeffnen'],
    ];
    for (const [path, originalUrl, target] of cases) {
      const { req, res, next, redirect } = createMockReqRes({ path, originalUrl });
      await authorizePages(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith(301, target);
    }
  });

  it('moves a path invite code into the fragment and sends invalid codes to /404', async () => {
    const { req: validReq, res: validRes, next: validNext, redirect: validRedirect } = createMockReqRes({
      path: '/register/valid-invite-code-12345',
    });
    await authorizePages(validReq, validRes, validNext);
    expect(validNext).not.toHaveBeenCalled();
    expect(validRedirect).toHaveBeenCalledWith('/register#valid-invite-code-12345');

    const { req: invalidReq, res: invalidRes, next: invalidNext, redirect: invalidRedirect } = createMockReqRes({
      path: '/register/invalid',
    });
    await authorizePages(invalidReq, invalidRes, invalidNext);
    expect(invalidNext).not.toHaveBeenCalled();
    expect(invalidRedirect).toHaveBeenCalledWith('/404');
  });

  describe('returnUrl validation', () => {
    it('accepts only relative paths on known app prefixes', () => {
      expect(buildLoginRedirect('/wallet?tab=ledger')).toBe(
        `/api/auth/login?returnTo=${encodeURIComponent('/wallet?tab=ledger')}`,
      );
    });

    it('drops protocol relative, absolute and unknown targets', () => {
      expect(buildLoginRedirect('//evil.example.org/app')).toBe('/api/auth/login');
      expect(buildLoginRedirect('https://evil.example.org/app')).toBe('/api/auth/login');
      expect(buildLoginRedirect('/unknown-area')).toBe('/api/auth/login');
      expect(buildLoginRedirect('/app/../../etc/passwd')).toBe('/api/auth/login');
      expect(buildLoginRedirect()).toBe('/api/auth/login');
    });

    it('does not append a manipulated returnUrl from the request', async () => {
      const { req, res, next, redirect } = createMockReqRes({
        path: '/app',
        originalUrl: '//evil.example.org/app',
      });

      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith('/api/auth/login');
    });
  });

  describe('API requests receive status codes instead of HTML redirects', () => {
    it('answers 401 in the problem format without a session', async () => {
      const { req, res, next, redirect, status, json } = createMockReqRes({
        path: '/app',
        headers: { accept: 'application/json' },
      });

      await authorizePages(req, res, next);

      expect(redirect).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(401);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 401, code: 'oidc_session_expired' }),
      );
    });

    it('answers 403 in the problem format without the required right', async () => {
      stubResolver(accessDecision({ allowedAppContexts: ['memberPwa'] }));
      const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

      const { req, res, next, redirect, status, json } = createMockReqRes({
        path: '/admin',
        identity,
        headers: { accept: 'application/json' },
      });

      await authorizePages(req, res, next);

      expect(redirect).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(403);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ status: 403, code: 'access_denied' }));
    });
  });

  describe('fail closed when the resolver is unavailable', () => {
    it('answers 503 with a maintenance page for navigation', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
      const identity: RequestIdentity = { uid: 'user-admin', roles: ['admin'], drinkRecorder: false };

      const { req, res, next, redirect, status, send } = createMockReqRes({
        path: '/admin',
        identity,
        headers: { accept: 'text/html' },
      });

      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledWith(503);
      expect(send).toHaveBeenCalledWith(expect.stringContaining('nicht prüfbar'));
    });

    it('answers 503 in the problem format for API requests', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')));
      const identity: RequestIdentity = { uid: 'user-admin', roles: ['admin'], drinkRecorder: false };

      const { req, res, next, status, json } = createMockReqRes({
        path: '/admin',
        identity,
        headers: { accept: 'application/json' },
      });

      await authorizePages(req, res, next);

      expect(status).toHaveBeenCalledWith(503);
      expect(json).toHaveBeenCalledWith(
        expect.objectContaining({ status: 503, code: 'service_unavailable' }),
      );
    });
  });

  describe('context decisions from the resolver response', () => {
    it('allows an authenticated member in the member context', async () => {
      stubResolver(accessDecision());
      const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

      const { req, res, next, redirect } = createMockReqRes({ path: '/app', identity });
      await authorizePages(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(redirect).not.toHaveBeenCalled();
    });

    it('redirects a member without board rights to /403', async () => {
      stubResolver(accessDecision());
      const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

      const { req, res, next, redirect } = createMockReqRes({ path: '/board/treasury', identity });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith('/403');
    });

    it('sends a person with several groups but none selected to the choice page', async () => {
      stubResolver(
        accessDecision({
          roles: [],
          allowedAppContexts: [],
          memberships: [
            { id: '11111111-1111-4111-8111-111111111111', name: 'A', roles: ['member'] },
            { id: '22222222-2222-4222-8222-222222222222', name: 'B', roles: ['board'] },
          ],
        }),
      );
      const identity: RequestIdentity = { uid: 'user-multi', roles: [], drinkRecorder: false };

      const { req, res, next, redirect } = createMockReqRes({ path: '/board', identity });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith(expect.stringMatching(/^\/gruppen\?returnTo=/));
    });

    it('allows a treasurer in the treasury context', async () => {
      stubResolver(
        accessDecision({
          roles: ['board'],
          boardRole: 'treasurer',
          allowedAppContexts: ['memberPwa', 'boardGeneral', 'boardTreasury'],
        }),
      );
      const identity: RequestIdentity = {
        uid: 'user-treasurer',
        roles: ['board'],
        boardRole: 'treasurer',
        drinkRecorder: false,
      };

      const { req, res, next, redirect } = createMockReqRes({ path: '/board/treasury', identity });
      await authorizePages(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(redirect).not.toHaveBeenCalled();
    });

    it('allows a drink recorder on the tablet route', async () => {
      stubResolver(
        accessDecision({ drinkRecorder: true, allowedAppContexts: ['memberPwa', 'tabletRecorder'] }),
      );
      const identity: RequestIdentity = { uid: 'user-tablet', roles: ['member'], drinkRecorder: true };

      const { req, res, next, redirect } = createMockReqRes({ path: '/tablet', identity });
      await authorizePages(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(redirect).not.toHaveBeenCalled();
    });

    it('redirects to /403 when the event is only joined, not owned', async () => {
      stubResolver(
        accessDecision({
          eventScopes: ['evt-foreign'],
          ownedEvents: [],
          allowedAppContexts: ['memberPwa', 'event'],
        }),
      );
      const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

      const { req, res, next, redirect } = createMockReqRes({
        path: '/events/evt-foreign/manage',
        identity,
      });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith('/403');
    });

    it('allows the owner of the event to manage it', async () => {
      stubResolver(
        accessDecision({
          eventScopes: ['evt-owned'],
          ownedEvents: ['evt-owned'],
          allowedAppContexts: ['memberPwa', 'event', 'eventOwner'],
        }),
      );
      const identity: RequestIdentity = { uid: 'user-member', roles: ['member'], drinkRecorder: false };

      const { req, res, next, redirect } = createMockReqRes({ path: '/events/evt-owned/manage', identity });
      await authorizePages(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(redirect).not.toHaveBeenCalled();
    });
  });

  describe('guest context', () => {
    it('allows guest access with a valid guest token', async () => {
      stubGuest(true);

      const { req, res, next, redirect } = createMockReqRes({
        path: '/guest/evt-100',
        query: { token: 'valid-guest-token' },
      });
      await authorizePages(req, res, next);

      expect(next).toHaveBeenCalledOnce();
      expect(redirect).not.toHaveBeenCalled();
    });

    it('redirects to /403 with an invalid guest token', async () => {
      stubGuest(false);

      const { req, res, next, redirect } = createMockReqRes({
        path: '/guest/evt-100',
        query: { token: 'revoked-token' },
      });
      await authorizePages(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(redirect).toHaveBeenCalledWith('/403');
    });
  });
});
