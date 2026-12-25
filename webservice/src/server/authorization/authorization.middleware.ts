import type { Request, RequestHandler, Response } from 'express';
import { SERVER_PAGE, rememberedServer } from '../../app/server-choice/server-address';
import { isSafeReturnTo } from '../auth/redirect';
import { createCorrelationId, logSecurityEvent } from '../auth/security-log';
import { GROUP_CHOICE_PAGE, LEGACY_PAGE_REDIRECTS, publicPaths, pathIs } from '../config/server-config';
import { validateInvite } from '../invites/invite.service';
import { checkResourceAccess, resolvePathAppContext } from './authorization.service';
import { readStammtischCookie } from '../stammtisch/stammtisch-cookie';
import { isApiRequest } from './delivery.middleware';
import type { AppContext } from '../auth/auth.types';

/**
 * Serverseitige Zugriffskontrolle vor SSR und Auslieferung.
 *
 * Cache-, `Vary`- und Sicherheits-Header werden ausschließlich zentral in
 * `delivery.middleware.ts` gesetzt (TICKET-007). Diese Middleware entscheidet
 * nur über Freigabe, Anmeldung, `403` oder — bei gestörtem Fachservice — `503`.
 */

/**
 * Baut das Anmeldeziel. Das Rücksprungziel wird mit derselben Hilfsfunktion
 * geprüft wie in den Login-Routen (`src/server/auth/redirect.ts`); ungültige,
 * absolute oder protokollrelative Werte werden verworfen.
 */
export function buildLoginRedirect(requestedUrl?: string): string {
  if (!requestedUrl || !isSafeReturnTo(requestedUrl)) {
    return '/api/auth/login';
  }
  return `/api/auth/login?returnTo=${encodeURIComponent(requestedUrl)}`;
}

/**
 * Einstiege ohne bestimmtes Ziel: Startseite und `start_url` der PWA. Wer sich
 * auf einem anderen Server anmeldet, kommt von hier zur Auswahl `/server`.
 */
const ENTRY_PATHS = new Set(['/', '/dashboard']);

function usesOtherServer(req: Request): boolean {
  return ENTRY_PATHS.has(req.path) && rememberedServer(req.headers.cookie) !== null;
}

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  instance: string;
  traceId: string;
}

/** Fehlerformat des Fachservices (RFC 7807), damit Clients einheitlich lesen. */
function sendProblem(
  req: Request,
  res: Response,
  status: number,
  code: string,
  title: string,
  detail: string,
  traceId: string,
): void {
  const body: ProblemBody = {
    type: 'about:blank',
    title,
    status,
    detail,
    code,
    instance: req.originalUrl?.split('?')[0] ?? req.path,
    traceId,
  };
  res.status(status).type('application/problem+json').json(body);
}

/** Wartungsantwort bei gestörtem Fachservice; niemals eine Freigabe. */
function sendServiceUnavailable(req: Request, res: Response, traceId: string): void {
  res.setHeader('Retry-After', '30');

  if (isApiRequest(req)) {
    sendProblem(
      req,
      res,
      503,
      'service_unavailable',
      'Service Unavailable',
      'Der Fachservice ist nicht erreichbar. Die Zugriffsentscheidung kann nicht getroffen werden.',
      traceId,
    );
    return;
  }

  res
    .status(503)
    .type('text/html')
    .send(
      '<!doctype html><html lang="de"><head><meta charset="utf-8">'
        + '<title>VEREINT – Wartung</title></head><body>'
        + '<h1>Zugriff derzeit nicht prüfbar</h1>'
        + '<p>Der Fachservice antwortet nicht. Aus Sicherheitsgründen wird der Zugriff '
        + 'nicht gewährt. Bitte in einigen Sekunden erneut versuchen.</p>'
        + '</body></html>',
    );
}

const LEGACY_LOGIN_PATHS: readonly string[] = [
  '/login',
  '/web/login',
  '/pwa/login',
  '/password-reset',
];

export const authorizePages: RequestHandler = async (req, res, next) => {
  const pathname = req.path;

  // 1. API-Routen und öffentliche Seiten benötigen keine Seitenautorisierung
  if (pathname.startsWith('/api/') || publicPaths.has(pathname)) {
    next();
    return;
  }

  // 1b. Frühere Adressen der Gruppen-Seiten (`/stammtisch`, …) samt Query umleiten.
  const renamed = LEGACY_PAGE_REDIRECTS.get(pathname);
  if (renamed) {
    const query = (req.originalUrl ?? '').indexOf('?');
    res.redirect(301, query >= 0 ? `${renamed}${req.originalUrl.slice(query)}` : renamed);
    return;
  }

  // 2. Legacy-Login- und Reset-Pfade per 302 auf /api/auth/login umleiten
  if (LEGACY_LOGIN_PATHS.includes(pathname)) {
    const returnUrl =
      (typeof req.query['returnUrl'] === 'string' ? req.query['returnUrl'] : undefined) ??
      (typeof req.query['returnTo'] === 'string' ? req.query['returnTo'] : undefined);
    res.redirect(buildLoginRedirect(returnUrl));
    return;
  }

  // 3. Alte Form `/register/<code>`: Das Token gehört ins Fragment, damit es
  //    weder in Zugriffslogs noch im Referer landet (`/register` ist öffentlich).
  if (pathIs(pathname, '/register')) {
    const inviteCode = pathname.split('/')[2] ?? '';
    if (!(await validateInvite(inviteCode))) {
      res.redirect('/404');
      return;
    }
    res.redirect(`/register#${inviteCode}`);
    return;
  }

  // 4. Startseite: ohne Session direkt zum Login, mit Session weiter zum SSR/homeGuard
  if (pathname === '/') {
    if (!req.identity) {
      if (isApiRequest(req)) {
        const requestId = createCorrelationId();
        sendProblem(
          req,
          res,
          401,
          'oidc_session_expired',
          'Unauthorized',
          'Für diesen Kontext ist eine gültige Session erforderlich.',
          requestId,
        );
        return;
      }
      if (usesOtherServer(req)) {
        res.redirect(SERVER_PAGE);
        return;
      }
      res.redirect('/api/auth/login');
      return;
    }
    next();
    return;
  }

  // 5. Zielkontext bestimmen
  const matched = resolvePathAppContext(pathname);
  if (!matched) {
    next();
    return;
  }

  const requestId = createCorrelationId();

  // 6. Gastkontext (/guest/:eventId)
  if (matched.appContext === 'eventGuest') {
    const guestToken = (req.query['token'] as string) || (req.headers['x-guest-token'] as string | undefined);
    const guestResult = await checkResourceAccess({
      appContext: 'eventGuest',
      eventId: matched.eventId,
      guestToken,
      requestId,
    });

    if (guestResult.outcome === 'allowed') {
      next();
      return;
    }

    if (guestResult.outcome === 'unavailable') {
      sendServiceUnavailable(req, res, guestResult.traceId ?? requestId);
      return;
    }

    if (isApiRequest(req)) {
      sendProblem(
        req,
        res,
        403,
        'access_denied',
        'Forbidden',
        'Der Gastzugang ist ungültig, widerrufen oder abgelaufen.',
        guestResult.traceId ?? requestId,
      );
      return;
    }

    res.redirect('/403');
    return;
  }

  // 7. Geschützte authentifizierte Kontexte
  const identity = req.identity;
  if (!identity) {
    logSecurityEvent(
      {
        event: 'page_authorization',
        outcome: 'denied',
        errorClass: 'missing_session',
        correlationId: requestId,
        detail: `appContext=${matched.appContext}`,
      },
      req,
    );

    if (isApiRequest(req)) {
      sendProblem(
        req,
        res,
        401,
        'oidc_session_expired',
        'Unauthorized',
        'Für diesen Kontext ist eine gültige Session erforderlich.',
        requestId,
      );
      return;
    }

    if (usesOtherServer(req)) {
      res.redirect(SERVER_PAGE);
      return;
    }
    res.redirect(buildLoginRedirect(req.originalUrl ?? pathname));
    return;
  }

  const result = await checkResourceAccess({
    appContext: matched.appContext,
    eventId: matched.eventId,
    identity,
    accessToken: req.sessionData?.tokens.accessToken,
    sessionId: req.sessionData?.sessionId,
    requestId,
    stammtischId: readStammtischCookie(req),
  });

  if (result.outcome === 'allowed') {
    next();
    return;
  }

  if (result.outcome === 'unavailable') {
    logSecurityEvent(
      {
        event: 'page_authorization',
        outcome: 'failed',
        errorClass: 'access_resolver_unavailable',
        correlationId: result.traceId ?? requestId,
        subject: identity.uid,
        detail: `appContext=${matched.appContext}`,
      },
      req,
    );
    sendServiceUnavailable(req, res, result.traceId ?? requestId);
    return;
  }

  if (result.outcome === 'unauthenticated') {
    if (isApiRequest(req)) {
      sendProblem(
        req,
        res,
        401,
        'oidc_session_expired',
        'Unauthorized',
        'Für diesen Kontext ist eine gültige Session erforderlich.',
        requestId,
      );
      return;
    }
    res.redirect(buildLoginRedirect(req.originalUrl ?? pathname));
    return;
  }

  logSecurityEvent(
    {
      event: 'page_authorization',
      outcome: 'denied',
      errorClass: 'context_denied',
      correlationId: result.traceId ?? requestId,
      subject: identity.uid,
      detail: `appContext=${matched.appContext}`,
    },
    req,
  );

  // Ohne gewählte Gruppe (Stammtisch) gibt es keine Rechte: erst auswählen lassen.
  const noStammtisch =
    result.decision?.memberships !== undefined && !result.decision.disabled && !result.decision.stammtischId;
  if (noStammtisch && !isApiRequest(req)) {
    res.redirect(`${GROUP_CHOICE_PAGE}?returnTo=${encodeURIComponent(req.originalUrl ?? pathname)}`);
    return;
  }

  if (isApiRequest(req)) {
    sendProblem(
      req,
      res,
      403,
      'access_denied',
      'Forbidden',
      'Für diesen App-Kontext fehlen die erforderlichen Rechte.',
      result.traceId ?? requestId,
    );
    return;
  }

  res.redirect('/403');
};
