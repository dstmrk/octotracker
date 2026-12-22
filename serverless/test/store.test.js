import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as store from '../tgcloud/lib/store.js';
import { golden, rows, sqlite } from './helpers.js';

const luce = { tipo: 'fissa', fascia: 'monoraria', energia: 0.15, commercializzazione: 70 };

test('applyPendingRates: golden', async (t) => {
  for (const [i, c] of golden('database/testdata/apply_edge_golden.json').entries()) {
    await t.test(`${i} ${c.raw}`, async () => {
      await store.saveUser('u', {
        luce: { ...luce, consumo_f1: 2000, scadenza: '2026-12-01' },
        gas: { tipo: 'fissa', fascia: 'monoraria', energia: 0.45, commercializzazione: 84, consumo_annuo: 1000, scadenza: '2027-01-01' },
      });
      await store.saveNotified('u', { luce: { energia: 0.1, commercializzazione: 60 } }, {});
      await store.markReminded('u', 'luce', '2026-12-01');
      await store.markReminded('u', 'gas', '2027-01-01');
      sqlite.prepare('UPDATE users SET pending_rates = ?').run(c.raw);
      const { esito } = await store.applyPendingRates('u');
      // Dove Python lanciava un'eccezione il bot risponde "riprova con /update".
      assert.equal(esito, c.exception ? 'validation_error' : c.result[1]);
      const [r] = rows(`SELECT luce_tipo, luce_fascia, luce_energia, luce_commercializzazione, gas_tipo, gas_fascia,
        gas_energia, gas_commercializzazione, luce_consumo_f1, luce_consumo_f2, luce_consumo_f3, gas_consumo_annuo,
        luce_scadenza, gas_scadenza, luce_scadenza_reminded, gas_scadenza_reminded, last_notified_rates, pending_rates FROM users`);
      const parse = (row) => row.map((v, k) => (k === 16 && v ? JSON.parse(v) : v));
      assert.deepEqual(parse(Object.values(r)), parse(c.row));
    });
  }
});

test('due tocchi sullo stesso pulsante applicano le tariffe una volta sola', async () => {
  await store.saveUser('u', { luce });
  await store.saveNotified('u', {}, { luce: { ...luce, energia: 0.1 }, updated_services: ['luce'] });
  const results = await Promise.all([store.applyPendingRates('u'), store.applyPendingRates('u')]);
  assert.deepEqual(results.map((r) => r.esito).sort(), ['no_pending', 'ok']);
  assert.deepEqual(results.find((r) => r.esito === 'ok').fisse, ['luce']);
});

test('saveUser rifiuta tipi e fasce sconosciuti', async () => {
  await assert.rejects(store.saveUser('u', { luce: { ...luce, tipo: 'mista' } }), TypeError);
  await assert.rejects(store.saveUser('u', { luce, gas: { ...luce, fascia: 'trioraria' } }), TypeError);
});

test('un last_notified_rates illeggibile vale come mai notificato', async () => {
  await store.saveUser('u', { luce });
  sqlite.exec("UPDATE users SET last_notified_rates = 'rotto'");
  assert.deepEqual((await store.loadUser('u')).lastNotified, {});
});

test('rimuovere un utente rimuove i suoi feedback', async () => {
  for (const id of ['a', 'b']) {
    await store.saveUser(id, { luce });
    assert.equal(await store.saveFeedback(id, 5, null), true);
  }
  assert.equal(await store.saveFeedback('assente', 5, null), false);
  assert.equal(await store.removeUser('a'), true);
  assert.equal(await store.removeUser('a'), false);
  assert.deepEqual(rows('SELECT user_id FROM feedback'), [{ user_id: 'b' }]);
  assert.equal(await store.removeUsers(['b', 'c']), 1);
  assert.deepEqual(rows('SELECT * FROM feedback'), []);
});

test('saveRates ignora le tariffe già presenti e accetta una commercializzazione assente', async () => {
  const rate = { servizio: 'luce', tipo: 'fissa', fascia: 'monoraria', energia: 0.1, commercializzazione: null, codOfferta: 'X' };
  assert.equal(await store.saveRates('2026-01-01', [rate]), 1);
  assert.equal(await store.saveRates('2026-01-01', [{ ...rate, energia: 9 }, { ...rate, tipo: 'variabile' }]), 1);
  assert.equal(await store.saveRates('2026-01-01', []), 0);
  assert.deepEqual(rows("SELECT energia, commercializzazione, cod_offerta FROM rate_history WHERE tipo = 'fissa'"),
    [{ energia: 0.1, commercializzazione: null, cod_offerta: 'X' }]);
  assert.deepEqual((await store.currentRates()).luce.fissa, { monoraria: { energia: 0.1, cod_offerta: 'X' } });
});

test('statistiche dello storico: golden', async () => {
  const float = (hex) => Buffer.from(hex, 'hex').readDoubleBE();
  const day = (i) => new Date(Date.now() - (i + 1) * 86400_000).toISOString().slice(0, 10);
  const insert = "INSERT INTO rate_history (data_fonte, servizio, tipo, fascia, energia) VALUES (?, 'gas', 'fissa', 'monoraria', ?)";
  for (const c of golden('database/testdata/python_values_golden.json').stats) {
    const data = c.data.map(float);
    if (!data.length || data.length > 3000 || !data.every(Number.isFinite)) continue;
    sqlite.exec('DELETE FROM rate_history');
    // Le righe escono in ordine di data: l'ultima è la più vecchia.
    const add = sqlite.prepare(insert);
    data.forEach((v, i) => add.run(day(data.length - i), v));
    const { stats } = await store.rateHistory('gas', 'fissa', 'monoraria', 3650);
    assert.deepEqual([stats.min, stats.max, stats.avg], [c.min_bits, c.max_bits, c.avg_bits].map(float));
  }
});

test('le sessioni ferme da una settimana vengono eliminate', async () => {
  await store.saveSession('vecchia', { data: { a: 1 }, chats: {} });
  sqlite.exec("UPDATE sessions SET updated_at = datetime('now', '-8 days')");
  await store.saveSession('nuova', { data: { a: 1 }, chats: {} });
  await store.purgeSessions();
  assert.deepEqual(rows('SELECT user_id FROM sessions'), [{ user_id: 'nuova' }]);
});
