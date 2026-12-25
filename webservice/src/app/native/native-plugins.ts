import { type PluginListenerHandle, registerPlugin } from '@capacitor/core';

/**
 * Schnittstelle zu den eigenen Plugins der nativen App (`mobile/`).
 *
 * Nur per `import()` laden und nur, wenn `isNativeApp()` gilt: Im Browser gibt
 * es die Gegenstücke nicht, und der Code soll nicht im Start-Bundle landen.
 * Änderungen hier immer zusammen mit `mobile/android` und `mobile/ios` machen.
 * Ältere App-Versionen laden dieselbe Web-App; neue Aufrufe müssen deshalb
 * damit rechnen, dass es sie dort noch nicht gibt.
 */
export interface NativePushStatus {
  /** `false`, wenn die App ohne Push-Dienst gebaut wurde oder ein Google-Dienst fehlt. */
  available: boolean;
  /** iOS: Firebase-Projekt, mit dem die App gebaut ist. Nur ein Server mit demselben Projekt erreicht sie direkt. */
  projectId?: string;
  permission: 'granted' | 'denied' | 'prompt';
  /** Hat die Person Mitteilungen auf diesem Gerät eingeschaltet? */
  enabled: boolean;
}

export interface NativePushRegistration {
  /** Android: Adresse beim Push-Dienst wie im Browser. iOS: Kennung der Installation bei Firebase. */
  token: string;
  /** Öffentlicher Geräteschlüssel und Geheimnis nach RFC 8291, base64url. */
  p256dh: string;
  auth: string;
}

export interface VereintPushPlugin {
  status(): Promise<NativePushStatus>;
  /**
   * Fragt bei Bedarf die Erlaubnis ab; ohne Erlaubnis fehlt `registration`. Android
   * braucht den öffentlichen VAPID-Schlüssel des Servers, iOS beachtet ihn nicht.
   */
  register(options: { vapidKey: string }): Promise<{ permission: 'granted' | 'denied'; registration?: NativePushRegistration }>;
  /** Liefert das aktuelle Token, um es am Server abzumelden, ohne Push auszuschalten. */
  currentToken(): Promise<{ token?: string }>;
  /** Schaltet Push auf dem Gerät aus und verwirft Token und Schlüssel. */
  unregister(): Promise<void>;
  addListener(event: 'tokenChanged', listener: () => void): Promise<PluginListenerHandle>;
  /** Tipp auf eine Mitteilung, auch der Tipp, der die App gestartet hat. */
  addListener(
    event: 'opened',
    listener: (data: { url?: string; stammtischId?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export interface VereintDevicePlugin {
  scannerAvailable(): Promise<{ available: boolean }>;
  /** Öffnet den Scanner des Systems. `code` fehlt nach einem Abbruch. */
  scan(): Promise<{ code?: string }>;
  setKeepAwake(options: { on: boolean }): Promise<void>;
}

/** Auswahl des Servers, mit dem die App verbunden ist. Verbinden kann nur ihre eigene Startseite. */
export interface VereintServerPlugin {
  /** Verlässt die Web-App und zeigt die Auswahl. */
  choose(): Promise<void>;
}

export const VereintServer = registerPlugin<VereintServerPlugin>('VereintServer');
export const VereintPush = registerPlugin<VereintPushPlugin>('VereintPush');
export const VereintDevice = registerPlugin<VereintDevicePlugin>('VereintDevice');
