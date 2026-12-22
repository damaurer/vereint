import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filesFor, readConfig } from './configure.mjs';

const env = {
  VEREINT_APP_URL: 'https://app.example.org',
  VEREINT_AUTH_HOST: 'auth.example.org',
  VEREINT_APP_ID: 'org.example.vereint',
};
const firebase = {
  VEREINT_FIREBASE_PROJECT_ID: 'demo',
  VEREINT_FIREBASE_SENDER_ID: '123',
  VEREINT_FIREBASE_API_KEY: 'AIza-demo',
  VEREINT_FIREBASE_APP_ID: '1:123:android:abc',
};

test('erzeugt alle Dateien aus der Umgebung', () => {
  const files = filesFor(readConfig({ ...env, ...firebase, VEREINT_APP_VERSION: '1.4.0', VEREINT_BUILD_NUMBER: '27' }));
  const capacitor = JSON.parse(files['capacitor.config.json']);
  assert.equal(capacitor.server.url, 'https://app.example.org');
  assert.equal(capacitor.appendUserAgent, 'VereintApp/1.4.0');
  assert.equal(capacitor.server.allowNavigation, undefined);
  assert.match(files['android/vereint.properties'], /^appHost=app\.example\.org$/m);
  assert.match(files['android/vereint.properties'], /^versionCode=27$/m);
  assert.match(files['ios/App/Generated.xcconfig'], /^VEREINT_FIREBASE_APP_ID = 1:123:android:abc$/m);
  // `//` beginnt in xcconfig einen Kommentar.
  assert.ok(!files['ios/App/Generated.xcconfig'].includes('//'));
  assert.equal(files['www/app-config.js'], 'window.VEREINT_APP_URL = "https://app.example.org";\n');
});

test('nennt alle fehlenden Werte auf einmal', () => {
  assert.throws(() => readConfig({}), (error) => {
    for (const name of Object.keys(env)) assert.ok(error.message.includes(name));
    return true;
  });
});

test('lehnt unpassende Werte ab', () => {
  const invalid = [
    { VEREINT_APP_URL: 'http://app.example.org' },
    { VEREINT_APP_URL: 'https://app.example.org/pfad' },
    { VEREINT_APP_URL: 'https://app.example.org:8443' },
    { VEREINT_AUTH_HOST: 'https://auth.example.org' },
    { VEREINT_APP_ID: 'org.example.my-app' },
    { VEREINT_APP_VERSION: '1.0' },
    { VEREINT_BUILD_NUMBER: '0' },
    { VEREINT_APP_NAME: 'A\nB=1' },
    { VEREINT_FIREBASE_PROJECT_ID: 'demo' },
  ];
  for (const change of invalid) assert.throws(() => readConfig({ ...env, ...change }), undefined, JSON.stringify(change));
});
