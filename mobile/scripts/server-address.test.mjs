import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findServer, parseServerInput } from '../www/server-address.js';

const info = { product: 'vereint', apiVersion: 1, authHost: 'auth.example.org' };
const answer = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const failsWith = (promise, message) => assert.rejects(promise, { message });

test('versteht Hosts, Adressen und Einladungslinks', () => {
  assert.deepEqual(parseServerInput(' Verein.example.org '), { origin: 'https://verein.example.org', path: '' });
  assert.deepEqual(parseServerInput('http://verein.example.org/dashboard'), { origin: 'https://verein.example.org', path: '' });
  assert.deepEqual(parseServerInput('https://verein.example.org:8443/register#tok-1'), {
    origin: 'https://verein.example.org:8443',
    path: '/register#tok-1',
  });
});

test('lehnt andere Eingaben ab', () => {
  for (const input of ['', 'localhost', 'a b.example.org', 'javascript:alert(1)', 'capacitor://localhost', 'https://a.example.org@evil.test']) {
    assert.equal(parseServerInput(input), null, input);
  }
});

test('erkennt einen Vereint-Server an seiner Auskunft', async () => {
  let asked;
  const found = await findServer('verein.example.org/register#x', async (url, options) => {
    asked = { url, credentials: options.credentials };
    return new Response(JSON.stringify(info));
  });
  assert.deepEqual(asked, { url: 'https://verein.example.org/api/server-info', credentials: 'omit' });
  assert.deepEqual(found, { origin: 'https://verein.example.org', path: '/register#x', authHost: 'auth.example.org' });
});

test('nennt den Grund, wenn es nicht geht', async () => {
  await failsWith(findServer('nichts'), 'invalid');
  await failsWith(findServer('a.example.org', async () => { throw new TypeError('network'); }), 'unreachable');
  await failsWith(findServer('a.example.org', async () => new Response('<html>')), 'unreachable');
  await failsWith(findServer('a.example.org', answer({}, 404)), 'notVereint');
  await failsWith(findServer('a.example.org', answer({ product: 'anders' })), 'notVereint');
  await failsWith(findServer('a.example.org', answer({ ...info, authHost: 'evil.test/x' })), 'notVereint');
  await failsWith(findServer('a.example.org', answer({ ...info, apiVersion: 2 })), 'outdatedApp');
});
