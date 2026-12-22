// Scenari completi della versione Go: update, checker e database insieme.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOURS } from '../tgcloud/lib/schedule.js';
import message from '../tgcloud/handlers/message.js';
import callbackQuery from '../tgcloud/handlers/callback_query.js';
import check from '../tgcloud/tasks/check.js';
import * as store from '../tgcloud/lib/store.js';
import { fake, golden, normalizeCalls, rows } from './helpers.js';

HOURS.check = 10; // l'ora configurata quando le golden sono state generate

/** Le golden e2e hanno i parametri come testo e la Mini App non configurata. */
const want = (calls) => normalizeCalls(calls.map(({ method, params }) => ({
  method,
  params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, k === 'reply_markup' ? JSON.parse(v) : v])),
})));
const got = () => normalizeCalls(fake.calls).map(({ method, params }) => ({
  method,
  params: Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'object' ? v : String(v)])),
}));

for (const s of golden('app/testdata/e2e_golden.json')) {
  test(s.name, async () => {
    for (const [i, step] of s.steps.entries()) {
      const where = `passo ${i}`;
      fake.calls = [];
      if (step.seed_rates) {
        const { data_fonte: date, rates } = step.seed_rates;
        await store.saveRates(date, rates.map((r) => ({ ...r, codOfferta: r.cod_offerta })));
      } else if (step.checker) {
        await check({}, {});
        assert.deepEqual(got(), want(step.calls), where);
      } else if (step.check_db) {
        const [user] = await store.loadUsersAfter('', 1);
        const db = step.check_db;
        assert.deepEqual(user ? { luce: user.luce, gas: user.gas } : null, db.user, where);
        assert.equal(rows('SELECT pending_rates AS p FROM users')[0]?.p != null, db.pending, where);
        assert.equal(rows('SELECT * FROM feedback').length, db.feedback_count, where);
      } else if (step.update) {
        const { message: m, callback_query: q } = step.update;
        if (m) await message(m, { update: step.update });
        else if (q) await callbackQuery(q, { update: step.update });
        else continue; // messaggi modificati: il bot serverless non li riceve
        if (m?.text === '/history' && got()[0]?.params.reply_markup) continue; // coperto in conversations.test.js
        assert.deepEqual(got(), want(step.calls), where);
      }
    }
  });
}
