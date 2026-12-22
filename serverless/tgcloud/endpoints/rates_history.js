import { EndpointError } from 'sdk';
import { rateHistory } from '../lib/store.js';

const VALUES = {
  servizio: ['gas', 'luce'],
  tipo: ['fissa', 'variabile'],
  fascia: ['bioraria', 'monoraria', 'trioraria'],
};
const DEFAULT_DAYS = 365;
const MAX_DAYS = 3650;

/** Giorni richiesti: 365 se il valore non è valido, al massimo 10 anni. */
function parseDays(value) {
  const s = String(value ?? '').trim();
  const days = /^[+-]?\d+$/.test(s) ? Number(s) : 0;
  return days < 1 ? DEFAULT_DAYS : Math.min(days, MAX_DAYS);
}

export default async function (input) {
  const params = {};
  for (const [name, valid] of Object.entries(VALUES)) {
    const value = String(input[name] ?? '').trim();
    if (!value) throw new EndpointError(`Missing required parameter: ${name}`);
    if (!valid.includes(value)) {
      throw new EndpointError(`Invalid ${name}: ${value}. Must be one of: {'${valid.join("', '")}'}`);
    }
    params[name] = value;
  }
  return rateHistory(params.servizio, params.tipo, params.fascia, parseDays(input.days));
}
