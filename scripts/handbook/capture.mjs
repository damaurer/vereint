// Nimmt die Screenshots für das Benutzerhandbuch (docs/handbuch) auf.
//
// Voraussetzung: frische lokale Entwicklungsumgebung (siehe README.md in
// diesem Ordner). Das Skript legt zuerst Demo-Daten an (seed.mjs) und
// fotografiert danach jede Ansicht als die Person, die sie im Alltag nutzt.
//
//   node capture.mjs                  # Demo-Daten anlegen und alle Bilder aufnehmen
//   node capture.mjs m-guthaben t-runde # nur ausgewählte Bilder (IDs siehe SHOTS)
//   node capture.mjs --reuse m-chat     # ohne neuen Seed, mit den Daten des letzten Laufs
//
// Der Seed läuft bei jedem Aufruf; deshalb vor jedem Lauf die Datenbanken
// zurücksetzen (siehe README.md).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { useOfflineTiles } from './ersatz-kacheln.mjs';
import { APP_URL, PEOPLE, SCAN_CHOICE_BARCODE, SECOND_GROUP_NAME, apiFor, contextSetup, login, newContext, seedAppData, seedKeycloakUsers, waitForSettled } from './seed.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(HERE, '../../docs/handbuch/bilder');
// Ergebnis des letzten Seeds, damit `--reuse` einzelne Bilder ohne neuen Seed aufnimmt.
const SEED_FILE = join(HERE, '.seed.json');

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const TABLET = { viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 };

const settle = async (page) => {
  await waitForSettled(page);
  await page.waitForTimeout(600);
};

const open = async (page, path) => {
  await page.goto(`${APP_URL}${path}`);
  await settle(page);
};

/** Scrollt eine Überschrift knapp unter die Kopfzeile. */
const scrollToHeading = async (page, text, offset = 72) => {
  const heading = page.getByRole('heading', { name: text }).first();
  const target = (await heading.count()) > 0 ? heading : page.getByText(text, { exact: true }).first();
  await target.evaluate((el, offset) => {
    const top = el.getBoundingClientRect().top + window.scrollY - offset;
    window.scrollTo({ top, behavior: 'instant' });
  }, offset);
  await page.waitForTimeout(300);
};


/** Datum in `offsetDays` Tagen als Wert für ein datetime-local-Feld. */
const localDateTime = (offsetDays, hour) => {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour)}:00`;
};

/** Scrollt ein Element so, dass es `offset` Pixel unter dem oberen Rand steht. */
const scrollToElement = async (locator, offset = 120) => {
  await locator.first().evaluate((el, offset) => {
    let scroller = el.parentElement;
    while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
      scroller = scroller.parentElement;
    }
    if (scroller && scroller.scrollHeight > scroller.clientHeight) {
      scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
    } else {
      window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: 'instant' });
    }
  }, offset);
  await locator.page().waitForTimeout(300);
};

/** Öffnet den Gruppenchat. */
const openClubChat = async (page) => {
  await open(page, '/chat');
  await page.locator('button.chat-conversation[data-type="club"]').first().click();
  await settle(page);
};

/** Chatnachricht mit diesem Text (die Sprechblase). */
const chatMessage = (page, text) => page.locator('[data-message-id], .chat-message, li').filter({ hasText: text }).last();

/** Öffnet am Terminal das laufende Event mit der Strichliste. */
const openTerminal = async (page) => {
  await open(page, '/tablet');
  await page.getByRole('button', { name: 'Auswählen' }).first().click();
  await settle(page);
};

/** Feld der Strichliste: Zeile des Mitglieds, Spalte der Kategorie. */
const tallyCell = (page, member, column) =>
  page.getByRole('button', { name: new RegExp(`^${member}, ${column}:`) });

/**
 * Bildliste. `who` ist die angemeldete Person, `device` die Bildschirmgröße,
 * `run` bereitet die Ansicht vor, das optionale `after` räumt danach auf.
 * `data` enthält IDs aus dem Seed.
 */
const SHOTS = [
  // Erste Schritte
  { id: 'login', who: null, device: PHONE, run: async (page) => open(page, '/') },
  { id: 'start', who: 'member', device: PHONE, run: async (page) => open(page, '/dashboard') },
  {
    id: 'mehr',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/dashboard');
      await page.getByRole('button', { name: 'Mehr' }).click();
      await page.waitForTimeout(500);
    },
  },
  {
    id: 'profil',
    who: 'member',
    device: PHONE,
    run: async (page) => open(page, '/profile'),
  },
  {
    id: 'profil-geraet',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/profile');
      await scrollToHeading(page, 'Sprache', 72);
    },
  },
  {
    // Startdialog beim ersten Öffnen auf einem Gerät: eigene Sitzung ohne „schon gesehen“.
    id: 'start-einrichten',
    who: 'member',
    device: PHONE,
    run: async (_page, _data, { browser }) => {
      const { page } = await login(browser, PEOPLE.member, { ...PHONE, startSetup: true });
      await page.goto(`${APP_URL}/dashboard`);
      await page.getByRole('dialog').first().waitFor();
      await settle(page);
      return page;
    },
  },
  {
    id: 'hilfe',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/hilfe');
      await page.getByRole('searchbox', { name: 'Frage an das Handbuch' }).fill('Wie lade ich Guthaben auf?');
      await page.waitForTimeout(1200);
      await page.locator(':focus').evaluate((el) => el.blur());
      await settle(page);
    },
  },
  {
    id: 'profil-konto-loeschen',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/profile');
      await page.getByRole('button', { name: 'Konto löschen …' }).click();
      await page.getByRole('dialog', { name: 'Konto endgültig löschen?' }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // Rückmeldung „Gespeichert“ unten am Bildschirm, hier nach dem Speichern eines Events.
    id: 'gespeichert',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.wanderung.id}/manage`);
      await page.getByRole('button', { name: 'Stammdaten speichern' }).click();
      await page.getByText('Gespeichert', { exact: false }).first().waitFor();
      await page.waitForTimeout(300);
    },
  },

  // Mitglied
  { id: 'm-events', who: 'member', device: PHONE, run: async (page) => open(page, '/events') },
  {
    id: 'm-event',
    who: 'member',
    device: PHONE,
    run: async (page, data) => open(page, `/events/${data.events.stammtisch.id}`),
  },
  {
    id: 'm-runde',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/runde`);
      await page.getByRole('checkbox', { name: /Jonas/ }).check();
      await page.getByRole('checkbox', { name: /Mia/ }).check();
    },
  },
  {
    id: 'm-event-chat',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}`);
      await scrollToHeading(page, 'Event-Chat');
    },
  },
  {
    id: 'm-event-neu',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/events/new');
      await page.getByRole('textbox', { name: 'Titel' }).fill('Grillabend am Vereinsheim');
      await page.getByRole('textbox', { name: 'Beschreibung' }).fill('Jeder bringt etwas für das Buffet mit, Getränke gibt es an der Theke.');
      await page.getByRole('textbox', { name: 'Ort', exact: true }).fill('Vereinsheim, Terrasse');
      await page.getByLabel('Beginn', { exact: false }).first().fill(localDateTime(10, 18));
      await page.locator(':focus').evaluate((el) => el.blur());
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'm-event-neu-einladen',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/events/new');
      await page.getByRole('checkbox', { name: 'Jonas Keller' }).check();
      await page.getByRole('checkbox', { name: 'Mia Schulz' }).check();
      await scrollToHeading(page, 'Eingeladene', 90);
    },
  },
  {
    id: 'm-event-wiederholung',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/events/new');
      await page.getByRole('textbox', { name: 'Titel' }).fill('Stammtisch');
      await page.getByLabel('Beginn', { exact: false }).first().fill(localDateTime(2, 19));
      await page.locator(':focus').evaluate((el) => el.blur());
      const repeat = page.getByRole('combobox', { name: 'Wiederholen' });
      const weekly = await repeat.locator('option').evaluateAll((options) => options.find((o) => o.textContent.trim().startsWith('Wöchentlich'))?.value);
      await repeat.selectOption(weekly);
      await settle(page);
      await scrollToElement(page.getByRole('group', { name: 'Wiederholung' }), 130);
    },
  },
  {
    // Eventseite eines Serientermins mit Rhythmus und den nächsten Terminen.
    id: 'm-events-serie',
    who: 'member',
    device: PHONE,
    run: async (page, data) => open(page, `/events/${data.events.schafkopf.id}`),
  },
  {
    // Serienchat mit den Zu- und Absage-Zeilen.
    id: 'm-event-chat-zusagen',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.schafkopf.id}`);
      await scrollToHeading(page, 'Event-Chat');
    },
  },
  { id: 'm-chat', who: 'member', device: PHONE, run: async (page) => open(page, '/chat') },
  {
    id: 'm-gruppenchat',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/chat');
      await page.locator('button.chat-conversation[data-type="club"]').first().click();
      await settle(page);
    },
  },
  {
    // „Neue Nachricht“: erst die Art (Gruppe, Event, Direktnachricht), dann wohin.
    id: 'm-direkt',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/chat');
      await page.getByRole('button', { name: 'Neue Nachricht' }).click();
      await settle(page);
    },
  },
  {
    id: 'm-umfrage',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await openClubChat(page);
      await scrollToElement(page.getByText('Wohin geht der Vereinsausflug im Frühjahr?'), 24);
    },
  },
  {
    // Eigene Nachricht antippen, dann „Info“: wer gelesen hat und bei wem sie zugestellt ist.
    id: 'm-nachrichten-info',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await openClubChat(page);
      await page.getByText('Hallo zusammen, die Getränkeliste').click();
      await page.getByRole('button', { name: 'Info' }).click();
      await settle(page);
    },
  },
  {
    id: 'm-melden',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await openClubChat(page);
      const message = page.locator('.chat-message, li, article').filter({ hasText: 'Verkaufe Winterreifen' }).last();
      await message.scrollIntoViewIfNeeded();
      await message.getByRole('button', { name: /Reaktion/ }).first().click();
      await page.getByRole('button', { name: /Melden/ }).last().click();
      await page.getByRole('radio', { name: 'Spam oder Werbung' }).check();
      await page.waitForTimeout(300);
    },
  },
  { id: 'm-statistik', who: 'member', device: PHONE, run: async (page) => open(page, '/statistik') },
  { id: 'm-statistik-ich', who: 'member', device: PHONE, run: async (page) => open(page, '/statistik/ich') },
  {
    id: 'm-statistik-events',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/statistik/gruppe/events');
      await page.getByRole('link', { name: 'Dieses Jahr' }).click();
      await settle(page);
    },
  },
  { id: 'm-statistik-funktionen', who: 'member', device: PHONE, run: async (page) => open(page, '/statistik/funktionen') },
  {
    id: 'm-event-statistik',
    who: 'member',
    device: PHONE,
    run: async (page, data) => open(page, `/events/${data.events.stammtisch.id}/statistik`),
  },
  {
    id: 'profil-statistik',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/profile');
      await scrollToHeading(page, 'Statistik');
    },
  },
  { id: 'm-guthaben', who: 'member', device: PHONE, run: async (page) => open(page, '/wallet') },
  { id: 'm-kaeufe', who: 'member', device: PHONE, run: async (page) => open(page, '/purchases') },
  { id: 'm-mitteilungen', who: 'member', device: PHONE, run: async (page) => open(page, '/notifications') },
  {
    id: 'm-moments',
    who: 'member',
    device: PHONE,
    run: async (page, data) => open(page, `/events/${data.events.stammtisch.id}/moments`),
  },
  {
    id: 'm-moment-reagieren',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/moments`);
      await scrollToHeading(page, 'Prost auf den Vereinsabend!');
      await page.getByText('Schnell reagieren:').first().evaluate((el) => {
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 200, behavior: 'instant' });
      });
      await page.waitForTimeout(300);
    },
  },
  {
    // Timeline mit den Fotos, die der Seed an zwei Reaktionen gehängt hat.
    id: 'm-moment-medien',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/moments`);
      const photos = page.locator('.timeline-media img');
      await photos.first().waitFor();
      await photos.evaluateAll((images) => Promise.all(images.map((img) => img.decode().catch(() => {}))));
      await page.locator('.moment-timeline').evaluate((el) => {
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 72, behavior: 'instant' });
      });
      await page.waitForTimeout(300);
    },
  },
  {
    // Weltkarte aller Moments mit Standort. Ohne Zugriff auf tile.openstreetmap.org
    // mit HANDBOOK_OFFLINE_TILES=1 aufnehmen (Ersatzkacheln, siehe ersatz-kacheln.mjs).
    id: 'm-moments-weltkarte',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/moments');
      await page.getByRole('tab', { name: 'Weltkarte' }).or(page.getByRole('button', { name: 'Weltkarte' })).first().click();
      await settle(page);
      await page.locator('.leaflet-container').first().waitFor();
      // Leaflet lässt bei Retina-Skalierung haarfeine Fugen zwischen den Kacheln.
      await page.addStyleTag({ content: '.leaflet-tile { width: 257px !important; height: 257px !important; }' });
      await page.waitForTimeout(1500);
      await scrollToElement(page.locator('.leaflet-container'), 140);
    },
  },
  { id: 'm-katalog', who: 'member', device: PHONE, run: async (page) => open(page, '/catalog') },
  {
    id: 'm-bezahlen',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await open(page, '/scan');
      await page.getByRole('textbox').first().fill('4001234500011');
    },
  },
  {
    id: 'm-bezahlen-bestaetigen',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await page.getByRole('button', { name: 'Suchen' }).click();
      await settle(page);
    },
  },
  {
    id: 'm-bezahlen-fertig',
    who: 'member',
    device: PHONE,
    run: async (page) => {
      await page.getByRole('button', { name: /bezahlen$/ }).click();
      await settle(page);
    },
  },
  {
    // Ohne laufendes Selbstbedienungs-Event: Getränk nur für die Statistik erfassen.
    // Lena sagt dafür kurz den laufenden Stammtisch ab und danach wieder zu; das
    // Kellerbier steht auf keiner Getränkeliste eines Events.
    id: 'm-bezahlen-fremd',
    who: 'member',
    device: PHONE,
    run: async (page, data) => {
      await apiFor(page.context()).put(`/events/${data.events.stammtisch.id}/rsvp`, { status: 'declined' });
      await open(page, '/scan');
      await page.getByRole('textbox').first().fill(SCAN_CHOICE_BARCODE);
      await page.getByRole('button', { name: 'Suchen' }).click();
      await settle(page);
      await page.getByRole('radio', { name: /Nur in die Statistik/ }).check();
      await page.waitForTimeout(300);
    },
    after: async (page, data) => {
      await apiFor(page.context()).put(`/events/${data.events.stammtisch.id}/rsvp`, { status: 'accepted' });
    },
  },

  // Vorstand
  { id: 'v-uebersicht', who: 'board', device: PHONE, run: async (page) => open(page, '/board') },
  { id: 'v-kasse', who: 'board', device: PHONE, run: async (page) => open(page, '/board/treasury') },
  {
    id: 'v-kassenbuch',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board/treasury');
      await page.getByRole('radio', { name: 'Abbuchen' }).check().catch(() => page.getByText('Abbuchen', { exact: true }).click());
      await scrollToHeading(page, 'Geld zubuchen oder abbuchen', 90);
    },
  },
  {
    id: 'v-kasse-mitglieder',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board/treasury');
      await scrollToHeading(page, 'Mitglieder und Guthaben', 90);
    },
  },
  {
    id: 'v-abrechnung',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board/treasury');
      await page.locator('li').filter({ hasText: 'Stammtisch Oktober' }).getByRole('button', { name: 'Abrechnung' }).click();
      await settle(page);
      await page.getByText('Eventabrechnung', { exact: true }).evaluate((el) => {
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 420, behavior: 'instant' });
      });
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-kasse-buchen',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board/treasury');
      await page.getByText('Lena Hoffmann', { exact: true }).first().click();
      await settle(page);
      await scrollToHeading(page, 'Guthaben aufladen', 330);
    },
  },
  {
    id: 'v-event-teilnehmer',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/manage`);
      await page.getByRole('tab', { name: 'Teilnehmer' }).click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-event-verwalten',
    who: 'board',
    device: PHONE,
    run: async (page, data) => open(page, `/events/${data.events.stammtisch.id}/manage`),
  },
  {
    id: 'v-event-getraenke',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/manage`);
      await page.getByRole('tab', { name: 'Getränke & Speisen' }).click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-event-einladungen',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/manage`);
      await page.getByRole('tab', { name: 'Gäste' }).click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-event-chat',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.stammtisch.id}/manage`);
      await page.getByRole('tab', { name: 'Chat' }).click();
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-katalog-freigabe',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/catalog');
      await page.getByText('Cola Zero 0,33 l').first().evaluate((el) => {
        window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: 'instant' });
      });
      await page.waitForTimeout(300);
    },
  },
  {
    id: 'v-getraenk-bearbeiten',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/catalog');
      await page.locator('article, li, .card').filter({ hasText: 'Helles 0,5 l' }).getByRole('button', { name: 'Bearbeiten' }).first().click();
      await settle(page);
    },
  },
  { id: 'v-getraenkelisten', who: 'board', device: PHONE, run: async (page) => open(page, '/sublists') },
  { id: 'v-strich-kategorien', who: 'board', device: PHONE, run: async (page) => open(page, '/catalog/categories') },
  { id: 'v-bestand', who: 'board', device: PHONE, run: async (page) => open(page, '/catalog/stock') },
  { id: 'v-meldungen', who: 'board', device: PHONE, run: async (page) => open(page, '/meldungen') },
  {
    // Speichern eines Serientermins fragt, welche Termine sich ändern; abgebrochen wird nicht gespeichert.
    id: 'v-serie-aendern',
    who: 'board',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.schafkopf.id}/manage`);
      await page.getByRole('textbox', { name: 'Ort' }).fill('Gasthaus Post, Stüberl');
      await page.getByRole('button', { name: 'Stammdaten speichern' }).click();
      await page.getByRole('dialog', { name: 'Wiederkehrendes Event ändern' }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  { id: 'v-kommunikation', who: 'board', device: PHONE, run: async (page) => open(page, '/board/communications') },
  {
    id: 'v-rundbrief',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board/communications');
      await scrollToHeading(page, 'Meldung verfassen');
    },
  },

  // Administration (am Rechner)
  { id: 'a-mitglieder', who: 'admin', device: DESKTOP, run: async (page) => open(page, '/admin') },
  {
    id: 'a-bearbeiten',
    who: 'admin',
    device: DESKTOP,
    run: async (page) => {
      await open(page, '/admin');
      await page.getByRole('row', { name: /Jonas Keller/ }).getByRole('button', { name: 'Bearbeiten' }).click();
      await settle(page);
      await scrollToHeading(page, 'Jonas Keller bearbeiten', 90);
    },
  },

  {
    id: 'a-einladen',
    who: 'admin',
    device: DESKTOP,
    run: async (page, data) => {
      await open(page, '/admin');
      await page.getByRole('button', { name: /Mitglied einladen/ }).first().click();
      await page.getByPlaceholder('z. B. Anna Neumann').fill('Anna Neumann');
      await page.getByRole('button', { name: 'Link erstellen' }).click();
      await settle(page);
      data.registerLink = await page.getByRole('textbox', { name: 'Einladungslink' }).inputValue().catch(() => null);
    },
  },
  {
    // Rückfrage beim Entfernen; Felix hat noch Guthaben. Nicht bestätigt.
    id: 'a-entfernen',
    who: 'admin',
    device: DESKTOP,
    run: async (page) => {
      await open(page, '/admin');
      await page.getByRole('button', { name: 'Felix Braun aus der Gruppe entfernen' }).click();
      await page.getByRole('dialog').first().waitFor();
      await page.waitForTimeout(400);
    },
  },
  {
    // Löschen eines Serientermins vor dem Start; nicht bestätigt.
    id: 'a-event-loeschen',
    who: 'admin',
    device: PHONE,
    run: async (page, data) => {
      await open(page, `/events/${data.events.schafkopf.id}/manage`);
      await page.getByRole('button', { name: 'Event löschen …' }).click();
      await page.getByRole('dialog', { name: 'Event endgültig löschen?' }).waitFor();
      await page.waitForTimeout(400);
    },
  },
  { id: 'a-plattform', who: 'admin', device: DESKTOP, run: async (page) => open(page, '/plattform') },

  // Thekenterminal (Tablet quer)
  { id: 't-event-waehlen', who: 'theke', device: TABLET, run: async (page) => open(page, '/tablet') },
  {
    // Mehrere Getränke in der Kategorie: die Theke fragt, welches es war.
    id: 't-artikel',
    who: 'theke',
    device: TABLET,
    run: async (page) => {
      await openTerminal(page);
      await tallyCell(page, 'Felix Braun', 'Bier').click();
      await page.waitForTimeout(300);
    },
  },
  { id: 't-strichliste', who: 'theke', device: TABLET, run: async (page) => openTerminal(page) },
  {
    id: 't-strich-rueckgaengig',
    who: 'theke',
    device: TABLET,
    run: async (page) => {
      await openTerminal(page);
      await tallyCell(page, 'Felix Braun', 'Bier').click();
      await page.locator('.picker-card').filter({ hasText: 'Helles' }).click();
      await settle(page);
    },
  },
  {
    // Laufende Runden: nur Anzeige, ausgegeben wird am eigenen Handy.
    id: 't-runde',
    who: 'theke',
    device: TABLET,
    run: async (page) => {
      await openTerminal(page);
      await page.getByRole('button', { name: 'Alle ansehen' }).click();
      await page.waitForTimeout(500);
    },
  },

  // Gast
  {
    // Registrierung über den Einladungslink aus `a-einladen`.
    id: 'g-registrieren',
    who: null,
    device: PHONE,
    run: async (page, data) => {
      await page.goto(data.registerLink);
      await settle(page);
    },
  },
  {
    // Der Einladungslink wird beim Öffnen sofort eingelöst.
    id: 'g-event',
    who: null,
    device: PHONE,
    run: async (page, data) => {
      await page.goto(`${APP_URL}${data.inviteAcceptPath}`);
      await page.waitForURL(/\/guest\//);
      await settle(page);
    },
  },

  // Mehrere Gruppen: Jonas ist in zwei Gruppen, Mia öffnet den Einladungslink der zweiten.
  {
    id: 'gruppe-waehlen',
    who: 'jonas',
    device: PHONE,
    run: async (page) => {
      // Erst eine Gruppe öffnen, damit die Auswahl sie als „Aktuell“ kennzeichnet.
      await open(page, '/gruppen');
      await page.locator('button.st-choice').filter({ hasNotText: SECOND_GROUP_NAME }).first().click();
      await page.waitForURL((url) => !url.pathname.startsWith('/gruppen'));
      await open(page, '/gruppen');
    },
  },
  {
    id: 'g-beitreten-konto',
    who: 'mia',
    device: PHONE,
    run: async (page, data) => {
      await page.goto(`${APP_URL}${data.groupJoinPath}`);
      await page.getByRole('button', { name: 'Dieser Gruppe beitreten' }).waitFor();
      await settle(page);
    },
  },

  // Gruppen und Getränkedatenbank
  { id: 'g-gruppe-eroeffnen', who: null, device: PHONE, run: async (page) => open(page, '/gruppe-eroeffnen') },
  { id: 'a-gruppe', who: 'admin', device: DESKTOP, run: async (page) => open(page, '/gruppe') },
  {
    id: 'a-rollen',
    who: 'admin',
    device: DESKTOP,
    run: async (page) => {
      await open(page, '/gruppe');
      await scrollToHeading(page, 'Rollen & Berechtigungen', 90);
    },
  },
  {
    id: 'a-gruppe-art',
    who: 'admin',
    device: DESKTOP,
    run: async (page) => {
      await open(page, '/gruppe');
      await scrollToHeading(page, 'Art der Gruppe', 90);
    },
  },
  { id: 'v-getraenkedatenbank', who: 'board', device: PHONE, run: async (page) => open(page, '/catalog/library') },
  { id: 'v-moments-verwalten', who: 'board', device: PHONE, run: async (page) => open(page, '/board/moments') },

  { id: 'm-kalender', who: 'member', device: PHONE, run: async (page) => open(page, '/kalender') },
  { id: 'm-freunde', who: 'member', device: PHONE, run: async (page) => open(page, '/freunde') },
  { id: 'm-getraenkestatistik', who: 'member', device: PHONE, run: async (page) => open(page, '/statistik/getraenke') },
  { id: 'm-statistik-uebersicht', who: 'member', device: PHONE, run: async (page) => open(page, '/statistik/uebersicht') },
  { id: 'abgemeldet', who: null, device: PHONE, run: async (page) => open(page, '/auth/logged-out') },
  { id: 'fehler-404', who: 'member', device: PHONE, run: async (page) => open(page, '/404') },
  { id: 'fehler-403', who: 'member', device: PHONE, run: async (page) => open(page, '/403') },

  // Kiosk-Modus: zuletzt, weil das Terminal danach gesperrt bleibt.
  {
    id: 't-kiosk-start',
    who: 'theke',
    device: TABLET,
    run: async (page) => {
      await openTerminal(page);
      await page.getByRole('button', { name: 'Kiosk-Modus starten' }).click();
      await page.waitForTimeout(400);
      const fields = page.locator('.kiosk-start-form input');
      await fields.nth(0).fill('Theke Vereinsheim');
      await fields.nth(1).fill('2468');
      await fields.nth(2).fill('2468');
      await page.waitForTimeout(300);
    },
  },
  {
    id: 't-kiosk-entsperren',
    who: 'theke',
    device: TABLET,
    run: async (page) => {
      await page.locator('.kiosk-start-form').getByRole('button', { name: /starten/i }).last().click();
      await settle(page);
      await page.getByRole('button', { name: 'Kiosk-Modus verlassen' }).click().catch(() => {});
      await page.waitForTimeout(500);
    },
  },
  {
    id: 'v-kiosk-geraete',
    who: 'board',
    device: PHONE,
    run: async (page) => {
      await open(page, '/board');
      await page.getByRole('button', { name: /Kiosk-Geräte/ }).click();
      await page.waitForTimeout(800);
    },
  },
];

async function main() {
  const reuse = process.argv.includes('--reuse');
  const only = process.argv.slice(2).filter((arg) => arg !== '--reuse');

  await mkdir(OUT_DIR, { recursive: true });
  // Ohne Zugriff auf tile.openstreetmap.org: Kartenkacheln selbst zeichnen.
  if (process.env.HANDBOOK_OFFLINE_TILES === '1') contextSetup.push(useOfflineTiles);
  await seedKeycloakUsers();

  // --lang: Datums- und Zeitfelder des Browsers im deutschen Format.
  const browser = await chromium.launch({
    args: ['--lang=de-DE'],
    env: { ...process.env, LANG: 'de_DE.UTF-8', LANGUAGE: 'de' },
    // Optional ein vorhandenes Chromium, falls Playwright keinen eigenen Browser installiert hat.
    ...(process.env.HANDBOOK_CHROMIUM ? { executablePath: process.env.HANDBOOK_CHROMIUM } : {}),
  });
  try {
    let data;
    if (reuse) {
      data = JSON.parse(await readFile(SEED_FILE, 'utf8'));
    } else {
      const seedSessions = {};
      for (const [key, person] of Object.entries(PEOPLE)) seedSessions[key] = await login(browser, person);
      data = await seedAppData(seedSessions);
      for (const session of Object.values(seedSessions)) await session.context.close();
      await writeFile(SEED_FILE, JSON.stringify(data));
    }

    // Je Person und Gerät eine angemeldete Sitzung, wiederverwendet über alle Bilder.
    const sessions = new Map();
    const pageFor = async (who, device) => {
      const key = `${who ?? 'anon'}:${device.viewport.width}`;
      if (!sessions.has(key)) {
        if (who) {
          sessions.set(key, (await login(browser, PEOPLE[who], device)).page);
        } else {
          const context = await newContext(browser, device);
          sessions.set(key, await context.newPage());
        }
      }
      return sessions.get(key);
    };

    const failed = [];
    for (const shot of SHOTS) {
      if (only.length && !only.includes(shot.id)) continue;
      const page = shot.who
        ? await pageFor(shot.who, shot.device)
        : await (await newContext(browser, shot.device)).newPage();
      try {
        const returned = await shot.run(page, data, { browser });
        const target = returned && typeof returned.screenshot === 'function' ? returned : page;
        await target.screenshot({ path: join(OUT_DIR, `${shot.id}.png`), fullPage: shot.fullPage ?? false });
        if (target !== page) await target.context().close();
        console.log(`✓ ${shot.id}`);
      } catch (error) {
        // Weiter mit den übrigen Bildern; fehlgeschlagene lassen sich mit --reuse einzeln nachholen.
        failed.push(shot.id);
        console.error(`✗ ${shot.id}: ${error.message.split('\n')[0]}`);
      }
      if (shot.after) await shot.after(page, data).catch(() => {});
    }
    if (failed.length) {
      console.error(`Nicht aufgenommen: ${failed.join(' ')}`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

await main();
