/**
 * Textaufbereitung der Hilfe-Suche: Kleinschreibung, Umlaute, Stammformen,
 * Füllwörter und Synonyme. Handbuch und Frage laufen durch dieselben Schritte,
 * deshalb müssen die Regeln nur in sich stimmig sein, nicht sprachlich perfekt.
 */

/** Vereinheitlicht Schreibweisen: `Getränke`, `Getraenke` und `getranke` werden gleich. */
export function foldText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ae/g, 'a')
    .replace(/oe/g, 'o')
    .replace(/ue/g, 'u')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '');
}

/**
 * Stammform nach CISTEM (Weißweiler/Fraser 2017), vereinfacht: Endungen wie
 * `-en`, `-er`, `-em`, `-nd`, `-e`, `-s`, `-n` und ein `ge-` am Anfang fallen weg. Anders als im
 * Original bleibt ein `-t` stehen, weil ohne Groß- und Kleinschreibung sonst
 * Substantive wie „Event“ zerfallen.
 * Erwartet bereits mit {@link foldText} aufbereiteten Text.
 */
export function stem(word: string): string {
  let w = word;
  if (w.length >= 6 && w.startsWith('ge')) w = w.slice(2);
  w = w.replace(/sch/g, '$').replace(/ei/g, '%').replace(/ie/g, '&');
  w = w.replace(/(.)\1/g, '$1*');
  while (w.length > 3) {
    if (w.length > 5 && /(em|er|nd)$/.test(w)) w = w.slice(0, -2);
    else if (/[esn]$/.test(w)) w = w.slice(0, -1);
    else break;
  }
  return w.replace(/(.)\*/g, '$1$1').replace(/&/g, 'ie').replace(/%/g, 'ei').replace(/\$/g, 'sch');
}

/** Füllwörter, die nichts über den gesuchten Inhalt sagen (deutsch und englisch). */
const STOPWORDS = new Set(
  [
    'aber',
    'alle',
    'als',
    'am',
    'an',
    'auch',
    'auf',
    'aus',
    'bei',
    'bin',
    'bis',
    'bitte',
    'da',
    'damit',
    'dann',
    'das',
    'dass',
    'dem',
    'den',
    'der',
    'des',
    'die',
    'dies',
    'diese',
    'dieser',
    'dir',
    'doch',
    'du',
    'durch',
    'ein',
    'eine',
    'einem',
    'einen',
    'einer',
    'eines',
    'es',
    'etwas',
    'fur',
    'gibt',
    'geht',
    'hab',
    'habe',
    'haben',
    'hat',
    'hier',
    'ich',
    'ihr',
    'im',
    'in',
    'ist',
    'ja',
    'jetzt',
    'kann',
    'kannst',
    'konnen',
    'man',
    'mein',
    'meine',
    'meinem',
    'meinen',
    'meiner',
    'mich',
    'mir',
    'mit',
    'muss',
    'nach',
    'nicht',
    'noch',
    'nur',
    'ob',
    'oder',
    'so',
    'soll',
    'sie',
    'sind',
    'um',
    'und',
    'uns',
    'unter',
    'vom',
    'von',
    'vor',
    'was',
    'welche',
    'wenn',
    'wer',
    'werden',
    'wie',
    'wieso',
    'will',
    'wir',
    'wird',
    'wo',
    'woher',
    'wohin',
    'zu',
    'zum',
    'zur',
    'jemand',
    'jemanden',
    'jemandem',
    'mal',
    'machen',
    'mache',
    'macht',
    'gemacht',
    'tun',
    'sehen',
    'sieht',
    'siehst',
    'ansehen',
    'anschauen',
    'angucken',
    'gucken',
    'finden',
    'finde',
    'zeigen',
    'anzeigen',
    'gerade',
    'eigentlich',
    'immer',
    'irgendwie',
    'irgendwo',
    'a',
    'an',
    'and',
    'are',
    'can',
    'do',
    'does',
    'for',
    'how',
    'i',
    'in',
    'is',
    'it',
    'my',
    'of',
    'on',
    'or',
    'the',
    'to',
    'what',
    'where',
    'who',
    'why',
    'with',
    'you',
  ].map(foldText),
);

/** Zerlegt Text in Wörter (aufbereitet, ohne Füllwörter, mindestens zwei Zeichen). */
export function words(text: string): string[] {
  return (foldText(text).match(/[a-z0-9]+/g) ?? []).filter(
    (word) => word.length > 1 && !STOPWORDS.has(word),
  );
}

/**
 * Abtrennbare Vorsilben: „melde mich an“ meint „anmelden“, „lade Geld auf“
 * meint „aufladen“. Diese Wörter stehen sonst unter den Füllwörtern.
 */
const PARTICLES = new Set([
  'an',
  'auf',
  'ab',
  'aus',
  'ein',
  'um',
  'zu',
  'vor',
  'mit',
  'weg',
  'zuruck',
  'nach',
  'frei',
  'fest',
]);

/**
 * Stammformen zusammengesetzter Verben aus einer Frage, z. B. `anmeld` aus
 * „wie melde ich mich an“. Ob es sie im Handbuch gibt, prüft die Suche.
 */
export function separableVerbStems(text: string): string[] {
  const all = foldText(text).match(/[a-z0-9]+/g) ?? [];
  const particles = all.filter((word) => PARTICLES.has(word));
  if (particles.length === 0) return [];
  const verbs = all.filter(
    (word) => word.length > 2 && !PARTICLES.has(word) && !STOPWORDS.has(word),
  );
  return [...new Set(particles.flatMap((particle) => verbs.map((verb) => stem(particle + verb))))];
}

/** Wörter als Stammformen. */
export function tokenize(text: string): string[] {
  return words(text).map(stem);
}

/**
 * Wortgruppen, die in Fragen oft anders heißen als im Handbuch. Jedes Wort einer
 * Gruppe findet auch die anderen. Englische Wörter zeigen auf die deutschen
 * Begriffe des Handbuchs, solange es nur deutsch vorliegt.
 */
const SYNONYM_GROUPS: readonly string[][] = [
  [
    'guthaben',
    'geld',
    'kontostand',
    'saldo',
    'aufladen',
    'einzahlen',
    'bargeld',
    'money',
    'balance',
    'credit',
  ],
  ['event', 'termin', 'treffen', 'veranstaltung', 'abend', 'meeting'],
  ['zusagen', 'zusage', 'teilnehmen', 'dabei', 'rsvp', 'attend'],
  ['absagen', 'absage', 'decline'],
  ['nachricht', 'chat', 'schreiben', 'direktnachricht', 'message', 'text'],
  ['freund', 'kumpel', 'kontakt', 'friend'],
  ['getrank', 'bier', 'drink', 'trinken', 'beer'],
  ['strich', 'strichliste', 'theke', 'tresen', 'thekenterminal', 'tally', 'bar'],
  ['bezahlen', 'zahlen', 'buchen', 'kaufen', 'pay', 'buy'],
  ['scannen', 'barcode', 'strichcode', 'scan'],
  ['gruppe', 'verein', 'stammtisch', 'club', 'team', 'group'],
  ['mitglied', 'leute', 'person', 'member'],
  ['einladen', 'einladung', 'einladungslink', 'invite', 'invitation'],
  ['mitteilung', 'benachrichtigung', 'push', 'notification'],
  ['passwort', 'kennwort', 'password'],
  ['anmelden', 'einloggen', 'login', 'anmeldung'],
  ['passkey', 'fingerabdruck', 'gesichtserkennung', 'biometrie', 'biometrisch', 'faceid'],
  ['foto', 'bild', 'photo', 'picture', 'image'],
  ['moment', 'anstossen', 'prost', 'cheers'],
  ['anlegen', 'erstellen', 'erzeugen', 'eintragen', 'planen', 'create'],
  ['andern', 'bearbeiten', 'anpassen', 'edit', 'change'],
  ['umbenennen', 'name', 'rename'],
  [
    'kommunikation',
    'rundbrief',
    'rundschreiben',
    'rundmail',
    'ankundigung',
    'announcement',
    'newsletter',
  ],
  ['statistik', 'auswertung', 'rangliste', 'statistics', 'stats'],
  ['loschen', 'entfernen', 'delete', 'remove'],
  ['handy', 'smartphone', 'iphone', 'android', 'phone', 'mobile'],
  ['installieren', 'homebildschirm', 'startbildschirm', 'install'],
  ['sprache', 'englisch', 'deutsch', 'language', 'english'],
  [
    'dunkel',
    'dunkle',
    'dunkler',
    'darkmode',
    'dunkelmodus',
    'nachtmodus',
    'darstellung',
    'dark',
    'theme',
  ],
  ['runde', 'spendieren', 'ausgeben', 'round'],
  ['kalender', 'calendar'],
  ['rolle', 'rechte', 'berechtigung', 'role', 'permission'],
  ['vorstand', 'kassenwart', 'kassierer', 'board', 'treasurer'],
  ['kasse', 'finanzen', 'treasury'],
  ['ruckgangig', 'storno', 'stornieren', 'vertippt', 'falsch', 'versehentlich', 'undo'],
  ['verlassen', 'austreten', 'leave'],
  ['wechseln', 'umschalten', 'switch'],
  ['konto', 'profil', 'account', 'profile'],
  ['katalog', 'getrankekatalog', 'speisekarte', 'karte', 'catalog', 'menu'],
  ['gast', 'gaste', 'besucher', 'guest'],
  ['kiosk', 'tablet', 'sperren', 'pin'],
  ['karte', 'weltkarte', 'map', 'ort', 'standort', 'location'],
  ['serie', 'wiederkehrend', 'wochentlich', 'monatlich', 'regelmassig', 'recurring', 'weekly'],
  ['melden', 'blockieren', 'report', 'block'],
  ['bestand', 'vorrat', 'lager', 'stock'],
];

const SYNONYMS: ReadonlyMap<string, readonly string[]> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of SYNONYM_GROUPS) {
    const stems = [...new Set(group.map((word) => stem(foldText(word))))];
    for (const term of stems) {
      const entry = map.get(term) ?? new Set<string>();
      for (const other of stems) if (other !== term) entry.add(other);
      map.set(term, entry);
    }
  }
  return new Map([...map].map(([term, others]) => [term, [...others]]));
})();

/** Stammformen mit gleicher Bedeutung (ohne die Stammform selbst). */
export function synonymsOf(term: string): readonly string[] {
  return SYNONYMS.get(term) ?? [];
}

/** Damerau-Levenshtein-Abstand, abgebrochen sobald er `max` übersteigt. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
  }
  for (let j = 1; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, rows[i - 2][j - 2] + 1);
      }
      rows[i][j] = value;
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > max) return max + 1;
  }
  return rows[a.length][b.length];
}
