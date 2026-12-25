import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NATIVE_PLUGINS } from '../native/native-plugins.token';
import { SERVER_COOKIE, parseServerAddress, rememberedServer } from './server-address';
import { ServerChoiceComponent } from './server-choice.component';

describe('parseServerAddress', () => {
  it('accepts hosts, addresses and copied links, always with HTTPS', () => {
    expect(parseServerAddress(' verein.example.org ')).toBe('https://verein.example.org');
    expect(parseServerAddress('http://Verein.example.org/dashboard?x=1')).toBe('https://verein.example.org');
    expect(parseServerAddress('verein.example.org:8443')).toBe('https://verein.example.org:8443');
    // Ähnlich aussehende Buchstaben werden sichtbar.
    expect(parseServerAddress('vereіn.example.org')).toMatch(/^https:\/\/xn--/);
  });

  it('rejects everything else', () => {
    for (const input of ['', 'verein', 'a b.example.org', 'javascript:alert(1)', 'ftp://a.example.org', 'https://a.example.org@evil.test', '//']) {
      expect(parseServerAddress(input), input).toBeNull();
    }
  });

  it('checks the cookie like an input', () => {
    expect(rememberedServer(`a=1; ${SERVER_COOKIE}=${encodeURIComponent('https://b.example.org')}`)).toBe('https://b.example.org');
    expect(rememberedServer(`${SERVER_COOKIE}=${encodeURIComponent('javascript:alert(1)')}`)).toBeNull();
    expect(rememberedServer(undefined)).toBeNull();
  });
});

describe('ServerChoiceComponent', () => {
  const choose = vi.fn(async () => undefined);
  let goTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.cookie = `${SERVER_COOKIE}=; Path=/; Max-Age=0`;
    choose.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: NATIVE_PLUGINS, useValue: async () => ({ VereintServer: { choose } }) },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  const create = async () => {
    const fixture = TestBed.createComponent(ServerChoiceComponent);
    goTo = vi.fn();
    (fixture.componentInstance as unknown as { goTo: unknown }).goTo = goTo;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const enter = async (value: string) => {
      const input = root.querySelector('input')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      root.querySelector('form')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      await fixture.whenStable();
    };
    return { fixture, root, enter };
  };

  it('remembers the server and offers it next time', async () => {
    const { enter } = await create();
    await enter('verein.example.org');
    expect(goTo).toHaveBeenCalledWith('https://verein.example.org/');

    const again = await create();
    const button = again.root.querySelector<HTMLButtonElement>('#server-continue')!;
    expect(button.textContent).toContain('verein.example.org');
    button.click();
    expect(goTo).toHaveBeenCalledWith('https://verein.example.org/');

    again.root.querySelector<HTMLAnchorElement>('#server-stay')!.dispatchEvent(new Event('click'));
    expect(rememberedServer(document.cookie)).toBeNull();
  });

  it('explains an invalid address and stays', async () => {
    const { root, enter } = await create();
    await enter('kein server');
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(goTo).not.toHaveBeenCalled();
    expect(rememberedServer(document.cookie)).toBeNull();
  });

  it('hands over to the choice of the native app', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Chrome/143 Mobile VereintApp/1.0.0');
    await create();
    await vi.waitFor(() => expect(choose).toHaveBeenCalledOnce());
  });
});
