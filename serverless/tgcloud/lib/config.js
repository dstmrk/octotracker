// Configurazione in kv: il runtime non ha variabili d'ambiente e il repository
// è pubblico. Si imposta con `tgcloud run tasks/configure`.
import { kv } from 'sdk';
import { getBot } from './telegram.js';

const KEY = 'config';

export const getConfig = async () => (await kv.get(KEY)) ?? {};

export async function setConfig(changes) {
  const config = { ...(await kv.get(KEY, { consistent: true })), ...changes };
  for (const [k, v] of Object.entries(config)) if (v == null || v === '') delete config[k];
  await kv.set(KEY, config);
  return config;
}

/** URL della Mini App: i file statici del progetto, serviti dalla piattaforma. */
export async function webAppUrl() {
  return `https://app${(await getBot()).id}.tgcloud.ai/`;
}
