/// <reference types="node" />
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import index from './generated/help-index.de.json';
import type { HelpIndex } from './help.types';

const help = index as unknown as HelpIndex;
const ROOT = join(process.cwd(), '..');
const IMAGES = join(process.cwd(), 'public', 'handbuch', 'bilder');
const REBUILD =
  'Index veraltet: `npm ci && node build-index.mjs` in scripts/help-search ausführen.';

describe('Index der Hilfe', () => {
  it('passt zum aktuellen Handbuch', () => {
    const stale = Object.entries(help.sources).filter(([file, hash]) => {
      const current = createHash('sha256')
        .update(readFileSync(join(ROOT, file)))
        .digest('hex');
      return current !== hash;
    });
    expect(
      stale.map(([file]) => file),
      REBUILD,
    ).toEqual([]);
  });

  it('enthält alle Leitfäden des Handbuchs', () => {
    const guides = readdirSync(join(ROOT, 'docs', 'handbuch')).filter((name) =>
      /^\d\d-.+\.md$/.test(name),
    );
    const missing = guides.filter((name) => !help.sources[`docs/handbuch/${name}`]);
    expect(
      missing,
      'Neue Datei in docs/handbuch: in scripts/help-search/build-index.mjs (SOURCES) eintragen.',
    ).toEqual([]);
  });

  it('hat eindeutige Kennungen und nur erreichbare Verweise', () => {
    const ids = help.sections.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    const known = new Set(ids);
    const broken = help.sections.flatMap((section) =>
      [...section.html.matchAll(/href="\/hilfe\?abschnitt=([^"]+)"/g)]
        .map((m) => m[1])
        .filter((id) => !known.has(id)),
    );
    expect(broken).toEqual([]);
    expect(help.quick.every((quick) => known.has(quick.sectionId))).toBe(true);
  });

  it('liefert jedes Bild mit, aber keine fremden Quellen', () => {
    const missing = help.images.filter((image) => !existsSync(join(IMAGES, image.name)));
    expect(missing).toEqual([]);
    const sources = help.sections.flatMap((section) =>
      [...section.html.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1]),
    );
    expect(sources.every((src) => /^\/handbuch\/bilder\/[\w-]+-[0-9a-f]{10}\.webp$/.test(src))).toBe(true);
    expect(help.sections.some((section) => /<script|on\w+=/i.test(section.html))).toBe(false);
  });
});
