import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { BotApiError } from 'sdk';
import backup from '../tgcloud/tasks/backup.js';
import broadcast from '../tgcloud/tasks/broadcast.js';
import check from '../tgcloud/tasks/check.js';
import configure from '../tgcloud/tasks/configure.js';
import importData from '../tgcloud/tasks/importData.js';
import remind from '../tgcloud/tasks/remind.js';
import { handleUpdate } from '../tgcloud/lib/dispatcher.js';
import { getConfig, setConfig } from '../tgcloud/lib/config.js';
import { daysBefore, romeDate } from '../tgcloud/lib/dates.js';
import { HOURS, isDue } from '../tgcloud/lib/schedule.js';
import * as store from '../tgcloud/lib/store.js';
import { chunks, importDatabase, parseResult } from '../scripts/import-db.mjs';
import { fake, message, readTestdata, reset, rows, sqlite } from './helpers.js';

const TASKS = { check, remind, broadcast };
const luce = { tipo: 'fissa', fascia: 'monoraria', energia: 0.2, commercializzazione: 90 };

/** Crea n utenti con una tariffa peggiore di quella di oggi. */
async function seed(n) {
  await store.saveRates(romeDate(), [{ servizio: 'luce', tipo: 'fissa', fascia: 'monoraria', energia: 0.1, commercializzazione: 72 }]);
  for (let i = 0; i < n; i++) await store.saveUser(String(1000 + i), { luce });
}

/** Esegue il task e tutte le continuazioni che accoda. */
async function runAll(name, input = {}) {
  const results = [await TASKS[name](input, {})];
  const delays = [];
  while (fake.queued.length) {
    const next = fake.queued.shift();
    assert.equal(next.name, name);
    delays.push(next.options.delay);
    results.push(await TASKS[name](next.input, {}));
    assert.ok(results.length < 50, 'la catena non finisce');
  }
  return { results, last: results.at(-1), delays };
}
const recipients = () => fake.calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.params.chat_id));
const failFor = (ids, ...error) => {
  fake.onCall = (method, p) => (ids.includes(String(p.chat_id)) ? new BotApiError(method, ...error) : undefined);
};

test('check: ogni utente riceve una notifica, a blocchi di 20', async () => {
  await seed(45);
  const { results, last } = await runAll('check');
  assert.equal(results.length, 3);
  assert.equal(last.sent, 45);
  assert.equal(new Set(recipients()).size, 45);
  assert.equal(recipients().length, 45);
  // Il giorno dopo, a tariffe invariate, non c'è niente da dire.
  fake.calls = [];
  assert.equal((await runAll('check')).last.sent, 0);
});

test('check: con un numero di utenti multiplo di 20 e della pagina', async () => {
  await seed(100);
  assert.equal((await runAll('check')).last.sent, 100);
  assert.equal(recipients().length, 100);
});

test('check: dopo un rate limit riprende dagli utenti rimasti', async () => {
  await seed(25);
  let calls = 0;
  fake.onCall = (method) => (++calls >= 5 && calls <= 8 ? new BotApiError(method, 429, 'Too Many Requests', { retry_after: 7 }) : undefined);
  const { last, delays } = await runAll('check');
  assert.equal(last.sent, 25);
  assert.equal(delays[0], 7);
  const { n } = rows('SELECT COUNT(*) AS n FROM users WHERE pending_rates IS NOT NULL')[0];
  assert.equal(n, 25);
});

test('check: un rate limit che non passa non continua all’infinito', async () => {
  await seed(3);
  fake.onCall = (method) => new BotApiError(method, 429, 'Too Many Requests', { retry_after: 1 });
  const { last } = await runAll('check');
  assert.equal(last.done, true);
  assert.equal(last.failed, 3);
});

test('check: rimuove chi ha bloccato il bot, non chi ha un errore passeggero', async () => {
  await seed(5);
  fake.onCall = (method, p) => ({
    1001: new BotApiError(method, 403, 'Forbidden: bot was blocked by the user'),
    1002: new BotApiError(method, 500, 'Internal Server Error'),
    1003: new TypeError('rete'),
  }[p.chat_id]);
  const { last } = await runAll('check');
  assert.deepEqual([last.sent, last.failed, last.gone, last.removed], [2, 2, 1, 1]);
  assert.equal(await store.userExists('1001'), false);
  assert.equal(await store.countUsers(), 4);
});

test('check: se quasi tutti risultano irraggiungibili non rimuove nessuno e avvisa', async () => {
  await setConfig({ adminUserId: 999 });
  await seed(30);
  failFor(Array.from({ length: 25 }, (_, i) => String(1000 + i)), 400, 'Bad Request: chat not found');
  const { last } = await runAll('check');
  assert.equal(last.removed, 0);
  assert.equal(await store.countUsers(), 30);
  assert.match(fake.calls.at(-1).params.text, /25 invii su 30/);
});

test('check: un utente con dati non formattabili non ferma gli altri', async () => {
  await seed(3);
  sqlite.exec("UPDATE users SET luce_energia = 9e999 WHERE user_id = '1001'");
  const { last } = await runAll('check');
  assert.deepEqual([last.sent, last.failed], [2, 1]);
});

test('check: avvisa se le tariffe sono vecchie o mancano', async () => {
  await setConfig({ adminUserId: 999 });
  await check({}, {});
  assert.match(fake.calls[0].params.text, /Non ci sono tariffe/);
  fake.calls = [];
  const rate = { servizio: 'luce', tipo: 'fissa', fascia: 'monoraria', energia: 0.1, commercializzazione: 72 };
  await store.saveRates(daysBefore(romeDate(), 4), [rate]);
  await check({}, {});
  assert.match(fake.calls[0].params.text, /controlla lo scraper/);
  fake.calls = [];
  await store.saveRates(daysBefore(romeDate(), 3), [rate]);
  await check({}, {});
  assert.deepEqual(fake.calls, []);
});

test('remind: un promemoria per scadenza', async () => {
  const scadenza = daysBefore(romeDate(), -10);
  await store.saveUser('1', { luce: { ...luce, scadenza }, gas: { ...luce, scadenza } });
  await store.saveUser('2', { luce });
  assert.equal((await runAll('remind')).last.sent, 1);
  assert.deepEqual(rows("SELECT luce_scadenza_reminded AS l, gas_scadenza_reminded AS g FROM users WHERE user_id = '1'"), [{ l: scadenza, g: scadenza }]);
  assert.equal((await runAll('remind')).last.sent, 0);
});

test('broadcast: senza conferma mostra solo l’anteprima', async () => {
  await seed(3);
  const preview = await broadcast({ text: ' Ciao ' }, {});
  assert.deepEqual([preview.preview, preview.recipients], ['Ciao', 3]);
  assert.deepEqual(recipients(), []);
  for (const bad of [{}, { text: ' ' }, { text: 'x'.repeat(4097) }, { text: 'a', to: [] }]) await assert.rejects(broadcast(bad, {}), TypeError);
});

test('broadcast: a tutti o a un elenco, senza rimuovere utenti', async () => {
  await seed(30);
  failFor(['1000'], 403, 'Forbidden: bot was blocked by the user');
  const { last } = await runAll('broadcast', { text: 'Ciao', confirm: true });
  assert.deepEqual([last.sent, last.removed], [29, 0]);
  assert.equal(await store.countUsers(), 30);
  fake.calls = [];
  fake.onCall = null;
  await runAll('broadcast', { text: 'Ciao', confirm: true, to: [7, 8, 7] });
  assert.deepEqual(recipients(), ['7', '8']);
});

test('configure: imposta, mostra e rimuove i campi', async () => {
  const r = await configure({ adminUserId: 999, telegramChannel: ' @canale ' });
  assert.deepEqual(r, {
    config: { adminUserId: 999, telegramChannel: '@canale' }, webApp: 'https://app123456.tgcloud.ai/', adminReachable: true,
  });
  await configure({ telegramChannel: null });
  assert.deepEqual((await configure()).config, { adminUserId: 999 });
  await assert.rejects(configure({ token: 'x' }), TypeError);
  fake.onCall = (method) => new BotApiError(method, 403, 'Forbidden: bot was blocked by the user');
  assert.equal((await configure({ adminUserId: 5 })).adminReachable, false);
});

test('gli errori degli handler arrivano all’admin, quelli passeggeri no', async () => {
  await setConfig({ adminUserId: 999 });
  const alerts = () => fake.calls.filter((c) => c.params.chat_id === 999).map((c) => c.params.text);
  failFor(['123456789'], 400, 'Bad Request: message is not modified');
  await handleUpdate({ message: message('/help') }, {});
  assert.deepEqual(alerts(), []);
  failFor(['123456789'], 403, 'Forbidden: bot was blocked by the user');
  await handleUpdate({ message: message('/help') }, { message: { text: '<b>&'.repeat(2000) } });
  const [alert] = alerts();
  assert.match(alert, /<b>Tipo:<\/b> TelegramError 403\n<b>Messaggio:<\/b> Forbidden/);
  assert.ok(alert.length < 4096 && !alert.split('Update:</b>')[1].includes('<'), alert.length);
  // Se nemmeno l'avviso parte, l'handler non fallisce.
  fake.onCall = (method) => new BotApiError(method, 403, 'Forbidden');
  await handleUpdate({ message: message('/help') }, {});
});

test('gli orari dello schedule corrispondono alle ore italiane in ogni stagione', async () => {
  const jsonc = readFileSync(new URL('../tgcloud.jsonc', import.meta.url), 'utf8');
  const { schedules } = JSON.parse(jsonc.replace(/^\s*\/\/.*$/gm, ''));
  for (const [name, hour] of Object.entries(HOURS)) {
    const [minute, hours] = schedules[name].cron.split(' ');
    for (const [y, m, d] of [[2026, 0, 15], [2026, 6, 15], [2026, 2, 29], [2026, 9, 25]]) {
      const due = hours.split(',').map((h) => Date.UTC(y, m, d, h, minute) / 1000)
        .filter((time) => isDue(name, { task: { schedule: { name, time } } }));
      assert.equal(due.length, 1, `${name} (${hour}:00) il ${d}/${m + 1}`);
    }
  }
  assert.deepEqual(await check({}, { task: { schedule: { time: Date.UTC(2026, 0, 15, 10) / 1000 } } }), { skipped: true });
});

test('importa il database della versione Go senza sovrascrivere nulla', async (t) => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/octotracker-`);
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(`${dir}/db`, readTestdata('database/testdata/python_fixture.db'));
  const { DatabaseSync } = await import('node:sqlite');
  const source = new DatabaseSync(`${dir}/db`);
  const inputs = [];
  const counts = importDatabase(`${dir}/db`, (table, list) => inputs.push(JSON.parse(JSON.stringify({ table, rows: list }))));
  assert.ok(counts.users > 0 && counts.rate_history > 0);
  // Righe già presenti con gli stessi id di quelle da importare: non devono farle scartare.
  await store.saveRates('2020-01-01', [{ servizio: 'luce', tipo: 'fissa', fascia: 'monoraria', energia: 1, commercializzazione: 1 }]);
  for (const input of inputs) assert.equal((await importData(input)).inserted, input.rows.length);
  sqlite.exec("DELETE FROM rate_history WHERE data_fonte = '2020-01-01'");
  for (const table of ['users', 'feedback', 'rate_history']) {
    const want = source.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
    const got = rows(`SELECT * FROM ${table} ORDER BY 1`);
    assert.equal(got.length, want.length);
    want.forEach((w, i) => assert.deepEqual({ ...got[i], id: 0 }, { ...Object.fromEntries(Object.keys(got[i]).map((k) => [k, w[k]])), id: 0 }));
  }
  sqlite.exec('UPDATE users SET luce_energia = 0.5');
  for (const input of inputs) assert.equal((await importData(input)).inserted, 0);
  assert.equal(rows('SELECT DISTINCT luce_energia AS e FROM users')[0].e, 0.5);
  await assert.rejects(importData({ table: 'sessions', rows: [] }), TypeError);
  assert.equal((await importData()).users, counts.users);
  // Il backup ha lo stesso formato dell'importazione.
  await setConfig({ adminUserId: 999 });
  await backup({}, {});
  const data = JSON.parse(new TextDecoder().decode(fake.calls.at(-1).params.document.bytes));
  reset();
  for (const table of Object.keys(data)) await importData({ table, rows: data[table] });
  assert.equal(await store.countUsers(), counts.users);
});

test('backup: richiede un admin configurato', async () => {
  await assert.rejects(backup({}, {}));
  assert.deepEqual(await getConfig(), {});
});

test('il risultato di tgcloud run si legge senza mostrare i dati inviati', () => {
  assert.deepEqual(parseResult("> importData({rows:[{user_id:'7'}]})\n< {inserted:1,users:3}  9ms\n"), { inserted: 1, users: 3 });
  assert.throws(() => parseResult("> importData({rows:[{user_id:'7'}]})\n✗ App not found\n"), /^Error: ✗ App not found$/);
  assert.throws(() => parseResult("> importData({rows:[{user_id:'7'}]})\n"), (e) => !e.message.includes('7'));
});

test('i blocchi dell’importazione restano sotto il limite', () => {
  const list = Array.from({ length: 50 }, (_, id) => ({ id, testo: 'è'.repeat(20) }));
  const parts = [...chunks(list, 500)];
  assert.deepEqual(parts.flat(), list);
  assert.ok(parts.length > 1 && parts.every((p) => Buffer.byteLength(JSON.stringify(p)) <= 501));
});
