import express from 'express';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type AppLinks, resolveServerEnvironment } from '../config/environment';
import { APP_LINK_PATHS, appLinkRoutes } from './app-links';

const AASA = '/.well-known/apple-app-site-association';
const ASSET_LINKS = '/.well-known/assetlinks.json';

describe('appLinkRoutes', () => {
  let server: Server | undefined;

  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  const start = async (links: AppLinks): Promise<string> => {
    const app = express().use(appLinkRoutes(links));
    server = await new Promise<Server>((ready) => {
      const instance = app.listen(0, '127.0.0.1', () => ready(instance));
    });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('answers 404 without a native app', async () => {
    const base = await start(resolveServerEnvironment({}).appLinks);
    expect((await fetch(base + AASA)).status).toBe(404);
    expect((await fetch(base + ASSET_LINKS)).status).toBe(404);
  });

  it('serves both association files as JSON', async () => {
    const base = await start(
      resolveServerEnvironment({
        APP_LINK_IOS_APP_ID: 'TEAM123456.org.example.vereint',
        APP_LINK_ANDROID_PACKAGE: 'org.example.vereint',
        APP_LINK_ANDROID_SHA256: 'ab:cd, EF:01',
      }).appLinks,
    );

    const ios = await fetch(base + AASA);
    expect(ios.headers.get('content-type')).toContain('application/json');
    const details = (await ios.json()).applinks.details[0];
    expect(details.appIDs).toEqual(['TEAM123456.org.example.vereint']);
    expect(details.components).toContainEqual({ '/': '/register*' });

    const android = await (await fetch(base + ASSET_LINKS)).json();
    expect(android[0].target).toEqual({
      namespace: 'android_app',
      package_name: 'org.example.vereint',
      sha256_cert_fingerprints: ['AB:CD', 'EF:01'],
    });
  });

  it('never claims the login callback, the API or legal pages', () => {
    for (const path of ['/api/auth/callback', '/login/oauth2/code/keycloak', '/impressum', '/agb', '/datenschutz']) {
      expect(APP_LINK_PATHS.some((prefix) => path.startsWith(prefix)), path).toBe(false);
    }
  });

  it('matches the Android manifest', () => {
    const manifest = readFileSync(
      resolve(import.meta.dirname, '../../../../mobile/android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    const prefixes = [...manifest.matchAll(/android:pathPrefix="([^"]+)"/g)].map((match) => match[1]);
    expect(prefixes.sort()).toEqual([...APP_LINK_PATHS].sort());
  });
});
