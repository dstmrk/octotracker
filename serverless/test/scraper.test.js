import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areraReader, areraUrl, flatten, normalizedCode } from '../tgcloud/lib/arera.js';
import { XmlError } from '../tgcloud/lib/xml.js';
import { scrape } from '../tgcloud/lib/scraper.js';
import scrapeTask from '../tgcloud/tasks/scrape.js';
import backfill from '../tgcloud/tasks/backfill.js';
import { setConfig } from '../tgcloud/lib/config.js';
import { saveRates } from '../tgcloud/lib/store.js';
import { fake, golden, rows } from './helpers.js';

/** Le golden scrivono i numeri come testo. */
const asRow = (r) => [r.servizio, r.tipo, r.fascia, r.energia, r.commercializzazione, r.codOfferta];
const wantRow = (r) => r.map((v, i) => ((i === 3 || i === 4) && v !== null ? Number(v) : v));

test('lettura dei file ARERA: golden, anche a blocchi di 7 caratteri', () => {
  let checked = 0;
  for (const c of golden('scraper/testdata/parse_golden.json')) {
    if (!['E', 'G'].includes(c.service)) continue;
    for (const size of [Infinity, 7]) {
      const read = () => {
        const reader = areraReader(c.service);
        try {
          for (let i = 0; i < c.xml.length; i += size) reader.feed(c.xml.slice(i, i + size));
          return reader.result().rates;
        } catch (e) {
          if (e instanceof XmlError) return { fissa: {}, variabile: {} };
          throw e;
        }
      };
      if (c.exception) assert.throws(read);
      else {
        const want = typeof c.result === 'string' ? JSON.parse(c.result) : c.result;
        assert.deepEqual(read(), want[c.service === 'E' ? 'luce' : 'gas'], c.name);
        assert.deepEqual(flatten(c.service, read()).map(asRow), c.flat.map(wantRow), c.name);
      }
      checked++;
    }
  }
  assert.ok(checked > 100);
  for (const c of golden('scraper/testdata/normalized_code_golden.json')) assert.equal(normalizedCode(c.in), c.out);
});

/** Risposta di fetch per una voce `routes` della golden. */
function respond(route) {
  if (!route) return { ok: false, status: 404 };
  if (route.urlerror) throw new TypeError(route.urlerror);
  if (route.status && route.status !== 200) return { ok: false, status: route.status };
  const bytes = route.hex ? Buffer.from(route.hex, 'hex') : Buffer.from(route.body ?? route.incomplete);
  return {
    ok: true,
    status: 200,
    body: (async function* chunks() {
      for (let i = 0; i < bytes.length; i += 64) {
        if (route.fail_after !== undefined && i >= route.fail_after) throw new TypeError('connessione interrotta');
        yield new Uint8Array(bytes.subarray(i, i + 64));
      }
    }()),
  };
}

test('scelta del file e salvataggio: golden', async (t) => {
  for (const s of golden('scraper/testdata/fetch_golden.json')) {
    await t.test(s.name, async () => {
      const [y, m, d] = s.now;
      const today = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const asked = [];
      fake.fetch = async (url) => { asked.push(url); return respond(s.routes[url] ?? s.routes[Object.keys(s.routes).find((k) => url.endsWith(k))]); };
      if (s.exception) { await assert.rejects(scrape(today, s.max_days_back)); return; }
      const result = await scrape(today, s.max_days_back);
      const [saved] = s.saved;
      assert.equal(rows('SELECT * FROM rate_history').length, saved?.[1].length ?? 0);
      if (saved) {
        assert.equal(result.dataFonte, saved[0]);
        assert.deepEqual(result.rows.map(asRow), saved[1].map(wantRow));
      }
      if (s.name === 'month_boundary_urls') assert.ok(asked.includes(areraUrl('2026-02-28', 'E')));
    });
  }
});

test('URL dei file: il mese nel percorso è senza zero', () => {
  assert.equal(areraUrl('2026-01-23', 'E'),
    'https://www.ilportaleofferte.it/portaleOfferte/resources/opendata/csv/offerteML/2026_1/PO_Offerte_E_MLIBERO_20260123.xml');
});

const fixture = golden('scraper/testdata/fetch_golden.json')[0];
const file = (service) => Object.entries(fixture.routes).find(([k]) => k.includes(`_${service}_`))[1];
const anyDay = async (url) => respond(file(url.includes('_E_') ? 'E' : 'G'));

test('il task scrape salva le tariffe del giorno una volta sola', async () => {
  fake.fetch = anyDay;
  assert.equal((await scrapeTask({}, {})).inserted, 5);
  assert.equal((await scrapeTask({}, {})).inserted, 0);
});

test('il task scrape avvisa l’admin se un’offerta è illeggibile', async () => {
  await setConfig({ adminUserId: 999 });
  const broken = golden('scraper/testdata/fetch_golden.json').find((s) => s.exception);
  fake.fetch = async () => respond(Object.values(broken.routes)[0]);
  await assert.rejects(scrapeTask({}, {}));
  assert.equal(fake.calls[0].params.chat_id, 999);
  assert.match(fake.calls[0].params.text, /<b>Task:<\/b> scrape/);
});

test('backfill: un giorno per run, solo le tariffe mancanti', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 3, 10) });
  await setConfig({ adminUserId: 999 });
  fake.fetch = anyDay;
  await saveRates('2026-01-01', [{ servizio: 'luce', tipo: 'fissa', fascia: 'monoraria', energia: 9, commercializzazione: 9 }]);
  let input = { days: 2 };
  let result;
  for (let i = 0; i < 3; i++) {
    result = await backfill(input, {});
    input = fake.queued.shift()?.input;
  }
  assert.equal(result.done, true);
  assert.equal(input, undefined);
  assert.equal(result.inserted, 14);
  assert.deepEqual(rows('SELECT data_fonte AS d, COUNT(*) AS n FROM rate_history GROUP BY 1'),
    [{ d: '2026-01-01', n: 5 }, { d: '2026-01-02', n: 5 }, { d: '2026-01-03', n: 5 }]);
  assert.match(fake.calls.at(-1).params.text, /14 tariffe/);

  const dry = await backfill({ days: 0, dryRun: true }, {});
  assert.equal(dry.present, 1);
  await assert.rejects(backfill({ days: -1 }, {}), TypeError);
});
