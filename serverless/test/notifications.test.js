// Testi e dati di notifiche e promemoria contro le golden Go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as c from '../tgcloud/lib/checker.js';
import * as r from '../tgcloud/lib/reminder.js';
import { golden, isIsoDate } from './helpers.js';

const user = (u) => ({ id: 'u1', luce: u.luce, gas: u.gas ?? null, lastNotified: u.last_notified_rates ?? {}, reminded: {} });

test('checker: golden', () => {
  const g = golden('checker/testdata/checker_golden.json');
  for (const k of g.cases) {
    const u = user(k.user);
    const rate = (s) => u[s] && c.currentRate(k.rates, s, u[s]);
    const check = (want, fn, expected) => {
      if (want.error) assert.throws(fn, /commercializzazione/, k.tag);
      else assert.deepEqual(fn(), expected(want), k.tag);
    };
    for (const s of ['luce', 'gas']) {
      const cmp = u[s] ? c.compareUtility(u[s], rate(s)) : { energia: 'same', comm: 'same', mixed: false };
      const w = k.savings[s];
      const side = (saving, worse) => (saving ? 'better' : worse ? 'worse' : 'same');
      assert.deepEqual([cmp.energia, cmp.comm, cmp.mixed],
        [side(w.energia, w.energia_worse), side(w.comm, w.comm_worse), w.is_mixed], k.tag);
      check(k.show[s], () => c.evaluateUtility(s, u[s], rate(s)), ({ show, estimated }) => ({ show, estimate: estimated }));
    }
    check(k.current_octopus, () => c.relevantRates(u, k.rates), (w) => JSON.parse(w.json));

    const verdicts = (luce, gas, le = null, ge = null) => ({ luce: { show: luce, estimate: le }, gas: { show: gas, estimate: ge } });
    const text = (w) => g.messages[w.msg];
    check(k.message_default, () => c.notificationMessage(u, k.rates, verdicts(true, true)), text);
    const v = k.message_variant;
    check(v, () => c.notificationMessage(u, k.rates, verdicts(v.show_luce, v.show_gas, v.luce_estimated, v.gas_estimated)), text);
    const p = k.pending_variant;
    check(p, () => c.pendingRates(u, k.rates, verdicts(p.show_luce, p.show_gas)), (w) => JSON.parse(w.json));
    check(k.prepare, () => c.prepareNotification(u, k.rates), ({ value }) => value && {
      text: g.messages[value.message], current: JSON.parse(value.current_octopus), pending: JSON.parse(value.pending),
    });
  }
});

test('promemoria: golden', () => {
  const g = golden('reminder/testdata/reminder_golden.json');
  const expiring = (list) => list.map((e) => ({ servizio: e.servizio, scadenza: e.scadenza, daysLeft: e.days_left }));
  const iso = (k) => [k.user.luce, k.user.gas].every((u) => isIsoDate(u?.scadenza));
  for (const k of g.cases.filter(iso)) {
    const u = { ...user(k.user), reminded: k.reminded };
    const got = r.expiringServices(u, k.today);
    assert.deepEqual(got, expiring(k.expiring));
    if (k.message != null) assert.equal(r.reminderMessage(got, u, k.rates), k.message);
    assert.equal(got.length > 0, k.prepare != null);
  }
  for (const k of g.format_cases.filter(iso)) assert.equal(r.reminderMessage(expiring(k.expiring), user(k.user), k.rates), k.message);
  for (const [n, want] of Object.entries(g.days_left)) assert.equal(r.daysLeftText(Number(n)), want);
});
