// Le conversazioni e i comandi, attraverso il dispatcher, contro le golden Go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BotApiError } from 'sdk';
import { dispatch } from '../tgcloud/lib/dispatcher.js';
import { setConfig } from '../tgcloud/lib/config.js';
import { cooldownHours } from '../tgcloud/lib/feedback.js';
import { helpMessage, statusMessage } from '../tgcloud/lib/commands.js';
import { confirmationMessage, validateNumber } from '../tgcloud/lib/registration.js';
import { textHtml } from '../tgcloud/lib/text-html.js';
import { isCommand } from '../tgcloud/lib/telegram.js';
import * as store from '../tgcloud/lib/store.js';
import { USER, denorm, failing, fake, golden, isIsoDate, message, normalizeCalls, press, reset, rows, sqlite } from './helpers.js';

const uid = String(USER);

const payload = (update) => {
  if (update.message) return { message: update.message };
  if (update.callback_query) return { query: update.callback_query };
  return null; // messaggi modificati: il bot serverless non li riceve
};

/** Esegue un update e restituisce l'esito osservabile. */
async function run(p, fail) {
  fake.calls = [];
  fake.onCall = failing(fail, BotApiError);
  let error = null;
  let handled;
  try { handled = await dispatch(p); } catch (e) { error = e; }
  return { error, handled, calls: normalizeCalls(fake.calls) };
}

const seedSession = (conv, state, data = {}) => store.saveSession(uid, { data, chats: state ? { [USER]: { [conv]: state } } : {} });
const stateOf = async (conv) => (await store.loadSession(uid)).chats[USER]?.[conv] ?? null;
const dataOf = async () => (await store.loadSession(uid)).data;
const userOf = async () => {
  const u = await store.loadUser(uid);
  return u && { luce: u.luce, gas: u.gas };
};
const saved = (user) => user && { luce: user.luce, gas: user.gas ?? null };

test('registrazione, passo per passo: golden', async (t) => {
  const STATE = {
    start: null, tipo_tariffa: 'TIPO_TARIFFA', luce_tipo_variabile: 'LUCE_TIPO_VARIABILE', luce_energia: 'LUCE_ENERGIA',
    luce_comm: 'LUCE_COMM', luce_attivazione: 'LUCE_ATTIVAZIONE', skip_luce_attivazione: 'LUCE_ATTIVAZIONE',
    vuoi_consumi_luce: 'VUOI_CONSUMI_LUCE', luce_consumo_f1: 'LUCE_CONSUMO_F1', luce_consumo_f2: 'LUCE_CONSUMO_F2',
    luce_consumo_f3: 'LUCE_CONSUMO_F3', ha_gas: 'HA_GAS', gas_tipo_tariffa: 'GAS_TIPO', gas_energia: 'GAS_ENERGIA',
    gas_comm: 'GAS_COMM', gas_attivazione: 'GAS_ATTIVAZIONE', skip_gas_attivazione: 'GAS_ATTIVAZIONE',
    vuoi_consumi_gas: 'VUOI_CONSUMI_GAS', gas_consumo: 'GAS_CONSUMO',
  };
  let checked = 0;
  for (const s of golden('handlers/registration/testdata/handlers_golden.json')) {
    const p = payload(s.update);
    if (s.name.endsWith('_business')) continue; // il bot non è collegato ad account business
    // Un testo vuoto non supera il filtro; gli underscore nei numeri li accettava solo Python.
    if (!p || p.message?.text === '' || p.message?.text?.includes('_')) continue;
    await t.test(s.name, async () => {
      reset();
      await setConfig({ telegramChannel: s.channel?.trim() });
      if (s.db_user) await store.saveUser(uid, denorm(s.db_user));
      const data = denorm(s.user_data ?? {});
      // NaN e infiniti non arrivano mai in user_data: validateNumber li rifiuta.
      if (Object.values(data).some((v) => typeof v === 'number' && !Number.isFinite(v))) return;
      await seedSession('registration', STATE[s.handler], data);
      const r = await run(p, s.fail);
      const want = denorm(s.expected);
      assert.equal(!!r.error, !!want.error, r.error?.stack);
      assert.deepEqual(r.calls, normalizeCalls(want.calls));
      if (!want.error) assert.equal(await stateOf('registration'), want.state === 'END' ? null : want.state);
      assert.deepEqual(await dataOf(), want.user_data);
      assert.deepEqual(await userOf(), saved(want.db_user));
      checked++;
    });
  }
  assert.ok(checked > 350, `solo ${checked} casi`);
});

test('registrazione, flussi completi: golden', async (t) => {
  for (const s of golden('handlers/registration/testdata/flows_golden.json')) {
    // Qui gli altri comandi rispondono davvero e azzerano le risposte: vedi e2e.test.js.
    if (s.name === 'commands_inside_conversation') continue;
    await t.test(s.name, async () => {
      await setConfig({ telegramChannel: s.channel?.trim() });
      if (s.db_user) await store.saveUser(uid, denorm(s.db_user));
      for (const [i, step] of s.steps.entries()) {
        const p = payload(step.update);
        if (!p) continue;
        const r = await run(p, step.fail);
        const want = denorm(step.expected);
        const where = `passo ${i}`;
        // Nelle golden c'è solo questa conversazione: niente risposta ai comandi estranei, /cancel e /help finti.
        if (!isCommand(p.message) || want.calls.some((x) => !x.params.text?.startsWith('STUB'))) assert.deepEqual(r.calls, normalizeCalls(want.calls), where);
        assert.equal(!!r.error, want.events.some((e) => e.error), where);
        if (String((p.message ?? p.query).from.id) !== uid) continue;
        assert.equal(await stateOf('registration'), want.state, where);
        assert.deepEqual(await dataOf(), want.user_data, where);
        assert.deepEqual(await userOf(), saved(want.db_user), where);
      }
    });
  }
});

test('riepilogo della registrazione: golden', () => {
  for (const c of golden('handlers/registration/testdata/confirmation_golden.json')) {
    const user = denorm(c.user);
    if (![user.luce, user.gas].every((u) => isIsoDate(u?.scadenza))) continue;
    if (c.message == null) assert.throws(() => confirmationMessage(user));
    else assert.equal(confirmationMessage(user), c.message);
  }
});

test('validateNumber: golden', () => {
  let numbers = 0;
  for (const [text, value, error] of golden('handlers/registration/testdata/validate_golden.json')) {
    // Python accetta cifre Unicode e underscore: non fa parte del contratto.
    if (/_|[^\x00-\x7f]/.test(text)) continue;
    const got = validateNumber(text);
    assert.equal(got.error ?? null, error, JSON.stringify(text));
    const want = value === null ? undefined : Number(typeof value === 'object' ? value.$float : value);
    assert.ok(got.value === want, `${JSON.stringify(text)}: ${got.value} invece di ${want}`);
    if (want !== undefined) numbers++;
  }
  assert.ok(numbers > 100, `solo ${numbers} numeri validi`);
});

// Le golden dei comandi registrano i metodi di python-telegram-bot.
const METHODS = { sendMessage: 'reply_text', editMessageText: 'edit_message_text', answerCallbackQuery: 'answer' };
const simplify = (calls) => calls.map(({ method, params: p = {} }) => (method === 'answerCallbackQuery' ? { method: 'answer' }
  : { method: METHODS[method], text: p.text, parse_mode: p.parse_mode ?? null, reply_markup: p.reply_markup ?? null }));

test('feedback: golden', async (t) => {
  const g = golden('handlers/feedback/testdata/handlers_golden.json');
  const now = Date.UTC(g.now[0], g.now[1] - 1, ...g.now.slice(2, 6)) + Math.trunc(g.now[6] / 1000);
  const UPDATE = {
    command: () => ({ message: message('/feedback') }),
    rating: (c) => ({ query: press(c.data) }),
    comment: (c) => ({ message: message(c.text) }),
    skip: () => ({ query: press('skip_comment') }),
    cancel_message: () => ({ message: message('/cancel') }),
  };
  const STATE = { command: null, rating: 'RATING', comment: 'COMMENT', skip: 'COMMENT', cancel_message: 'COMMENT' };
  let checked = 0;
  for (const [i, c] of g.cases.entries()) {
    // Voti fuori da rating_N, commenti vuoti e comandi come commento non superano i filtri della conversazione.
    if (!UPDATE[c.handler] || (c.handler === 'rating' && !/^rating_\d$/.test(c.data)) || (c.handler === 'comment' && !c.text)) continue;
    await t.test(`${i} ${c.handler}`, async (st) => {
      st.mock.timers.enable({ apis: ['Date'], now });
      if (c.with_user !== false) {
        await store.saveUser(uid, { luce: { tipo: 'fissa', fascia: 'monoraria', energia: 0.1, commercializzazione: 72 } });
        if (c.last_feedback) sqlite.prepare('UPDATE users SET last_feedback_at = ?').run(c.last_feedback);
      }
      await seedSession('feedback', STATE[c.handler], c.user_data ?? {});
      const r = await run(UPDATE[c.handler](c));
      assert.equal(r.error, null);
      assert.deepEqual(simplify(r.calls), c.out.calls.map((x) => (x.method === 'answer' ? { method: 'answer' } : x)));
      assert.equal(await stateOf('feedback'), c.out.result === 'END' ? null : c.out.result);
      assert.deepEqual(await dataOf(), c.out.user_data_after);
      assert.deepEqual(rows('SELECT rating, comment, feedback_type FROM feedback'), c.out.feedbacks);
      checked++;
    });
  }
  assert.ok(checked > 40, `solo ${checked} casi`);
});

test('attesa tra due feedback: golden', () => {
  const g = golden('handlers/feedback/testdata/cooldown_golden.json');
  const now = Date.UTC(g.now[0], g.now[1] - 1, ...g.now.slice(2, 6)) + g.now[6] / 1000;
  for (const c of g.cases) {
    const hours = cooldownHours(c.last, now);
    assert.equal(hours === null, c.can, c.last);
    if (!c.can) assert.ok(c.msg.endsWith(`tra circa ${hours}h.`), `${c.last}: ${hours}`);
  }
});

test('aggiornamento tariffe dal pulsante: golden', async (t) => {
  const STATE = { yes: null, no: null, choice: 'ASK_SCADENZA', date: 'UPDATE_DATE', skip: 'UPDATE_DATE' };
  for (const s of golden('handlers/rateupdate/testdata/handlers_golden.json')) {
    await t.test(s.name, async () => {
      const { user, pending, user_data: data } = s.setup;
      if (user) await store.saveUser(uid, user);
      if (pending) sqlite.prepare('UPDATE users SET pending_rates = ?').run(JSON.stringify(pending));
      await seedSession('rate_update', STATE[s.steps[0].handler], data ?? {});
      for (const [i, step] of s.steps.entries()) {
        const want = s.out[i];
        const where = `passo ${i} (${step.handler})`;
        const p = step.kind === 'callback'
          ? { query: press(step.data, { ...step.message, text: step.message.text }) }
          : { message: message(step.text ?? '') };
        if (step.kind === 'callback' && step.data.includes('\n')) return; // mai inviato da Telegram
        if (!step.text && step.kind !== 'callback') return; // un messaggio senza testo non supera il filtro
        // La golden prosegue anche dopo la fine: qui lo stato va rimesso.
        if (STATE[step.handler] && !await stateOf('rate_update')) await seedSession('rate_update', STATE[step.handler], await dataOf());
        const r = await run(p);
        assert.equal(!!r.error, !!want.exception, r.error?.stack ?? where);
        assert.deepEqual(simplify(r.calls), want.calls.map((x) => (x.method === 'answer' ? { method: 'answer' } : x)), where);
        if (!want.exception) assert.equal(await stateOf('rate_update'), want.result === 'END' ? null : want.result, where);
        assert.deepEqual(await dataOf(), want.user_data_after, where);
        assert.deepEqual(await userOf(), saved(want.user_after), where);
        const raw = rows('SELECT pending_rates AS p FROM users')[0]?.p;
        assert.deepEqual(raw ? JSON.parse(raw) : null, want.pending_after, where);
      }
    });
  }
});

test('textHtml: golden', () => {
  for (const c of golden('handlers/rateupdate/testdata/texthtml_golden.json')) {
    const msg = { text: c.text, entities: c.entities };
    if (c.exception) assert.throws(() => textHtml(msg));
    else assert.equal(textHtml(msg), c.html);
  }
});

test('comandi: golden', async (t) => {
  const g = golden('handlers/commands/testdata/commands_golden.json');
  for (const [name, text] of Object.entries({ status: '/status', remove: '/remove', cancel: '/cancel', unknown: '/boh' })) {
    for (const [i, c] of g[name].entries()) {
      await t.test(`${name} ${i}`, async () => {
        if (c.user) {
          if (c.out.exception) { assert.throws(() => statusMessage(c.user)); return; }
          await store.saveUser(uid, c.user);
        }
        await seedSession('registration', null, { luce_tipo: 'fissa' });
        const r = await run({ message: message(text) });
        assert.equal(r.error, null, r.error?.stack);
        assert.deepEqual(simplify(r.calls), c.out.calls.map((x) => ({ method: 'reply_text', ...x })));
        if ('user_exists_after' in c.out && c.out.user_exists_after !== null) {
          assert.equal(await store.userExists(uid), c.out.user_exists_after);
        }
      });
    }
  }
  for (const c of g.help) assert.equal(helpMessage(c.channel, c.checker_hour), c.out.calls[0].text);
});

test('/history apre la Mini App pubblicata con il bot', async () => {
  const g = golden('handlers/commands/testdata/commands_golden.json').history;
  const registered = g.find((c) => c.user && c.webapp_url === 'https://example.com/app/');
  await store.saveUser(uid, registered.user);
  const { calls } = await run({ message: message('/history') });
  const [want] = structuredClone(registered.out.calls);
  want.reply_markup.inline_keyboard[0][0].web_app.url = 'https://app123456.tgcloud.ai/';
  assert.deepEqual(simplify(calls), [{ method: 'reply_text', ...want }]);

  await store.removeUser(uid);
  const missing = g.find((c) => !c.user);
  assert.deepEqual(simplify((await run({ message: message('/history') })).calls), [{ method: 'reply_text', ...missing.out.calls[0] }]);
});

test('una sessione sopravvive fra update e sparisce quando finisce', async () => {
  await run({ message: message('/start') });
  await run({ query: press('tipo_fissa') });
  assert.equal(rows('SELECT * FROM sessions').length, 1);
  await run({ message: message('/cancel') });
  assert.equal(rows('SELECT * FROM sessions').length, 0);
});

test('i messaggi senza mittente vengono ignorati', async () => {
  const { from, ...post } = message('/start');
  assert.equal(await dispatch({ message: post }), false);
});

test('in un topic la risposta resta nel topic', async () => {
  const { calls } = await run({ message: message('/help', { is_topic_message: true, message_thread_id: 7, direct_messages_topic: { topic_id: 9 } }) });
  assert.equal(calls[0].params.message_thread_id, 7);
  assert.equal(calls[0].params.direct_messages_topic_id, 9);
});
