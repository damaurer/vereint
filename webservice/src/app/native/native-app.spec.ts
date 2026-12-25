import { PLATFORM_ID, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service';
import { KioskModeService } from '../kiosk/kiosk-mode.service';
import { NotificationsApiService } from '../notifications/notifications-api.service';
import { InstallPromptService } from '../pwa/install-prompt.service';
import { PushNotificationsService } from '../pwa/push-notifications.service';
import { PwaService } from '../pwa/pwa.service';
import { BARCODE_SCANNER } from '../scan/barcode-scanner';
import { BarcodeScannerComponent } from '../scan/barcode-scanner.component';
import { NativeAppService } from './native-app.service';
import { NATIVE_PLUGINS } from './native-plugins.token';

const USER_AGENT = 'Mozilla/5.0 (Linux; Android 16; wv) Chrome/143.0.0.0 Mobile VereintApp/1.0.0';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile VereintApp/1.0.0';
const ENDPOINT = 'https://push.example.org/1';
const keys = { p256dh: 'p-key', auth: 'a-key' };

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve));
};

/** Web-App in der WebView der nativen App: erkannt am User-Agent. */
describe('native app', () => {
  let push: Record<string, ReturnType<typeof vi.fn>>;
  let device: Record<string, ReturnType<typeof vi.fn>>;
  let api: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(USER_AGENT);
    push = {
      status: vi.fn(async () => ({ available: true, projectId: 'demo', permission: 'prompt', enabled: false })),
      register: vi.fn(async () => ({ permission: 'granted', registration: { token: ENDPOINT, ...keys } })),
      currentToken: vi.fn(async () => ({ token: ENDPOINT })),
      unregister: vi.fn(async () => undefined),
    };
    device = {
      scannerAvailable: vi.fn(async () => ({ available: true })),
      scan: vi.fn(async () => ({ code: '4006381333931' })),
    };
    api = {
      vapidPublicKey: vi.fn(() => of({ enabled: true, publicKey: 'vapid' })),
      registerSubscription: vi.fn(() => of({})),
      listSubscriptions: vi.fn(() => of([{ id: 's-1', endpoint: ENDPOINT }])),
      deleteSubscription: vi.fn(() => of(undefined)),
      devicePushService: vi.fn(() => of({ enabled: true, projectId: 'demo' })),
      registerDevice: vi.fn(() => of(undefined)),
      removeDevice: vi.fn(() => of(undefined)),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: NotificationsApiService, useValue: api },
        { provide: NATIVE_PLUGINS, useValue: async () => ({ VereintPush: push, VereintDevice: device }) },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('counts as installed and registers no service worker', async () => {
    const register = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register } });
    try {
      const installer = TestBed.inject(InstallPromptService);
      installer.init();
      expect(installer.mode()).toBe('installed');
      expect(await TestBed.inject(PwaService).register()).toBeUndefined();
      expect(register).not.toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as Record<string, unknown>)['serviceWorker'];
    }
  });

  describe('push', () => {
    const iphone = () => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE);
      push['status'].mockResolvedValue({ available: true, projectId: 'demo', permission: 'granted', enabled: true });
      push['register'].mockResolvedValue({ permission: 'granted', registration: { token: 'fid-1', ...keys } });
      push['currentToken'].mockResolvedValue({ token: 'fid-1' });
    };

    it('subscribes Android with the key of the server like a browser and turns off again', async () => {
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe('off');
      expect(api['registerSubscription']).not.toHaveBeenCalled();

      await service.enable();
      expect(service.state()).toBe('on');
      expect(push['register']).toHaveBeenCalledWith({ vapidKey: 'vapid' });
      expect(api['registerSubscription']).toHaveBeenCalledWith({ endpoint: ENDPOINT, ...keys, userAgent: USER_AGENT });

      await service.disable();
      expect(api['deleteSubscription']).toHaveBeenCalledWith('s-1');
      expect(push['unregister']).toHaveBeenCalled();
      expect(service.state()).toBe('off');
    });

    it('registers an iPhone at every start while push is on and turns off again', async () => {
      iphone();
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe('on');
      expect(api['registerDevice']).toHaveBeenCalledExactlyOnceWith({
        platform: 'ios',
        token: 'fid-1',
        ...keys,
        appVersion: '1.0.0',
      });
      await service.disable();
      expect(api['removeDevice']).toHaveBeenCalledWith('fid-1');
    });

    it.each([
      [{ enabled: false, projectId: null }, 'server-unsupported'],
      [{ enabled: true, projectId: 'other' }, 'server-unsupported'],
      [{ enabled: true, projectId: null }, 'on'],
    ])('checks whether the server reaches the iPhone app: %o', async (answer, state) => {
      iphone();
      api['devicePushService'].mockReturnValue(of(answer));
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe(state);
      expect(api['registerDevice']).toHaveBeenCalledTimes(state === 'on' ? 1 : 0);
    });

    it('explains a server without its own key on Android', async () => {
      api['vapidPublicKey'].mockReturnValue(of({ enabled: false, publicKey: '' }));
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe('server-unsupported');
    });

    it('shows missing support and denied permission', async () => {
      push['status'].mockResolvedValue({ available: false, permission: 'prompt', enabled: false });
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe('unsupported');

      push['register'].mockResolvedValue({ permission: 'denied' });
      await service.enable();
      expect(service.state()).toBe('blocked');
      expect(api['registerSubscription']).not.toHaveBeenCalled();
    });

    it('survives an app version without the plugin', async () => {
      push['status'].mockRejectedValue(new Error('not implemented'));
      const service = TestBed.inject(PushNotificationsService);
      await service.sync();
      expect(service.state()).toBe('unsupported');
    });
  });

  describe('scanner', () => {
    const create = async (supported = true) => {
      const start = vi.fn(async () => ({ stop: vi.fn() }));
      TestBed.overrideProvider(BARCODE_SCANNER, { useValue: { supported: () => supported, start } });
      const fixture = TestBed.createComponent(BarcodeScannerComponent);
      const codes: string[] = [];
      fixture.componentInstance.detected.subscribe((code) => codes.push(code));
      fixture.detectChanges();
      await settle();
      fixture.detectChanges();
      return { fixture, codes, start, root: fixture.nativeElement as HTMLElement };
    };

    it('uses the scanner of the system', async () => {
      const { codes, start } = await create();
      expect(codes).toEqual(['4006381333931']);
      expect(start).not.toHaveBeenCalled();
    });

    it('offers another try after cancelling', async () => {
      device['scan'].mockResolvedValueOnce({});
      const { fixture, codes, root } = await create();
      expect(codes).toEqual([]);
      root.querySelector<HTMLButtonElement>('button')!.click();
      await settle();
      fixture.detectChanges();
      expect(codes).toEqual(['4006381333931']);
    });

    it('falls back to the camera on the page', async () => {
      device['scannerAvailable'].mockResolvedValue({ available: false });
      const { start } = await create();
      expect(start).toHaveBeenCalledOnce();
    });

    it('explains a denied camera instead of asking twice', async () => {
      device['scan'].mockRejectedValue(Object.assign(new Error('x'), { code: 'denied' }));
      const { start, root } = await create();
      expect(start).not.toHaveBeenCalled();
      expect(root.querySelector('[role="alert"]')).not.toBeNull();
    });
  });

  describe('opening links', () => {
    it('stays inside the app and keeps the fragment', async () => {
      const navigateByUrl = vi.fn(async () => true);
      const selectStammtisch = vi.fn(async () => true);
      TestBed.overrideProvider(Router, { useValue: { navigateByUrl } });
      TestBed.overrideProvider(KioskModeService, { useValue: { active: signal(false) } });
      TestBed.overrideProvider(AuthService, {
        useValue: { getSession: async () => ({ stammtisch: { id: 'g-1' } }), selectStammtisch },
      });
      const service = TestBed.inject(NativeAppService);
      await service.open(`${location.origin}/register#token`);
      await service.open('https://evil.example.org/register');
      await service.open('/chat', 'g-1');
      expect(navigateByUrl.mock.calls).toEqual([['/register#token'], ['/chat']]);
      expect(selectStammtisch).not.toHaveBeenCalled();
    });
  });
});
