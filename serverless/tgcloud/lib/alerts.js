// Avvisi all'admin: i log dei run in produzione non sono consultabili, quindi
// un errore non segnalato qui passerebbe inosservato.
import { api, BotApiError } from 'sdk';
import { getConfig } from './config.js';
import { HTML, escapeHtml } from './telegram.js';
import { isDue } from './schedule.js';

const MAX_MESSAGE = 200;
const MAX_UPDATE = 2800;

const truncate = (s, n) => [...s].slice(0, n).join('');

export const errorText = (e) => (e instanceof BotApiError && e.description) || e?.message || String(e);
const errorType = (e) => (e instanceof BotApiError ? `TelegramError ${e.code}` : e?.name ?? typeof e);

/** Errori passeggeri della Bot API (rate limit, 400, 5xx): non serve un avviso. */
export function isTransient(e) {
  return e instanceof BotApiError && !e.parameters?.migrate_to_chat_id && ![401, 403, 404, 409].includes(e.code);
}

/** Invia text (HTML) all'admin, se configurato. Non lancia mai. */
export async function notifyAdmin(text) {
  try {
    const { adminUserId } = await getConfig();
    if (!adminUserId) return false;
    await api.sendMessage({ chat_id: adminUserId, text, parse_mode: HTML });
    return true;
  } catch (e) {
    console.error(`Avviso all'admin non inviato: ${errorText(e)}`);
    return false;
  }
}

async function alertError(e, label, context) {
  await notifyAdmin('🚨 <b>Errore Bot OctoTracker</b>\n\n'
    + `<b>Tipo:</b> ${escapeHtml(errorType(e))}\n`
    + `<b>Messaggio:</b> ${escapeHtml(truncate(errorText(e), MAX_MESSAGE))}\n`
    + `<b>${label}:</b> ${context}`);
}

/** Update in JSON con <, > e & come \uXXXX: un taglio non produce HTML non valido. */
function updateText(update) {
  const json = JSON.stringify(update ?? null)
    .replace(/[<>&]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return [...json].length > MAX_UPDATE ? `${truncate(json, MAX_UPDATE)}…` : json;
}

/** Gestisce l'errore di un handler: log e, se non è passeggero, avviso all'admin. */
export async function reportUpdateError(e, update) {
  console.error(`Errore: ${errorText(e)}`);
  if (!isTransient(e)) await alertError(e, 'Update', updateText(update));
}

/**
 * Avvolge un task: salta i run dello schedule fuori dall'ora italiana prevista
 * e avvisa l'admin se il task fallisce.
 */
export const task = (name, fn) => async (input, ctx) => {
  if (!isDue(name, ctx)) return { skipped: true };
  try {
    return await fn(input ?? {}, ctx);
  } catch (e) {
    await alertError(e, 'Task', name);
    throw e;
  }
};
