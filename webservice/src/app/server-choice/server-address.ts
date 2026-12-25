import { readCookie } from '../i18n/language-cookie';

/**
 * Cookie mit dem gewählten anderen Vereint-Server. Kein Geheimnis und bewusst
 * nicht HttpOnly: Die Seite `/server` schreibt ihn, das BFF liest ihn und führt
 * beim nächsten Öffnen der PWA wieder dorthin (`authorization.middleware.ts`).
 */
export const SERVER_COOKIE = 'vereint.server';

/** Auswahl des Servers; auf diese Seite zeigt auch die Anmeldeseite von Keycloak. */
export const SERVER_PAGE = '/server';

/**
 * Macht aus einer Eingabe wie `verein.example.org` die Adresse eines Servers
 * oder `null`. Es gilt immer HTTPS; Pfade fallen weg. Dieselben Regeln stehen
 * für die Apps in `mobile/www/server-address.js`.
 */
export function parseServerAddress(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text.replace(/^http:/i, 'https:') : `https://${text}`);
    const valid = url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.');
    return valid ? url.origin : null;
  } catch {
    return null;
  }
}

/** Gemerkter Server aus einem Cookie-Header, geprüft wie eine Eingabe. */
export function rememberedServer(cookieHeader: string | undefined): string | null {
  const value = readCookie(cookieHeader ?? '', SERVER_COOKIE);
  return value ? parseServerAddress(value) : null;
}
