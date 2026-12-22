// Sostituto del modulo `sdk` del runtime Telegram per i test.
export { db } from './db.js';

export class BotApiError extends Error {
  constructor(method, code, description, parameters = {}) {
    super(`api.${method} failed [${code}]: ${description}`);
    Object.assign(this, { name: 'BotApiError', method, code, description, parameters });
  }
}
export class EndpointError extends Error {
  constructor(description, parameters = {}) {
    super(description);
    Object.assign(this, { name: 'EndpointError', description, parameters });
  }
}
export class InputFile {
  constructor(bytes, name, options) { Object.assign(this, { bytes, name, options }); }
}

/** Stato osservabile dai test; reset() lo azzera. */
export const fake = {
  calls: [], // { method, params }
  queued: [], // { name, input, options }
  onCall: null, // (method, params) => BotApiError | undefined
  fetch: null, // (url, options) => risposta
  bot: { id: 123456, username: 'octotracker_test_bot' },
  reset() {
    Object.assign(this, { calls: [], queued: [], onCall: null, fetch: null });
    stores.forEach((s) => s.clear());
  },
};

export const api = new Proxy({}, {
  get: (_, method) => async (params = {}) => {
    if (method === 'getMe') return fake.bot;
    fake.calls.push({ method, params: structuredClone(params) });
    const error = fake.onCall?.(method, params);
    if (error) throw error;
    return true;
  },
});

export const fetch = (url, options) => fake.fetch(url, options);

export const tasks = {
  async enqueue(name, input = {}, options = {}) {
    if (options.delay !== undefined && !(Number.isInteger(options.delay) && options.delay >= 0)) throw new TypeError('delay');
    fake.queued.push({ name, input: JSON.parse(JSON.stringify(input)), options });
  },
};

const stores = [];
function store() {
  const map = new Map();
  stores.push(map);
  return {
    get: async (k) => (map.has(k) ? JSON.parse(map.get(k)) : null),
    set: async (k, v) => { map.set(k, JSON.stringify(v)); return true; },
    delete: async (k) => map.delete(k),
  };
}
export const kv = store();
export const cache = store();
