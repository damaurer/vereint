import { type RequestHandler } from 'express';
import type { ServerEnvironment } from '../config/environment';

/** Öffentliche Auskunft, an der die nativen Apps einen Vereint-Server erkennen. */
export const SERVER_INFO_PATH = '/api/server-info';

/**
 * Steigt nur, wenn ältere Apps mit diesem Server nicht mehr umgehen können.
 * Gegenstück: `SUPPORTED_API` in `mobile/www/server-address.js`.
 */
export const SERVER_API_VERSION = 1;

/**
 * Antwortet jeder Herkunft: Die Auswahlseite der App läuft unter einer eigenen
 * Adresse. Enthalten ist nur, was die Anmeldung ohnehin jedem zeigt.
 */
export function serverInfo(env: Pick<ServerEnvironment, 'keycloakIssuerUri'>): RequestHandler {
  return (_req, res) => {
    res
      .set('Access-Control-Allow-Origin', '*')
      .set('Cross-Origin-Resource-Policy', 'cross-origin')
      .json({
        product: 'vereint',
        apiVersion: SERVER_API_VERSION,
        // Diesen Host lässt die App für die Anmeldung zu.
        authHost: new URL(env.keycloakIssuerUri).hostname,
      });
  };
}
