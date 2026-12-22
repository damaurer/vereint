/**
 * Adresse eines Vereint-Servers prüfen. Eigene Datei ohne DOM, damit
 * `npm test` sie abdeckt.
 */

/** Höchste Version der Auskunft, die diese App versteht; Gegenstück: `server-info.ts` im webservice. */
export const SUPPORTED_API = 1;

/** Nur diese Seiten öffnet ein eingefügter Link nach dem Verbinden. */
const LINK_PATHS = ['/register', '/invite/'];
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Liest eine Eingabe wie `verein.example.org` oder einen ganzen Einladungslink.
 * Liefert `{ origin, path }` oder `null`; es gilt immer HTTPS. Dieselben Regeln
 * stehen in `webservice/src/app/server-choice/server-address.ts`.
 */
export function parseServerInput(input) {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text.replace(/^http:/i, 'https:') : `https://${text}`);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return null;
    const link = LINK_PATHS.some((path) => url.pathname.startsWith(path));
    return { origin: url.origin, path: link ? url.pathname + url.search + url.hash : '' };
  } catch {
    return null;
  }
}

/**
 * Fragt den Server, ob dort Vereint läuft und wo die Anmeldung liegt.
 * Wirft einen Fehler, dessen `message` einer der Textschlüssel der Seite ist.
 */
export async function findServer(input, fetchImpl = fetch) {
  const target = parseServerInput(input);
  if (!target) throw new Error('invalid');
  let info;
  try {
    const response = await fetchImpl(`${target.origin}/api/server-info`, {
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    info = response.ok ? await response.json() : null;
  } catch {
    // Kein Netz, falscher Name oder ungültiges Zertifikat lassen sich hier nicht unterscheiden.
    throw new Error('unreachable');
  }
  if (info?.product !== 'vereint' || !HOST.test(info.authHost)) throw new Error('notVereint');
  if (info.apiVersion > SUPPORTED_API) throw new Error('outdatedApp');
  return { ...target, authHost: info.authHost };
}
