import express from 'express';
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SERVER_API_VERSION, SERVER_INFO_PATH, serverInfo } from './server-info';

describe('serverInfo', () => {
  let server: Server | undefined;

  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  it('tells any origin that this is Vereint and where to sign in', async () => {
    const app = express().get(
      SERVER_INFO_PATH,
      serverInfo({ keycloakIssuerUri: 'https://auth.example.org/realms/vereint' }),
    );
    server = await new Promise<Server>((ready) => {
      const instance = app.listen(0, '127.0.0.1', () => ready(instance));
    });
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${SERVER_INFO_PATH}`);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(await response.json()).toEqual({ product: 'vereint', apiVersion: SERVER_API_VERSION, authHost: 'auth.example.org' });
  });

  it('matches the version the apps support', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../../../mobile/www/server-address.js'), 'utf8');
    expect(source).toContain(`SUPPORTED_API = ${SERVER_API_VERSION};`);
  });
});
