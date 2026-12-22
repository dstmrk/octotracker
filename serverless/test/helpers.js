// Strumenti comuni ai test: golden della versione Go, database vuoto, update finti.
import { readFileSync } from 'node:fs';
import { beforeEach } from 'node:test';
import { fake } from 'sdk';
import { resetDatabase } from 'sdk/db';
import * as schema from '../tgcloud/schema.js';

const INTERNAL = new URL('../../internal/', import.meta.url);

export const readTestdata = (path) => readFileSync(new URL(path, INTERNAL));
export const golden = (path) => JSON.parse(readTestdata(path));

export { fake };
export const USER = 123456789;
export let sqlite;

export function reset() {
  fake.reset();
  sqlite = resetDatabase(schema);
}
beforeEach(reset);

export const rows = (query, ...params) => sqlite.prepare(query).all(...params).map((r) => ({ ...r }));

/** Chiamate API confrontabili: senza parametri vuoti (Go manda reply_markup: {}). */
export function normalizeCalls(calls) {
  return calls.map(({ method, params }) => ({
    method,
    params: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== null && v !== ''
      && !(typeof v === 'object' && !Object.keys(v).length))),
  }));
}

/** Converte i { $float: "1.0" } delle golden in numeri; -0 diventa 0, come in JSON. */
export function denorm(v) {
  if (Array.isArray(v)) return v.map(denorm);
  if (v && typeof v === 'object') {
    if ('$float' in v) return Number(v.$float) + 0;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, denorm(x)]));
  }
  return v;
}

/** true per le date come le scrive il bot: le altre forme ISO accettate da Python non servono. */
export const isIsoDate = (s) => s == null || /^\d{4}-\d\d-\d\d$/.test(s);

const from = { id: USER, is_bot: false, first_name: 'TestUser' };
const chat = { id: USER, type: 'private' };

export function message(text, extra = {}) {
  const cmd = /^\/\S+/.exec(text);
  return {
    message_id: 1, date: 1700000000, chat, from, text,
    ...(cmd && { entities: [{ type: 'bot_command', offset: 0, length: cmd[0].length }] }), ...extra,
  };
}
export const press = (data, msg = {}) => ({
  id: 'cbq-1', from, chat_instance: 'ci', data, message: { message_id: 42, date: 1700000000, chat, text: 'originale', ...msg },
});

/** Dispositivo per gli errori della Bot API: { metodo: [codice, descrizione, parametri] }. */
export const failing = (map, BotApiError) => (method) => map?.[method] && new BotApiError(method, ...map[method]);
