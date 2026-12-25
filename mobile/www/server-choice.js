import { findServer } from './server-address.js';

const texts = {
  de: {
    title: 'Mit welchem Server?',
    intro: 'Gib die Adresse ein, die du von deiner Gruppe hast, oder füge deinen Einladungslink ein.',
    address: 'Adresse oder Einladungslink',
    check: 'Weiter',
    checking: 'Wird geprüft …',
    cancel: 'Bei {host} bleiben',
    confirmTitle: 'Verbinden?',
    confirmServer: 'Server',
    confirmAuth: 'Anmeldung über',
    confirmHint: 'Verbinde dich nur mit Servern, denen du vertraust. Wer den Server betreibt, sieht, was du dort schreibst.',
    connect: 'Verbinden',
    back: 'Andere Adresse',
    invalid: 'Das ist keine gültige Adresse. Beispiel: verein.example.org',
    unreachable: 'Unter dieser Adresse antwortet kein Vereint-Server. Prüfe die Adresse und deine Internetverbindung.',
    notVereint: 'Unter dieser Adresse läuft kein Vereint.',
    outdatedApp: 'Dieser Server braucht eine neuere Version der App. Bitte aktualisiere sie im Store.',
    failed: 'Verbinden hat nicht geklappt. Bitte versuche es noch einmal.',
  },
  en: {
    title: 'Which server?',
    intro: 'Enter the address your group gave you, or paste your invitation link.',
    address: 'Address or invitation link',
    check: 'Continue',
    checking: 'Checking …',
    cancel: 'Stay on {host}',
    confirmTitle: 'Connect?',
    confirmServer: 'Server',
    confirmAuth: 'Sign-in via',
    confirmHint: 'Only connect to servers you trust. Whoever runs the server can see what you write there.',
    connect: 'Connect',
    back: 'Another address',
    invalid: 'This is not a valid address. Example: verein.example.org',
    unreachable: 'No Vereint server answers at this address. Check the address and your internet connection.',
    notVereint: 'There is no Vereint at this address.',
    outdatedApp: 'This server needs a newer version of the app. Please update it in the store.',
    failed: 'Connecting did not work. Please try again.',
  },
};

const language = /^de/i.test(navigator.language || '') ? 'de' : 'en';
const text = texts[language];
const byId = (id) => document.getElementById(id);
const native = (method, options = {}) => window.Capacitor.nativePromise('VereintServer', method, options);
let found = null;

document.documentElement.lang = language;
for (const element of document.querySelectorAll('[data-text]')) element.textContent = text[element.dataset.text];

function showError(key) {
  byId('error').textContent = key ? text[key] ?? text.failed : '';
  byId('error').hidden = !key;
  byId('address').setAttribute('aria-invalid', String(Boolean(key)));
}

function showConfirm(show) {
  byId('enter').hidden = show;
  byId('confirm').hidden = !show;
  (show ? byId('confirm').querySelector('h1') : byId('address')).focus();
}

byId('enter').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('check');
  showError(null);
  button.disabled = true;
  button.textContent = text.checking;
  try {
    found = await findServer(byId('address').value);
    // Mit Port, falls einer angegeben ist; ähnlich aussehende Buchstaben erscheinen als „xn--…“.
    byId('server').textContent = new URL(found.origin).host;
    byId('auth').textContent = found.authHost;
    showConfirm(true);
  } catch (error) {
    showError(error.message);
    byId('address').focus();
  } finally {
    button.disabled = false;
    button.textContent = text.check;
  }
});

byId('back').addEventListener('click', () => showConfirm(false));

byId('connect').addEventListener('click', async () => {
  try {
    await native('connect', found);
  } catch {
    showConfirm(false);
    showError('failed');
  }
});

byId('cancel').addEventListener('click', () => void native('cancel'));

const { current, link } = await native('status');
// Ein Link von außen, der zu einem anderen Server gehört, steht schon im Feld.
byId('address').value = link || (current ? '' : window.VEREINT_SUGGESTED_SERVER || '');
if (current) {
  byId('cancel').textContent = text.cancel.replace('{host}', new URL(current).host);
  byId('cancel').hidden = false;
}
