/** Browser-Erkennung für Installations- und Push-Hinweise (nur im Browser aufrufen). */

/** iPhone oder iPad; iPadOS meldet sich als Mac mit Touchscreen. */
export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

/** Läuft die App installiert (vom Home-Bildschirm) statt im Browser-Tab? */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

const NATIVE_APP_PATTERN = /\bVereintApp\/(\d+(?:\.\d+)*)/;

/**
 * Version der nativen App (Projekt `mobile/`) oder `null` im Browser und in der
 * PWA. Die App hängt `VereintApp/<Version>` an den User-Agent ihrer WebView.
 */
export function nativeAppVersion(userAgent = globalThis.navigator?.userAgent ?? ''): string | null {
  return NATIVE_APP_PATTERN.exec(userAgent)?.[1] ?? null;
}

export function isNativeApp(userAgent?: string): boolean {
  return nativeAppVersion(userAgent) !== null;
}

export function nativePlatform(): 'ios' | 'android' {
  return isIosDevice() ? 'ios' : 'android';
}
