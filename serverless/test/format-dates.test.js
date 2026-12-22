import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as f from '../tgcloud/lib/format.js';
import * as d from '../tgcloud/lib/dates.js';
import { golden, isIsoDate } from './helpers.js';

test('formatNumber: golden', () => {
  const g = golden('formatters/testdata/format_number_golden.json');
  for (const [value, ...results] of g.cases) {
    results.forEach((want, i) => assert.equal(f.formatNumber(Number(value), [0, 2, 3, 4][i]), want, `${value} (${i})`));
  }
  for (const [value, decimals, want] of g.others) if (decimals <= 100) assert.equal(f.formatNumber(Number(value), decimals), want, `${value} ${decimals}`);
  for (const [value, want] of g.defaults) assert.equal(f.formatNumber(Number(value)), want);
  for (const v of [NaN, Infinity, -Infinity]) assert.throws(() => f.formatNumber(v), RangeError);
});

test('roundEven: golden', () => {
  const float = (hex) => Buffer.from(hex, 'hex').readDoubleBE();
  for (const c of golden('database/testdata/python_values_golden.json').round6) {
    assert.equal(f.roundEven(float(c.bits), 6), float(c.result_bits));
  }
  assert.equal(f.toFixedEven(0.125, 2), '0.12');
  assert.equal(f.toFixedEven(-0.375, 2), '-0.38');
  assert.equal(f.toFixedEven(2.5, 0), '2');
});

test('etichette e consumi: golden', () => {
  const g = golden('formatters/testdata/formatters_golden.json');
  for (const c of g.labels) assert.equal(f.utilityLabel(c.tipo, c.utility), c.result);
  for (const c of g.units) assert.equal(f.utilityUnit(c.utility), c.result);
  for (const c of g.headers) assert.equal(f.typeDisplay(c.tipo, c.fascia), c.result[0]);
  for (const [fascia, prefix, f1, f2, f3, want] of g.consumption) {
    assert.equal(f.luceConsumption({ fascia, consumo_f1: f1, consumo_f2: f2, consumo_f3: f3 }, prefix ?? undefined), want);
  }
  for (const c of g.consumption_missing) {
    const run = () => f.luceConsumption({ fascia: c.fascia, consumo_f1: 1000, consumo_f2: c.f2, consumo_f3: c.f3 });
    if (c.error) assert.throws(run, TypeError);
    else assert.equal(run(), c.result);
  }
});

test('date: golden', () => {
  const g = golden('dateutil/testdata/dates_golden.json');
  for (const [from, months, want] of g.add_months) assert.equal(d.addMonths(from, months), want);
  for (const [from, want] of g.compute_expiry_date) assert.equal(d.expiryDate(from), want);
  for (const [value, want] of g.format_date_display) if (isIsoDate(value)) assert.equal(d.displayDate(value), want, value);
  for (const [value, today, want] of g.days_until) if (isIsoDate(value)) assert.equal(d.daysUntil(value, today), want, value);
  assert.equal(d.displayDate(null), '');
});

test('parseActivationDate: golden', () => {
  const g = golden('dateutil/testdata/parse_activation_date_golden.json');
  for (const [text, ...results] of g.cases) {
    if (/[\x1c-\x1f\x85]/.test(text)) continue; // caratteri di controllo che solo Python considera spazi
    results.forEach((want, i) => assert.equal(d.parseActivationDate(text, g.todays[0][i]), want, text));
  }
});

test('ora italiana con ora solare e legale', () => {
  assert.equal(d.romeHour(Date.UTC(2026, 11, 22, 10)), 11);
  assert.equal(d.romeHour(Date.UTC(2026, 6, 1, 9)), 11);
  assert.equal(d.romeHour(Date.UTC(2026, 6, 1, 22)), 0);
  assert.equal(d.romeDate(Date.UTC(2026, 6, 1, 22, 30)), '2026-07-02');
  assert.equal(d.daysBefore('2026-03-01', 1), '2026-02-28');
});
