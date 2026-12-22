/**
 * Erzeugt aus den Umgebungsvariablen VEREINT_* alles, was einen Build
 * unterscheidet. Mit welchem Server sich die App verbindet, wählt die Person
 * selbst. Das Repo kennt keine Adressen und keine App-ID; die erzeugten Dateien
 * stehen in .gitignore.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REQUIRED = {
  VEREINT_APP_ID: 'App-ID für beide Stores, z. B. org.example.vereint',
};

// Reservierte Endung (RFC 2606): Ohne eigenen Server verknüpft sich die App mit keiner Seite.
const NO_HOST = 'vereint.invalid';

const FIREBASE = [
  'VEREINT_FIREBASE_PROJECT_ID',
  'VEREINT_FIREBASE_SENDER_ID',
  'VEREINT_FIREBASE_API_KEY',
  'VEREINT_FIREBASE_APP_ID',
];

const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
// Android erlaubt keinen Bindestrich, iOS keinen Unterstrich; so passt die ID in beide Stores.
const APP_ID = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/i;

/** Prüft die Umgebung und liefert die Werte oder wirft mit allen Fehlern auf einmal. */
export function readConfig(env) {
  const get = (name) => env[name]?.trim() ?? '';
  const errors = [];
  const check = (ok, message) => ok || errors.push(message);

  for (const [name, meaning] of Object.entries(REQUIRED)) check(get(name), `${name} fehlt (${meaning})`);

  let url;
  if (get('VEREINT_APP_URL')) {
    try {
      url = new URL(get('VEREINT_APP_URL'));
      check(
        url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.port,
        'VEREINT_APP_URL muss nur aus https:// und dem Host bestehen',
      );
    } catch {
      errors.push('VEREINT_APP_URL ist keine gültige Adresse');
    }
  }
  check(
    Boolean(get('VEREINT_APP_URL')) === Boolean(get('VEREINT_AUTH_HOST')),
    'VEREINT_APP_URL und VEREINT_AUTH_HOST gehören zusammen: beide setzen oder keine',
  );
  if (get('VEREINT_AUTH_HOST')) {
    check(HOST.test(get('VEREINT_AUTH_HOST')), 'VEREINT_AUTH_HOST muss ein Host ohne https:// und Pfad sein');
  }
  if (get('VEREINT_APP_ID')) {
    check(APP_ID.test(get('VEREINT_APP_ID')), 'VEREINT_APP_ID darf nur Buchstaben, Ziffern und Punkte enthalten');
  }

  const name = get('VEREINT_APP_NAME') || 'Vereint';
  check(/^[\p{L}\p{N} .-]{1,30}$/u.test(name), 'VEREINT_APP_NAME: höchstens 30 Buchstaben, Ziffern, Leerzeichen');
  const version = get('VEREINT_APP_VERSION') || '0.0.0';
  check(/^\d+\.\d+\.\d+$/.test(version), 'VEREINT_APP_VERSION muss die Form 1.2.3 haben');
  const build = get('VEREINT_BUILD_NUMBER') || '1';
  check(/^[1-9]\d{0,8}$/.test(build), 'VEREINT_BUILD_NUMBER muss eine positive ganze Zahl sein');

  // Ohne Firebase lässt sich die App bauen, sie bietet dann keine Mitteilungen an.
  const [projectId, senderId, apiKey, firebaseAppId] = FIREBASE.map(get);
  const given = FIREBASE.filter((key) => get(key));
  check(
    given.length === 0 || given.length === FIREBASE.length,
    `Firebase ist nur teilweise gesetzt, es fehlt: ${FIREBASE.filter((key) => !get(key)).join(', ')}`,
  );
  for (const key of given) check(/^[\w:.-]+$/.test(get(key)), `${key} enthält unerlaubte Zeichen`);

  if (errors.length) throw new Error(errors.join('\n'));
  return {
    suggestedServer: url?.origin ?? '',
    linkHost: url?.hostname ?? NO_HOST,
    passkeyHost: get('VEREINT_AUTH_HOST') || NO_HOST,
    appId: get('VEREINT_APP_ID'),
    name,
    version,
    build,
    firebase: { projectId, senderId, apiKey, appId: firebaseAppId },
  };
}

/** Inhalt der erzeugten Dateien, nach Pfad relativ zu `mobile/`. */
export function filesFor(config) {
  const { firebase } = config;
  const capacitor = {
    appId: config.appId,
    appName: config.name,
    webDir: 'www',
    // Kennung für Web-App und BFF, siehe webservice/src/app/pwa/platform.ts.
    appendUserAgent: `VereintApp/${config.version}`,
    // Den gewählten Server setzt die App beim Start als `url` ein (ServerStore). Der Host der
    // Anmeldung steht bewusst nicht in allowNavigation: Dann dürften seine Seiten die Plugins
    // der App aufrufen. AuthHostPlugin lässt ihn ohne das zu.
    server: { errorPath: 'offline.html' },
    android: { minWebViewVersion: 111 },
    // Mitteilungen behandelt PushCenter selbst.
    ios: { contentInset: 'never', handleApplicationNotifications: false },
    plugins: { SystemBars: { initialViewportFitValueHint: 'cover' } },
  };
  const properties = {
    appId: config.appId,
    appName: config.name,
    versionName: config.version,
    versionCode: config.build,
    linkHost: config.linkHost,
    firebaseProjectId: firebase.projectId,
    firebaseSenderId: firebase.senderId,
    firebaseApiKey: firebase.apiKey,
    firebaseAppId: firebase.appId,
  };
  const xcconfig = {
    VEREINT_APP_ID: config.appId,
    VEREINT_APP_NAME: config.name,
    VEREINT_LINK_HOST: config.linkHost,
    VEREINT_PASSKEY_HOST: config.passkeyHost,
    VEREINT_FIREBASE_PROJECT_ID: firebase.projectId,
    VEREINT_FIREBASE_SENDER_ID: firebase.senderId,
    VEREINT_FIREBASE_API_KEY: firebase.apiKey,
    VEREINT_FIREBASE_APP_ID: firebase.appId,
    MARKETING_VERSION: config.version,
    CURRENT_PROJECT_VERSION: config.build,
  };
  const lines = (entries, separator) =>
    Object.entries(entries)
      .map(([key, value]) => `${key}${separator}${value}\n`)
      .join('');
  return {
    'capacitor.config.json': `${JSON.stringify(capacitor, null, 2)}\n`,
    'www/app-config.js': `window.VEREINT_SUGGESTED_SERVER = ${JSON.stringify(config.suggestedServer)};\n`,
    'android/vereint.properties': lines(properties, '='),
    'ios/App/Generated.xcconfig': lines(xcconfig, ' = '),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // iOS und Android haben in Firebase eigene App-IDs und Schlüssel; der Build setzt die passenden.
  try {
    for (const [path, content] of Object.entries(filesFor(readConfig(process.env)))) {
      writeFileSync(new URL(`../${path}`, import.meta.url), content);
    }
  } catch (error) {
    console.error(`App nicht eingerichtet:\n${error.message}\n\nAnleitung: mobile/README.md`);
    process.exitCode = 1;
  }
}
