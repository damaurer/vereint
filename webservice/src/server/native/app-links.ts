import { type Response, Router } from 'express';
import type { AppLinks } from '../config/environment';

/**
 * Pfade, die auf dem Handy die native App statt des Browsers öffnen. Dieselbe
 * Liste steht in `mobile/android/app/src/main/AndroidManifest.xml`; ein Test
 * hält beide gleich. Nicht dabei: `/api` und `/login` (Rückweg der Anmeldung)
 * und die Rechtstexte.
 */
export const APP_LINK_PATHS: readonly string[] = [
  '/register',
  '/invite/',
  '/events/',
  '/chat',
  '/direktnachrichten',
  '/kalender',
  '/moments',
  '/notifications',
];

function send(res: Response, body: unknown): void {
  res.set('Cache-Control', 'public, max-age=3600').json(body);
}

/**
 * Verknüpft Website und native App (Universal Links auf iOS, App Links auf
 * Android). Ohne `APP_LINK_*` gibt es keine App, und beide Adressen antworten
 * mit 404. Apple und Google holen die Dateien ohne Anmeldung und ohne Umleitung.
 */
export function appLinkRoutes(links: AppLinks): Router {
  const router = Router();

  router.get('/.well-known/apple-app-site-association', (_req, res) => {
    if (!links.iosAppIds.length) {
      res.status(404).end();
      return;
    }
    send(res, {
      applinks: {
        details: [
          {
            appIDs: links.iosAppIds,
            components: APP_LINK_PATHS.map((path) => ({ '/': `${path}*` })),
          },
        ],
      },
    });
  });

  router.get('/.well-known/assetlinks.json', (_req, res) => {
    if (!links.androidPackage || !links.androidCertFingerprints.length) {
      res.status(404).end();
      return;
    }
    send(res, [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: links.androidPackage,
          sha256_cert_fingerprints: links.androidCertFingerprints,
        },
      },
    ]);
  });

  return router;
}
