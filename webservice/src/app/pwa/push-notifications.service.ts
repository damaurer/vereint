import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { translate } from '../i18n/i18n.service';
import { NotificationsApiService } from '../notifications/notifications-api.service';
import { NATIVE_PLUGINS } from '../native/native-plugins.token';
import { isIosDevice, isNativeApp, isStandalone, nativeAppVersion, nativePlatform } from './platform';

/**
 * Push-Zustand dieses Geräts.
 *
 * - `unsupported`: Browser kann kein Web Push bzw. die App hat keinen Push-Dienst.
 * - `server-unsupported`: Der Server kann an diese native App nicht senden.
 * - `needs-install`: iPhone/iPad; Push geht erst in der installierten App.
 * - `blocked`: Mitteilungen wurden im Browser bzw. für die App abgelehnt.
 * - `off` / `on`: Opt-in möglich bzw. aktiv.
 */
export type PushState =
  | 'unknown'
  | 'unsupported'
  | 'server-unsupported'
  | 'needs-install'
  | 'blocked'
  | 'off'
  | 'on';

export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function sameKey(current: ArrayBuffer | null | undefined, expected: Uint8Array): boolean {
  if (!current) return true; // Nicht jeder Browser legt den Schlüssel offen.
  const bytes = new Uint8Array(current);
  return (
    bytes.length === expected.length && bytes.every((value, index) => value === expected[index])
  );
}

/**
 * Opt-in für Web-Push-Mitteilungen auf diesem Gerät.
 *
 * Maßgeblich ist das Abonnement des Browsers, nicht die Serverliste: Ein Mitglied
 * kann Push auf dem Handy aktiv und am Laptop aus haben. Beim Start gleicht
 * [sync] ein vorhandenes Abonnement mit dem Server ab und erneuert es, wenn sich
 * der VAPID-Schlüssel geändert hat.
 */
@Injectable({ providedIn: 'root' })
export class PushNotificationsService {
  private readonly api = inject(NotificationsApiService);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly nativePlugins = inject(NATIVE_PLUGINS);

  readonly state = signal<PushState>('unknown');
  readonly busy = signal(false);
  readonly message = signal<string | null>(null);

  private initialized?: Promise<void>;

  /** Ermittelt den Zustand und gleicht ein vorhandenes Abonnement ab (einmalig). */
  sync(): Promise<void> {
    this.initialized ??= this.detect(true);
    return this.initialized;
  }

  async enable(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      if (isNativeApp()) {
        await this.enableNative();
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.state.set(permission === 'denied' ? 'blocked' : 'off');
        this.message.set(translate('pwa.push.message.permissionDenied'));
        return;
      }
      const key = await this.serverKey();
      if (!key) {
        this.message.set(translate('pwa.push.message.serverDisabled'));
        return;
      }
      const registration = await this.registration();
      if (!registration) {
        this.message.set(
          translate('pwa.push.message.notReady'),
        );
        return;
      }
      const subscription = await this.subscribe(registration, key);
      await this.register(subscription);
      this.state.set('on');
      this.message.set(translate('pwa.push.message.enabled'));
    } catch {
      this.message.set(
        translate('pwa.push.message.enableFailed'),
      );
    } finally {
      this.busy.set(false);
    }
  }

  async disable(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      if (isNativeApp()) {
        await this.disableNative();
        return;
      }
      const registration = await this.registration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await this.removeSubscription(subscription.endpoint);
        await subscription.unsubscribe();
      }
      this.state.set('off');
      this.message.set(translate('pwa.push.message.disabled'));
    } catch {
      this.message.set(
        translate('pwa.push.message.disableFailed'),
      );
    } finally {
      this.busy.set(false);
    }
  }

  private async detect(syncWithServer: boolean): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    if (isNativeApp()) {
      await this.detectNative();
      return;
    }

    const supported =
      'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!supported) {
      this.state.set(isIosDevice() && !isStandalone() ? 'needs-install' : 'unsupported');
      return;
    }
    if (Notification.permission === 'denied') {
      this.state.set('blocked');
      return;
    }

    const registration = await this.registration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription || Notification.permission !== 'granted') {
      this.state.set('off');
      return;
    }

    this.state.set('on');
    if (syncWithServer && registration) {
      try {
        await this.refresh(registration, subscription);
      } catch {
        // Abgleich ist optional; der nächste Start versucht es erneut.
      }
    }
  }

  /** Neues Token vom Push-Dienst oder neue Anmeldung: Gerät erneut am Server melden. */
  async refreshNative(): Promise<void> {
    if (this.state() !== 'on') return;
    try {
      await this.registerNative();
    } catch {
      // Abgleich ist optional; der nächste Start versucht es erneut.
    }
  }

  private async detectNative(): Promise<void> {
    try {
      const { VereintPush } = await this.nativePlugins();
      const status = await VereintPush.status();
      if (!status.available) this.state.set('unsupported');
      else if (!(await this.serverReachesApp(status.projectId))) this.state.set('server-unsupported');
      else if (status.permission === 'denied') this.state.set('blocked');
      else this.state.set(status.enabled && status.permission === 'granted' ? 'on' : 'off');
    } catch {
      this.state.set('unsupported');
      return;
    }
    await this.refreshNative();
  }

  /**
   * Android nimmt Mitteilungen von jedem Server mit VAPID-Schlüssel an, wie ein
   * Browser. iOS nimmt nur an, was der Herausgeber der App schickt.
   */
  private async serverReachesApp(projectId: string | undefined): Promise<boolean> {
    try {
      if (nativePlatform() === 'android') return (await this.vapidKey()) !== null;
      const service = await firstValueFrom(this.api.devicePushService());
      return service.enabled && (!service.projectId || service.projectId === projectId);
    } catch {
      return true; // Kein Netz: Der letzte Stand gilt weiter.
    }
  }

  private async enableNative(): Promise<void> {
    const { permission, registered } = await this.registerNative();
    if (!registered) {
      this.state.set(permission === 'denied' ? 'blocked' : 'off');
      this.message.set(translate('pwa.push.message.permissionDenied'));
      return;
    }
    this.state.set('on');
    this.message.set(translate('pwa.push.message.enabled'));
  }

  private async disableNative(): Promise<void> {
    const { VereintPush } = await this.nativePlugins();
    const { token } = await VereintPush.currentToken();
    if (token) {
      if (nativePlatform() === 'android') await this.removeSubscription(token);
      else await firstValueFrom(this.api.removeDevice(token));
    }
    await VereintPush.unregister();
    this.state.set('off');
    this.message.set(translate('pwa.push.message.disabled'));
  }

  private async registerNative(): Promise<{ permission: 'granted' | 'denied'; registered: boolean }> {
    const { VereintPush } = await this.nativePlugins();
    const android = nativePlatform() === 'android';
    const vapidKey = android ? await this.vapidKey() : '';
    if (vapidKey === null) throw new Error('push disabled on server');
    const { permission, registration } = await VereintPush.register({ vapidKey });
    if (permission !== 'granted' || !registration) return { permission, registered: false };

    const { token, p256dh, auth } = registration;
    if (android) {
      const userAgent = navigator.userAgent.slice(0, 512);
      await firstValueFrom(this.api.registerSubscription({ endpoint: token, p256dh, auth, userAgent }));
    } else {
      await firstValueFrom(
        this.api.registerDevice({ platform: 'ios', token, p256dh, auth, appVersion: nativeAppVersion() }),
      );
    }
    return { permission, registered: true };
  }

  private async removeSubscription(endpoint: string): Promise<void> {
    const serverSide = await firstValueFrom(this.api.listSubscriptions());
    const match = serverSide.find((item) => item.endpoint === endpoint);
    if (match) await firstValueFrom(this.api.deleteSubscription(match.id));
  }

  /** Meldet das Abonnement erneut an und tauscht es bei geändertem Serverschlüssel. */
  private async refresh(
    registration: ServiceWorkerRegistration,
    subscription: PushSubscription,
  ): Promise<void> {
    const key = await this.serverKey();
    if (!key) return;
    let current = subscription;
    if (!sameKey(subscription.options?.applicationServerKey, key)) {
      await subscription.unsubscribe();
      current = await this.subscribe(registration, key);
    }
    await this.register(current);
  }

  private async serverKey(): Promise<Uint8Array<ArrayBuffer> | null> {
    const key = await this.vapidKey();
    return key ? base64UrlToBytes(key) : null;
  }

  private async vapidKey(): Promise<string | null> {
    const vapid = await firstValueFrom(this.api.vapidPublicKey());
    return (vapid.enabled && vapid.publicKey) || null;
  }

  private subscribe(
    registration: ServiceWorkerRegistration,
    key: Uint8Array<ArrayBuffer>,
  ): Promise<PushSubscription> {
    return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  }

  private async register(subscription: PushSubscription): Promise<void> {
    const json = subscription.toJSON();
    await firstValueFrom(
      this.api.registerSubscription({
        endpoint: subscription.endpoint,
        p256dh: json.keys?.['p256dh'] ?? '',
        auth: json.keys?.['auth'] ?? '',
        userAgent: navigator.userAgent.slice(0, 512),
      }),
    );
  }

  /** Wartet höchstens kurz auf den Service Worker, statt ewig zu hängen. */
  private async registration(): Promise<ServiceWorkerRegistration | undefined> {
    const ready = navigator.serviceWorker.ready;
    const timeout = new Promise<undefined>((resolve) =>
      setTimeout(() => resolve(undefined), 10_000),
    );
    return Promise.race([ready, timeout]);
  }
}
