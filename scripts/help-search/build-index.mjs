#!/usr/bin/env node
/**
 * Baut den Suchindex der Hilfe (`/hilfe`) aus dem Benutzerhandbuch.
 *
 * Liest `docs/handbuch/01` bis `07` und `docs/funktionen.md`, schneidet sie an
 * den Überschriften `##` und `###` in Abschnitte, macht aus den Tabellen
 * „Auf einen Blick“ eigene kurze Einträge („Ich möchte …“) und schreibt:
 *
 * - `webservice/src/app/help/generated/help-index.de.json`: Abschnitte mit
 *   HTML, reinem Text, Zielgruppe, Gruppenbereich und passender App-Seite,
 * - `webservice/public/handbuch/bilder/*.webp`: verkleinerte Bilder. Der Name trägt
 *   einen Hash des Quellbilds, weil der webservice solche Dateien ein Jahr lang
 *   zwischenspeichern lässt (`immutable`).
 *
 * Aufruf (einmal `npm ci` in diesem Ordner):
 *
 *     node scripts/help-search/build-index.mjs
 *
 * Der Index speichert die SHA-256 jeder Quelldatei. Ein Test im webservice
 * (`help-index.spec.ts`) schlägt fehl, sobald sich das Handbuch ändert und der
 * Index nicht neu gebaut wurde.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_JSON = join(ROOT, 'webservice/src/app/help/generated/help-index.de.json');
// Eigener Pfad außerhalb von `/hilfe`, damit Bilder nie unter eine Seitenregel des BFF fallen.
const OUT_IMAGES = join(ROOT, 'webservice/public/handbuch/bilder');
const IMAGE_URL = '/handbuch/bilder/';

/** Erhöhen, wenn sich das Format des Index ändert. */
export const INDEX_FORMAT = 1;

/**
 * Quelldateien. `audience` ist die Zielgruppe aller Abschnitte der Datei,
 * `audienceByH2` überschreibt sie je `##`-Überschrift, `skipH2` lässt Abschnitte
 * weg. `weight` gewichtet die Datei in der Suche (Funktionsübersicht etwas
 * niedriger als die Leitfäden, weil sie technischer ist).
 */
export const SOURCES = [
  { file: 'docs/handbuch/01-erste-schritte.md', key: 'start', audience: 'all' },
  { file: 'docs/handbuch/02-mitglied.md', key: 'mitglied', audience: 'member' },
  { file: 'docs/handbuch/03-vorstand.md', key: 'vorstand', audience: 'board' },
  {
    file: 'docs/handbuch/04-administration.md',
    key: 'admin',
    audience: 'admin',
    audienceByH2: { 'Plattform-Administration': 'platform' },
  },
  { file: 'docs/handbuch/05-thekenterminal.md', key: 'theke', audience: 'tablet', feature: 'drinks' },
  { file: 'docs/handbuch/06-gast.md', key: 'gast', audience: 'all' },
  {
    file: 'docs/handbuch/07-alle-screens.md',
    key: 'screens',
    audience: 'all',
    audienceByH2: { Mitglied: 'member', Vorstand: 'board', Thekenterminal: 'tablet', Administration: 'admin' },
    audienceByH3: { Plattform: 'platform' },
    skipH2: ['Inhalt', 'Welcher Bildschirm wofür?'],
    weight: 0.9,
  },
  { file: 'docs/funktionen.md', key: 'funktionen', audience: 'all', skipH2: ['Kosten'], weight: 0.8, noImages: true },
];

/** Gruppenbereich eines Abschnitts aus seinem Titel (Gruppen ohne Guthaben, Light-Gruppen). */
const FEATURE_RULES = [
  ['credit', /guthaben|kasse|finanzen|aufladen|käufe|runde|mitgliedskonto|abrechnung/i],
  ['statistics', /statistik/i],
  ['drinks', /getränk|katalog|strich|theke|bestand|barcode|scan|buchen|bezahlen|kiosk/i],
];

/** Passende App-Seite zu einem Abschnittstitel; die erste passende Regel gilt. */
const ROUTE_RULES = [
  [/kasse|finanzen|mitgliedskonto|eventabrechnung/i, '/board/treasury'],
  [/kommunikation/i, '/board/communications'],
  [/moments: typen/i, '/board/moments'],
  [/vorstandsübersicht/i, '/board'],
  [/plattform/i, '/plattform'],
  [/mitgliederliste|mitglieder und rollen|mitglied bearbeiten|mitglied einladen|neue mitglieder|rollen (&|und) berechtigungen/i, '/admin'],
  [/gruppeneinstellungen/i, '/gruppe'],
  [/strichliste|striche erfassen|abend auswählen/i, '/tablet'],
  [/meine statistik/i, '/statistik/ich'],
  [/statistik/i, '/statistik'],
  [/kalender/i, '/kalender'],
  [/freunde/i, '/freunde'],
  [/moment/i, '/moments'],
  [/chat|nachricht/i, '/chat'],
  [/mitteilungen/i, '/notifications'],
  [/profil/i, '/profile'],
  [/guthaben/i, '/wallet'],
  [/käufe/i, '/purchases'],
  [/^getränkelisten/i, '/sublists'],
  [/getränkekatalog|katalog/i, '/catalog'],
  [/buchen|bezahlen/i, '/scan'],
  [/^events?$|einladungen und zusagen|event anlegen|event planen/i, '/events'],
];

/** Dateien, deren Abschnitte einen Knopf „Zur Seite …“ bekommen. */
const ROUTED_DOCS = new Set(['mitglied', 'vorstand', 'admin', 'theke', 'screens']);

/** Anker wie bei GitHub: klein, ohne Satzzeichen, Leerzeichen zu Bindestrichen. */
export function githubSlug(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Kurze, stabile Kennung für Adressen (`/hilfe?abschnitt=…`). */
function idSlug(text) {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

/**
 * Reiner Text aus HTML: Tags weg, Entitäten aufgelöst, Leerraum zusammengefasst.
 * Spitze Klammern fallen am Ende ganz weg, damit der Text nie wieder Markup
 * enthalten kann (er dient nur Suche und Textauszug).
 */
export function htmlToText(html) {
  let text = html
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/g, ' $1 ')
    .replace(/<\/(p|li|h\d|tr|td|th|blockquote)>/g, ' ');
  // Bis nichts mehr übrig ist, damit auch verschachtelte Reste wie `<<b>x` verschwinden.
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^<>]*>/g, '');
  } while (text !== previous);
  return text
    .replace(/[<>]/g, ' ')
    .replace(/&(amp|quot|#39|nbsp);/g, (_, name) => ENTITIES[name])
    .replace(/&(lt|gt);/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Zerlegt Markdown in Blöcke je Überschrift `#`, `##`, `###` (nicht in Codeblöcken). */
function splitHeadings(markdown) {
  const blocks = [];
  let current = { level: 0, title: '', lines: [] };
  let fence = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line)) fence = !fence;
    const match = !fence && /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      blocks.push(current);
      current = { level: match[1].length, title: match[2], lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  blocks.push(current);
  return blocks.filter((block) => block.level > 0);
}

function featureOf(...titles) {
  for (const title of titles) {
    if (!title) continue;
    for (const [feature, pattern] of FEATURE_RULES) if (pattern.test(title)) return feature;
  }
  return undefined;
}

function routeOf(title) {
  for (const [pattern, route] of ROUTE_RULES) if (pattern.test(title)) return route;
  return undefined;
}

/** Wandelt ein Quellbild in WebP um (nur wenn es sich geändert hat) und gibt Name und Maße zurück. */
async function convertImage(sourcePath, baseName, previousByName) {
  const buffer = readFileSync(sourcePath);
  const hash = sha256(buffer);
  const outName = `${baseName}-${hash.slice(0, 10)}.webp`;
  const target = join(OUT_IMAGES, outName);
  const previous = previousByName.get(outName);
  if (previous && previous.hash === hash && existsSync(target)) return previous;
  const { default: sharp } = await import('sharp');
  const meta = await sharp(buffer).metadata();
  // Handy-Aufnahmen (hochkant) schmaler als Aufnahmen vom Rechner.
  const maxWidth = meta.height > meta.width ? 600 : 1100;
  const info = await sharp(buffer)
    .resize({ width: maxWidth, withoutEnlargement: true })
    .webp({ quality: 72, effort: 6 })
    .toFile(target);
  return { name: outName, hash, width: info.width, height: info.height };
}

async function main() {
  const previousIndex = existsSync(OUT_JSON) ? JSON.parse(readFileSync(OUT_JSON, 'utf8')) : null;
  const previousImages = new Map((previousIndex?.images ?? []).map((image) => [image.name, image]));
  mkdirSync(dirname(OUT_JSON), { recursive: true });
  mkdirSync(OUT_IMAGES, { recursive: true });

  // Erster Durchgang: Abschnitte, Kennungen und Anker aller Dateien, damit
  // Verweise zwischen den Dateien auf Abschnitte der Hilfe zeigen können.
  const docs = SOURCES.map((source) => {
    const markdown = readFileSync(join(ROOT, source.file), 'utf8');
    const blocks = splitHeadings(markdown);
    const usedAnchors = new Map();
    let h2 = null;
    let docTitle = '';
    const sections = [];
    for (const block of blocks) {
      const base = githubSlug(block.title);
      const count = usedAnchors.get(base) ?? 0;
      usedAnchors.set(base, count + 1);
      block.anchor = count ? `${base}-${count}` : base;
      if (block.level === 1) docTitle = block.title;
      if (block.level === 2) h2 = block.title;
      block.h2 = block.level === 3 ? h2 : block.level === 2 ? block.title : null;
      block.id = `${source.key}-${idSlug(block.level === 1 ? 'einleitung' : block.title)}`;
      sections.push(block);
    }
    // Doppelte Kennungen (gleicher Titel unter verschiedenen `##`) eindeutig machen.
    const usedIds = new Map();
    for (const block of sections) {
      const count = usedIds.get(block.id) ?? 0;
      usedIds.set(block.id, count + 1);
      if (count) block.id = `${block.id}-${idSlug(block.h2 ?? String(count))}`;
    }
    return { source, markdown, docTitle, blocks: sections };
  });

  const anchorIndex = new Map();
  for (const doc of docs) {
    const fileName = basename(doc.source.file);
    for (const block of doc.blocks) {
      anchorIndex.set(`${fileName}#${block.anchor}`, block.id);
      if (block.level === 1) anchorIndex.set(fileName, block.id);
    }
  }

  const images = new Map();
  const imageJobs = [];
  const marked = new Marked({ gfm: true });

  const sections = [];
  const quick = [];
  // Weggelassene Abschnitte (nur Überschrift) verweisen auf den nächsten gezeigten.
  const pendingRedirects = [];
  const redirects = new Map();
  for (const doc of docs) {
    const { source } = doc;
    const fileName = basename(source.file);
    const sourceDir = dirname(join(ROOT, source.file));
    let skipping = false;
    let firstSectionId = null;
    for (const block of doc.blocks) {
      if (block.level === 2) skipping = (source.skipH2 ?? []).includes(block.title);
      if (block.level === 1) skipping = false;
      if (skipping) {
        pendingRedirects.push(block.id);
        continue;
      }

      let body = block.lines.join('\n');
      // Bilder: `<img src="bilder/…">` und `![…](bilder/…)` auf WebP der Hilfe umschreiben.
      const rewriteImage = (src, alt) => {
        if (source.noImages || !/^(bilder|screens)\/[\w.-]+\.(png|jpe?g)$/i.test(src)) return '';
        const [dir, file] = src.split('/');
        const key = `${dir === 'screens' ? 's-' : ''}${file.replace(/\.(png|jpe?g)$/i, '')}`;
        if (!images.has(key)) {
          images.set(key, null);
          imageJobs.push(
            convertImage(join(sourceDir, src), key, previousImages).then((image) => images.set(key, image)),
          );
        }
        return `\u0000IMG:${key}:${alt.replace(/:/g, ' ')}\u0000`;
      };
      body = body
        .replace(/<img\s[^>]*?src="([^"]+)"[^>]*?>/g, (tag, src) => rewriteImage(src, /alt="([^"]*)"/.exec(tag)?.[1] ?? ''))
        .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => rewriteImage(src, alt))
        .replace(/<br\s+clear="[^"]*"\s*\/?>/g, '')
        .replace(/^---\s*$/gm, '');

      let html = marked.parse(body);

      // Verweise: innerhalb des Handbuchs auf Abschnitte der Hilfe, nach außen nur https.
      html = html.replace(/<a href="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g, (_, href, _rest, label) => {
        if (/^https:\/\//.test(href)) return `<a href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        let target = null;
        if (href.startsWith('#')) target = anchorIndex.get(`${fileName}#${decodeURIComponent(href.slice(1))}`);
        else {
          const [file, anchor] = href.split('#');
          const name = basename(file);
          target = anchorIndex.get(anchor ? `${name}#${decodeURIComponent(anchor)}` : name);
        }
        return target ? `<a href="/hilfe?abschnitt=${target}">${label}</a>` : label;
      });

      const title = block.level === 1 ? doc.docTitle : block.title;
      const audience =
        (block.level === 3 && source.audienceByH3?.[block.title]) ||
        (block.h2 && source.audienceByH2?.[block.h2]) ||
        source.audience;
      const feature = source.feature ?? featureOf(title, block.level === 3 ? block.h2 : null);
      const route = ROUTED_DOCS.has(source.key) && block.level > 1 ? routeOf(title) : undefined;
      const text = htmlToText(html.replace(/\u0000IMG:[^\u0000]*\u0000/g, ''));
      // Leere Abschnitte (nur Überschrift, z. B. `## Mitglied` vor den `###`) entfallen.
      if (text.length < 20 && !/\u0000IMG:/.test(html)) {
        pendingRedirects.push(block.id);
        continue;
      }

      const section = {
        id: block.id,
        doc: source.key,
        docTitle: doc.docTitle,
        title,
        ...(block.level === 3 && block.h2 ? { parent: block.h2 } : {}),
        audience,
        ...(feature ? { feature } : {}),
        ...(route ? { route } : {}),
        ...(source.weight ? { weight: source.weight } : {}),
        html,
        text,
      };
      firstSectionId ??= section.id;
      sections.push(section);
      for (const id of pendingRedirects.splice(0)) redirects.set(id, section.id);

      // „Auf einen Blick“: jede Tabellenzeile wird ein eigener kurzer Eintrag.
      if (/auf einen blick/i.test(block.title)) {
        const rows = block.lines.filter((line) => /^\|/.test(line) && !/^\|\s*:?-/.test(line)).slice(1);
        rows.forEach((row, index) => {
          const [question, answer] = row.split('|').slice(1, 3).map((cell) => cell.trim());
          if (!question || !answer) return;
          const answerHtml = marked.parseInline(answer);
          quick.push({
            id: `${block.id}-${index + 1}`,
            sectionId: section.id,
            question,
            answerHtml,
            answer: htmlToText(answerHtml),
            audience,
            ...(featureOf(question, htmlToText(answerHtml)) ? { feature: featureOf(question, htmlToText(answerHtml)) } : {}),
          });
        });
      }
    }
    doc.firstSectionId = firstSectionId;
  }

  await Promise.all(imageJobs);
  // Verweise auf weggelassene Abschnitte umbiegen, unbekannte zu reinem Text machen.
  const known = new Set(sections.map((section) => section.id));
  for (const section of sections) {
    section.html = section.html.replace(/<a href="\/hilfe\?abschnitt=([^"]+)">([\s\S]*?)<\/a>/g, (link, id, label) => {
      const target = known.has(id) ? id : redirects.get(id);
      return target ? `<a href="/hilfe?abschnitt=${target}">${label}</a>` : label;
    });
  }
  // Bild-Platzhalter durch fertige Tags mit Maßen ersetzen.
  for (const section of sections) {
    section.html = section.html.replace(/\u0000IMG:([^:]+):([^\u0000]*)\u0000/g, (_, key, alt) => {
      const image = images.get(key);
      const name = image.name;
      const safeAlt = alt.replace(/"/g, '&quot;');
      return `<img src="${IMAGE_URL}${name}" alt="${safeAlt}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async">`;
    });
    // Ein Bild allein im Absatz bleibt eine Abbildung.
    section.html = section.html.replace(/<p>\s*(<img [^>]+>)\s*<\/p>/g, '<figure>$1</figure>');
  }

  // Nicht mehr benutzte Bilder (auch alte Fassungen) entfernen.
  const current = new Set([...images.values()].map((image) => image.name));
  for (const file of readdirSync(OUT_IMAGES)) {
    if (!current.has(file)) rmSync(join(OUT_IMAGES, file));
  }

  const sourceHashes = Object.fromEntries(
    SOURCES.map((source) => [source.file, sha256(readFileSync(join(ROOT, source.file)))]),
  );
  const index = {
    format: INDEX_FORMAT,
    lang: 'de',
    sources: sourceHashes,
    sections,
    quick,
    images: [...images.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
  writeFileSync(OUT_JSON, `${JSON.stringify(index, null, 1)}\n`);
  const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;
  console.log(
    `Hilfe-Index: ${sections.length} Abschnitte, ${quick.length} Kurzantworten, ${images.size} Bilder, ` +
      `${kb(readFileSync(OUT_JSON).length)} -> ${OUT_JSON.replace(ROOT + '/', '')}`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
