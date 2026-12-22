/**
 * Macht aus einer Adresse einen Pfad innerhalb der App oder `null`, wenn sie
 * woanders hinführt. Fragment und Parameter bleiben erhalten: Einladungslinks
 * tragen ihr Token im Fragment.
 */
export function internalPath(url: string | undefined, origin: string): string | null {
  if (!url) return null;
  try {
    const target = new URL(url, origin);
    return target.origin === origin ? `${target.pathname}${target.search}${target.hash}` : null;
  } catch {
    return null;
  }
}
