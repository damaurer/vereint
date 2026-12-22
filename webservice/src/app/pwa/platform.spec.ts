import { describe, expect, it } from 'vitest';
import { isNativeApp, nativeAppVersion } from './platform';

const SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const IOS_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 VereintApp/1.2.0';
const ANDROID_APP =
  'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 VereintApp/2';

describe('nativeAppVersion', () => {
  it('reads the version of the native app from the user agent', () => {
    expect(nativeAppVersion(IOS_APP)).toBe('1.2.0');
    expect(nativeAppVersion(ANDROID_APP)).toBe('2');
    expect(isNativeApp(IOS_APP)).toBe(true);
  });

  it('is null in browsers and for look-alikes', () => {
    expect(nativeAppVersion(SAFARI)).toBeNull();
    expect(nativeAppVersion(`${SAFARI} NotVereintApp/1.0`)).toBeNull();
    expect(nativeAppVersion('')).toBeNull();
    expect(isNativeApp(SAFARI)).toBe(false);
  });
});
