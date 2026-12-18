// Ersatz für OpenStreetMap-Kacheln, wenn tile.openstreetmap.org nicht erreichbar ist
// (etwa in Cloud-Umgebungen mit gesperrtem Netz).
//
// Zeichnet Land, Wasser und Ländergrenzen aus Natural Earth (Paket `world-atlas`,
// gemeinfrei) im Farbschema von OpenStreetMap. Straßen, Orte und Seen fehlen; die
// Geografie stimmt. Nur für Handbuch-Bilder, eingeschaltet mit
// HANDBOOK_OFFLINE_TILES=1 (siehe README.md).

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { feature, mesh } from 'topojson-client';

const require = createRequire(import.meta.url);
const TILE_URL = 'https://tile.openstreetmap.org/**';

let painterPromise;

/** Unsichtbare Seite, die Kacheln auf ein Canvas zeichnet. Einmal je Lauf. */
async function painter(browser) {
  painterPromise ??= (async () => {
    const countries = JSON.parse(await readFile(require.resolve('world-atlas/countries-10m.json'), 'utf8'));
    const land = JSON.parse(await readFile(require.resolve('world-atlas/land-10m.json'), 'utf8'));
    const landShape = feature(land, land.objects.land);
    const borders = mesh(countries, countries.objects.countries, (a, b) => a !== b);
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setContent('<canvas width="256" height="256"></canvas>');
    await page.evaluate(
      ({ landShape, borders }) => {
        window.landShape = landShape;
        window.borders = borders;
      },
      { landShape, borders },
    );
    return page;
  })();
  return painterPromise;
}

async function drawTile(page, z, x, y) {
  const dataUrl = await page.evaluate(
    ({ z, x, y }) => {
      const size = 256;
      const scale = 2 ** z * size;
      const project = ([lon, lat]) => {
        const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
        const rad = (clamped * Math.PI) / 180;
        return [
          ((lon + 180) / 360) * scale - x * size,
          ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale - y * size,
        ];
      };
      const canvas = document.querySelector('canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#aad3df';
      ctx.fillRect(0, 0, size, size);
      const trace = (ring) => {
        ring.forEach((point, i) => {
          const [px, py] = project(point);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
      };
      ctx.beginPath();
      for (const polygon of landShape.geometry ? [landShape] : landShape.features) {
        const geometry = polygon.geometry;
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
        for (const rings of polygons) for (const ring of rings) trace(ring);
      }
      ctx.fillStyle = '#f2efe9';
      ctx.fill('evenodd');
      ctx.beginPath();
      for (const line of borders.coordinates) trace(line);
      ctx.strokeStyle = '#b5a9c9';
      ctx.lineWidth = z >= 6 ? 1.6 : 1;
      ctx.setLineDash([6, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      return canvas.toDataURL('image/png');
    },
    { z, x, y },
  );
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/** Beantwortet im Kontext alle Anfragen an tile.openstreetmap.org mit Ersatzkacheln. */
export async function useOfflineTiles(browser, context) {
  const page = await painter(browser);
  const cache = new Map();
  await context.route(TILE_URL, async (route) => {
    const match = new URL(route.request().url()).pathname.match(/^\/(\d+)\/(\d+)\/(\d+)\.png$/);
    if (!match) return route.abort();
    const key = match.slice(1).join('/');
    if (!cache.has(key)) cache.set(key, drawTile(page, ...match.slice(1).map(Number)));
    await route.fulfill({ status: 200, contentType: 'image/png', body: await cache.get(key) });
  });
}
