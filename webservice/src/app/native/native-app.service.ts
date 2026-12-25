import { DOCUMENT } from '@angular/common';
import { Injectable, NgZone, effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { App } from '@capacitor/app';
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { AuthService } from '../auth/auth.service';
import { KioskModeService } from '../kiosk/kiosk-mode.service';
import { PushNotificationsService } from '../pwa/push-notifications.service';
import { ThemeService } from '../shell/theme.service';
import { internalPath } from './internal-path';
import { VereintDevice, VereintPush } from './native-plugins';

/**
 * Verbindet die Web-App mit der nativen App: Zurück-Taste, Links von außen,
 * Tipps auf Mitteilungen, Token-Wechsel, Statusleiste und wacher Bildschirm am Theken-Terminal.
 *
 * Wird nur in der nativen App geladen (siehe `app.ts`).
 */
@Injectable({ providedIn: 'root' })
export class NativeAppService {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly push = inject(PushNotificationsService);
  private readonly kiosk = inject(KioskModeService);
  private readonly theme = inject(ThemeService);
  private readonly zone = inject(NgZone);
  private readonly window = inject(DOCUMENT).defaultView!;

  constructor() {
    effect(() => {
      const on = this.kiosk.active();
      untracked(() => void VereintDevice.setKeepAwake({ on }).catch(() => undefined));
    });

    // Symbole der Statusleiste folgen der Darstellung der App, nicht nur der des Systems.
    effect(() => {
      const style = {
        system: SystemBarsStyle.Default,
        light: SystemBarsStyle.Light,
        dark: SystemBarsStyle.Dark,
      }[this.theme.preference()];
      untracked(() => void SystemBars.setStyle({ style }).catch(() => undefined));
    });
  }

  async start(): Promise<void> {
    await Promise.allSettled([
      App.addListener('backButton', ({ canGoBack }) => {
        if (canGoBack) this.window.history.back();
        else void App.minimizeApp();
      }),
      App.addListener('appUrlOpen', ({ url }) => this.zone.run(() => void this.open(url))),
      VereintPush.addListener('opened', ({ url, stammtischId }) =>
        this.zone.run(() => void this.open(url, stammtischId)),
      ),
      VereintPush.addListener('tokenChanged', () => this.zone.run(() => void this.push.refreshNative())),
    ]);
    await this.push.sync();
  }

  /** Öffnet ein Ziel in der App; gehört es zu einer anderen Gruppe, wird sie zuerst gewählt. */
  async open(url: string | undefined, stammtischId?: string): Promise<void> {
    const path = internalPath(url, this.window.location.origin);
    if (!path) return;
    if (stammtischId) {
      const session = await this.auth.getSession();
      if (session && session.stammtisch?.id !== stammtischId && (await this.auth.selectStammtisch(stammtischId))) {
        // Neu laden, damit keine Seite Daten der vorherigen Gruppe zeigt.
        this.window.location.assign(path);
        return;
      }
    }
    await this.router.navigateByUrl(path);
  }
}
