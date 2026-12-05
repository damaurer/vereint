#!/usr/bin/env node
/**
 * Modellversuch der Hilfe-Suche (Phase 0): Stichwortsuche gegen Suchmodell.
 *
 * Nimmt die Fragenlisten aus `scripts/help-search` und misst für jede Liste,
 * wie oft ein erwarteter Abschnitt unter den ersten drei (und an erster Stelle)
 * steht:
 *
 * - Stichwortsuche (genau der Code der App, per esbuild eingebunden),
 * - Suchmodell allein (jedes Modell in `<modelle>/`),
 * - beides zusammen (Reciprocal Rank Fusion), so wie Stufe 2 es zeigen würde.
 *
 * Dazu Ladezeit, Zeit je Frage mit einem Thread und Speicher. Das Modell läuft
 * über transformers.js, also dieselbe Bibliothek wie später im Browser (hier
 * mit onnxruntime-node; im Browser mit WASM, dort messen die Gerätetests).
 *
 *     node messen.mjs <modelle> <ausgabe>
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const [modelsDir = join(HERE, 'modelle'), outDir = join(HERE, 'ergebnis')] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

// --- Stichwortsuche aus dem webservice einbinden -------------------------------
const entry = join(outDir, 'stichwort.ts');
writeFileSync(
  entry,
  `export { KeywordSearch } from '${join(ROOT, 'webservice/src/app/help/keyword-search')}';
export { canSeeAudience } from '${join(ROOT, 'webservice/src/app/help/help-audience')}';`,
);
const bundle = join(outDir, 'stichwort.mjs');
await build({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'warning' });
const { KeywordSearch, canSeeAudience } = await import(pathToFileURL(bundle).href);

const index = JSON.parse(readFileSync(join(ROOT, 'webservice/src/app/help/generated/help-index.de.json'), 'utf8'));
const lists = {
  abgestimmt: JSON.parse(readFileSync(join(ROOT, 'scripts/help-search/fragen.json'), 'utf8')).fragen,
  ungesehen: JSON.parse(readFileSync(join(ROOT, 'scripts/help-search/fragen-ungesehen.json'), 'utf8')).fragen,
};
const SESSIONS = {
  member: { roles: ['member'], permissions: [] },
  board: { roles: ['member', 'board'], permissions: [] },
  admin: { roles: ['member', 'admin'], permissions: [] },
  tablet: { roles: ['member'], permissions: ['purchase.tablet'] },
};

// Dokumente in fester Reihenfolge: Abschnitte, dann Kurzantworten.
const docs = [
  ...index.sections.map((s) => ({
    id: s.id,
    audience: s.audience,
    passage: `passage: ${s.title}. ${s.parent ? s.parent + '. ' : ''}${s.text}`,
  })),
  ...index.quick.map((q) => ({ id: q.id, audience: q.audience, passage: `passage: ${q.question}: ${q.answer}` })),
];
const keyword = new KeywordSearch(index);

function keywordRanking(question) {
  const session = SESSIONS[question.rolle];
  return keyword
    .search(question.frage, {
      limit: 30,
      filter: (hit) => canSeeAudience((hit.section ?? hit.quick).audience, session),
    })
    .hits.map((hit) => hit.id);
}

function modelRanking(question, queryVector, docVectors) {
  const session = SESSIONS[question.rolle];
  return docs
    .map((doc, i) => ({ id: doc.id, allowed: canSeeAudience(doc.audience, session), score: dot(queryVector, docVectors[i]) }))
    .filter((entry) => entry.allowed)
    .sort((a, b) => b.score - a.score)
    .slice(0, 30)
    .map((entry) => entry.id);
}

/** Reciprocal Rank Fusion; `weight` gewichtet das Modell gegenüber den Stichworten. */
function fuse(keywordIds, modelIds, weight = 1, k = 60) {
  const scores = new Map();
  keywordIds.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  modelIds.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + weight / (k + rank + 1)));
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const dot = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

function score(list, rankings) {
  let top1 = 0;
  let top3 = 0;
  const misses = [];
  list.forEach((question, i) => {
    const ids = rankings[i];
    if (question.erwartet.includes(ids[0])) top1++;
    if (ids.slice(0, 3).some((id) => question.erwartet.includes(id))) top3++;
    else misses.push(`${question.frage} -> ${ids.slice(0, 3).join(', ')}`);
  });
  return { top1, top3, anzahl: list.length, misses };
}

const results = { datum: new Date().toISOString(), modelle: {}, stichwort: {} };
const keywordRankings = Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.map(keywordRanking)]));
for (const [name, list] of Object.entries(lists)) results.stichwort[name] = score(list, keywordRankings[name]);

// --- Modelle ---------------------------------------------------------------------
const { pipeline, env } = await import('@huggingface/transformers');
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = resolve(modelsDir) + '/';

const modelNames = existsSync(modelsDir)
  ? readdirSync(modelsDir).filter((name) => existsSync(join(modelsDir, name, 'onnx', 'model_quantized.onnx')))
  : [];
const vectorsByModel = {};

for (const name of modelNames) {
  const rssBefore = process.memoryUsage().rss;
  const loadStart = performance.now();
  const extractor = await pipeline('feature-extraction', name, {
    dtype: 'q8',
    device: 'cpu',
    session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
  });
  const loadMs = performance.now() - loadStart;
  const embed = async (text) => Array.from((await extractor(text, { pooling: 'mean', normalize: true })).data);

  const docStart = performance.now();
  const docVectors = [];
  for (const doc of docs) docVectors.push(await embed(doc.passage));
  const docMs = performance.now() - docStart;
  vectorsByModel[name] = docVectors;

  const entry = { ladenMs: Math.round(loadMs), indexMs: Math.round(docMs), listen: {} };
  const queryTimes = [];
  for (const [listName, list] of Object.entries(lists)) {
    const modelRankings = [];
    for (const question of list) {
      const started = performance.now();
      const vector = await embed(`query: ${question.frage}`);
      queryTimes.push(performance.now() - started);
      modelRankings.push(modelRanking(question, vector, docVectors));
    }
    const kw = keywordRankings[listName];
    entry.listen[listName] = {
      modell: score(list, modelRankings),
      kombiniert: score(list, list.map((_, i) => fuse(kw[i], modelRankings[i]))),
      kombiniert_modell_doppelt: score(list, list.map((_, i) => fuse(kw[i], modelRankings[i], 2))),
    };
  }
  queryTimes.sort((a, b) => a - b);
  entry.frageMs = {
    median: Math.round(queryTimes[Math.floor(queryTimes.length / 2)]),
    p95: Math.round(queryTimes[Math.floor(queryTimes.length * 0.95)]),
  };
  entry.speicherMb = Math.round((process.memoryUsage().rss - rssBefore) / 1e6);
  const report = join(modelsDir, name, 'bericht.json');
  if (existsSync(report)) entry.kuerzen = JSON.parse(readFileSync(report, 'utf8'));
  results.modelle[name] = entry;
  await extractor.dispose?.();
}

// Gleichheit der Abschnittsvektoren zwischen den Modellen (gekürzt gegen Original).
const names = Object.keys(vectorsByModel);
if (names.length === 2) {
  const [a, b] = names;
  const cos = vectorsByModel[a].map((v, i) => dot(v, vectorsByModel[b][i]));
  results.vergleich = {
    modelle: `${a} / ${b}`,
    kosinusMittel: +(cos.reduce((s, x) => s + x, 0) / cos.length).toFixed(4),
    kosinusMin: +Math.min(...cos).toFixed(4),
  };
}

writeFileSync(join(outDir, 'ergebnis.json'), JSON.stringify(results, null, 1));

// --- Bericht ---------------------------------------------------------------------
const pct = (r) => `${r.top3}/${r.anzahl} (${Math.round((100 * r.top3) / r.anzahl)} %)`;
const lines = [
  '# Hilfe-Suche: Modellversuch',
  '',
  'Richtiger Abschnitt unter den ersten drei Treffern (in Klammern Platz 1).',
  '',
  '| Verfahren | abgestimmte Fragen | ungesehene Fragen |',
  '| :--- | :--- | :--- |',
  `| Stichwortsuche | ${pct(results.stichwort.abgestimmt)} (${results.stichwort.abgestimmt.top1}) | ${pct(results.stichwort.ungesehen)} (${results.stichwort.ungesehen.top1}) |`,
];
for (const [name, entry] of Object.entries(results.modelle)) {
  for (const [label, key] of [
    ['Modell allein', 'modell'],
    ['Stichwort + Modell', 'kombiniert'],
    ['Stichwort + Modell (Modell doppelt)', 'kombiniert_modell_doppelt'],
  ]) {
    const a = entry.listen.abgestimmt[key];
    const u = entry.listen.ungesehen[key];
    lines.push(`| ${name}: ${label} | ${pct(a)} (${a.top1}) | ${pct(u)} (${u.top1}) |`);
  }
}
lines.push('', '| Modell | Datei int8 | Laden | Index (alle Abschnitte) | Frage Median / p95 | Speicher |', '| :--- | :--- | :--- | :--- | :--- | :--- |');
for (const [name, entry] of Object.entries(results.modelle)) {
  const size = entry.kuerzen?.dateien_mb?.['model_quantized.onnx'] ?? '?';
  lines.push(
    `| ${name} | ${size} MB | ${entry.ladenMs} ms | ${(entry.indexMs / 1000).toFixed(1)} s | ${entry.frageMs.median} / ${entry.frageMs.p95} ms | ${entry.speicherMb} MB |`,
  );
}
if (results.vergleich) {
  lines.push('', `Abschnittsvektoren ${results.vergleich.modelle}: Kosinus im Mittel ${results.vergleich.kosinusMittel}, mindestens ${results.vergleich.kosinusMin}.`);
}
for (const [name, entry] of Object.entries(results.modelle)) {
  if (entry.kuerzen) lines.push('', `Kürzen ${name}: ${JSON.stringify(entry.kuerzen)}`);
}
lines.push('', '## Verfehlt (ungesehene Fragen)', '', '**Stichwortsuche**', '', ...results.stichwort.ungesehen.misses.map((m) => `- ${m}`));
for (const [name, entry] of Object.entries(results.modelle)) {
  lines.push('', `**${name}, Stichwort + Modell**`, '', ...entry.listen.ungesehen.kombiniert.misses.map((m) => `- ${m}`));
}
const markdown = lines.join('\n') + '\n';
writeFileSync(join(outDir, 'ergebnis.md'), markdown);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
console.log(markdown);
