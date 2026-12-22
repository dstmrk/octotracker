// Gli endpoint della Mini App contro le risposte dell'API HTTP della versione Go.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { EndpointError } from 'sdk';
import ratesCurrent from '../tgcloud/endpoints/rates_current.js';
import ratesHistory from '../tgcloud/endpoints/rates_history.js';
import userRates from '../tgcloud/endpoints/user_rates.js';
import { golden, sqlite } from './helpers.js';

const ENDPOINTS = { '/api/rates/history': ratesHistory, '/api/rates/current': ratesCurrent, '/api/user/rates': userRates };

/** Python stampa gli insiemi in ordine casuale. */
const sortSet = (s) => s.replace(/\{(.*)\}/, (_, items) => `{${items.split(', ').sort().join(', ')}}`);

for (const s of golden('api/testdata/http_golden.json').scenarios) {
  test(`API: golden, scenario ${s.name}`, async (t) => {
    let checked = 0;
    for (const c of s.cases) {
      const [request, ...headers] = Buffer.from(c.raw_hex, 'hex').toString().split('\r\n\r\n')[0].split('\r\n');
      const [method, target] = request.split(' ');
      // Metodi, intestazioni e firma degli init data ora li gestisce Telegram.
      if (method !== 'GET' || ![200, 400, 404].includes(c.status)) continue;
      const url = new URL(target, 'https://x');
      const auth = headers.find((h) => /^x-telegram-init-data:/i.test(h)).split(/: ?/).slice(1).join(':');
      const user = JSON.parse(new URLSearchParams(auth).get('user'));
      const want = JSON.parse(Buffer.from(c.body_hex, 'hex').toString());
      await t.test(c.name, async () => {
        s.sql.forEach((q) => sqlite.exec(q));
        let got;
        try {
          got = { success: true, data: JSON.parse(JSON.stringify(await ENDPOINTS[url.pathname](Object.fromEntries(url.searchParams), { initData: { user } }))) };
        } catch (e) {
          if (!(e instanceof EndpointError)) throw e;
          got = { success: false, error: sortSet(e.message) };
        }
        if (want.error) want.error = sortSet(want.error);
        assert.deepEqual(got, want);
      });
      checked++;
    }
    assert.ok(checked >= 3);
  });
}

/** Esegue la fetchAPI vera di webapp/js/app.js con un browser finto. */
function webapp(hostname, Serverless) {
  const source = readFileSync(new URL('../../webapp/js/app.js', import.meta.url), 'utf8');
  const fetched = [];
  const context = vm.createContext({
    window: {
      location: { hostname, origin: `https://${hostname}`, pathname: '/app/' },
      Telegram: { WebApp: { initData: 'firma', Serverless } },
      addEventListener() {},
    },
    document: { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
    fetch: async (url) => { fetched.push(String(url)); return { ok: true, status: 200, json: async () => ({ success: true, data: 'http' }) }; },
  });
  vm.runInContext(source, context);
  return { fetchAPI: (...args) => vm.runInContext('fetchAPI', context)(...args), fetched };
}

test('la Mini App usa gli endpoint serverless solo quando la serve Telegram', async () => {
  const calls = [];
  const sdk = { call: (name, input, done) => { calls.push([name, { ...input }]); done(null, 'serverless'); } };
  const cloud = webapp('app1.tgcloud.ai', sdk);
  assert.equal(await cloud.fetchAPI('/rates/history', { days: 30 }), 'serverless');
  assert.equal(await cloud.fetchAPI('/user/rates'), 'serverless');
  assert.deepEqual(calls, [['rates_history', { days: 30 }], ['user_rates', {}]]);
  assert.deepEqual(cloud.fetched, []);

  const pi = webapp('example.com', sdk);
  await pi.fetchAPI('/rates/current');
  assert.equal(pi.fetched.length, 1);
  assert.equal(calls.length, 2);

  const failing = webapp('app1.tgcloud.ai', { call: (_n, _i, done) => done({ message: 'User not found: 1' }) });
  await assert.rejects(failing.fetchAPI('/user/rates'), /User not found: 1/);
});
