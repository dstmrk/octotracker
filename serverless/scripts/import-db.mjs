// Copia il database della versione Go nel database del bot serverless.
//
//   node scripts/import-db.mjs /percorso/octotracker.db
//
// Le tabelle devono già esistere (tgcloud push + migrate). Le righe già
// presenti non vengono toccate: dopo un'interruzione basta rilanciarlo.
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

// Un argomento della riga di comando può arrivare a 128 KB su Linux.
const MAX_CHUNK_BYTES = 60_000;
export const TABLES = ['users', 'feedback', 'rate_history'];

/** Divide le righe in blocchi il cui JSON resta sotto maxBytes. */
export function* chunks(rows, maxBytes = MAX_CHUNK_BYTES) {
  let chunk = [];
  let size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row)) + 1;
    if (chunk.length && size + bytes > maxBytes) {
      yield chunk;
      chunk = [];
      size = 0;
    }
    chunk.push(row);
    size += bytes;
  }
  if (chunk.length) yield chunk;
}

/** Invia tutte le righe con send(table, rows) e restituisce quante ne ha lette per tabella. */
export function importDatabase(path, send) {
  const db = new DatabaseSync(path, { readOnly: true });
  const counts = {};
  for (const table of TABLES) {
    counts[table] = 0;
    for (const rows of chunks(db.prepare(`SELECT * FROM ${table}`).all())) {
      send(table, rows);
      counts[table] += rows.length;
    }
  }
  db.close();
  return counts;
}

/** Estrae il risultato di `tgcloud run`; l'output contiene anche i dati inviati, che non vanno mostrati. */
export function parseResult(output) {
  const error = /^✗ .*/m.exec(output);
  if (error) throw new Error(error[0].slice(0, 300));
  const numbers = [...(/^< \{(.*)\}/m.exec(output)?.[1] ?? '').matchAll(/(\w+):(\d+)/g)];
  if (!numbers.length) throw new Error('tgcloud run non ha restituito un risultato');
  return Object.fromEntries(numbers.map(([, name, n]) => [name, Number(n)]));
}

function run(input) {
  const { error, stdout } = spawnSync('npx', ['tgcloud', 'run', 'tasks/importData', JSON.stringify(input)],
    { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  if (error) throw new Error(`npx tgcloud non parte: ${error.code}`);
  return parseResult(stdout);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [path] = process.argv.slice(2);
  if (!path) {
    console.error('Uso: node scripts/import-db.mjs /percorso/octotracker.db');
    process.exit(2);
  }
  try {
    importDatabase(path, (table, rows) => {
      const { inserted } = run({ table, rows });
      console.log(`${table}: ${rows.length} righe lette, ${inserted} importate, ${rows.length - inserted} già presenti`);
    });
    const { inserted, ...totals } = run({});
    console.log('Righe ora nel database del bot:', JSON.stringify(totals));
  } catch (e) {
    console.error('Importazione interrotta:', e.message);
    process.exit(1);
  }
}
