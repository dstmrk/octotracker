// Invii a molti utenti (checker, promemoria, broadcast).
//
// Un run ha circa 30 secondi e non può aspettare: ogni run invia al massimo
// SENDS_PER_RUN messaggi e poi accoda la continuazione con il punto a cui è
// arrivato. Un task accodato parte al massimo una volta: se la catena si
// interrompe, chi non è stato raggiunto lo sarà al giro del giorno dopo.
import { api, tasks, BotApiError } from 'sdk';
import { HTML } from './telegram.js';
import { errorText, notifyAdmin } from './alerts.js';
import { loadUsersAfter, loadUsersById, removeUsers } from './store.js';

const SENDS_PER_RUN = 20;
const CONCURRENCY = 10;
const PAGE = 100;
const MAX_SCANNED_PER_RUN = 1000;
const MAX_RATE_LIMITED_RUNS = 5;

// Con almeno MIN_GONE_FOR_GUARD utenti irraggiungibili, e più di metà degli
// invii, la causa più probabile è un problema nostro: non si rimuove nessuno.
const MIN_GONE_FOR_GUARD = 10;

const UNREACHABLE = /bot was blocked by the user|user is deactivated|bot was kicked|chat not found/i;

/** Invia un messaggio: { outcome: 'sent' | 'gone' | 'retry' | 'failed', wait }. */
async function send(userId, { text, markup }) {
  try {
    await api.sendMessage({ chat_id: userId, text, parse_mode: HTML, ...(markup && { reply_markup: markup }) });
    return { outcome: 'sent' };
  } catch (e) {
    if (e instanceof BotApiError) {
      if (e.parameters?.retry_after) return { outcome: 'retry', wait: e.parameters.retry_after };
      if (e.code < 429 && UNREACHABLE.test(e.description)) return { outcome: 'gone' };
    }
    console.error(`Invio a ${userId} fallito: ${errorText(e)}`);
    return { outcome: 'failed' };
  }
}

const STORE_SOURCE = { after: loadUsersAfter, byId: loadUsersById };

/** Origine per un elenco esplicito di id. */
export function listSource(ids) {
  const sorted = [...new Set(ids.map(String))].sort();
  return {
    after: async (after, limit) => sorted.filter((id) => id > after).slice(0, limit).map((id) => ({ id })),
    byId: async (wanted) => wanted.map((id) => ({ id })),
  };
}

/**
 * Esegue un pezzo della campagna `task` e, se non è finita, ne accoda il resto.
 *
 * prepare(user) restituisce { text, markup, onSent } o null se l'utente non va
 * contattato. input è l'input del task: i campi della campagna stanno in
 * input.progress, gli altri passano invariati alla continuazione. Alla fine
 * chiama report(stats) e, con removeGone, rimuove gli utenti irraggiungibili.
 */
export async function runCampaign({ task, input, prepare, source = STORE_SOURCE, removeGone = false, report }) {
  const p = {
    after: '', retry: [], rateLimited: 0, scanned: 0, attempted: 0, sent: 0, failed: 0, gone: [], ...input.progress,
  };
  const queue = [];
  const enqueue = async (user) => {
    try {
      const message = await prepare(user);
      if (message) queue.push({ user, message });
    } catch (e) {
      // Un utente con dati non formattabili non ferma gli altri.
      p.failed++;
      console.error(`Preparazione per ${user.id} fallita: ${errorText(e)}`);
    }
  };

  const retrying = p.retry.slice(0, SENDS_PER_RUN);
  p.retry = p.retry.slice(SENDS_PER_RUN);
  for (const user of await source.byId(retrying)) await enqueue(user);

  let done = false;
  for (let scanned = 0; !done && !p.retry.length && queue.length < SENDS_PER_RUN && scanned < MAX_SCANNED_PER_RUN;) {
    const page = await source.after(p.after, PAGE);
    done = page.length < PAGE;
    for (const user of page) {
      if (queue.length >= SENDS_PER_RUN) { done = false; break; }
      p.after = user.id;
      p.scanned++;
      scanned++;
      await enqueue(user);
    }
  }

  let wait = 0;
  for (let i = 0; i < queue.length; i += CONCURRENCY) {
    const batch = queue.slice(i, i + CONCURRENCY);
    if (wait) { // rate limit: il resto va al prossimo run
      p.retry.push(...batch.map((q) => q.user.id));
      continue;
    }
    await Promise.all(batch.map(async ({ user, message }) => {
      const { outcome, wait: seconds } = await send(user.id, message);
      if (outcome === 'retry') {
        wait = Math.max(wait, seconds);
        p.retry.push(user.id);
        return;
      }
      p.attempted++;
      if (outcome === 'gone') p.gone.push(user.id);
      else p[outcome]++;
      if (outcome === 'sent') await message.onSent?.();
    }));
  }

  p.rateLimited = wait ? p.rateLimited + 1 : 0;
  if (p.rateLimited > MAX_RATE_LIMITED_RUNS) {
    p.failed += p.retry.length;
    p.retry = [];
    p.rateLimited = 0;
  }
  if (!done || p.retry.length) {
    await tasks.enqueue(task, { ...input, progress: p }, { delay: Math.max(wait, 1) });
    return { ...p, done: false };
  }

  const suspicious = p.gone.length >= MIN_GONE_FOR_GUARD && p.gone.length * 2 > p.attempted;
  if (removeGone && suspicious) {
    await notifyAdmin(`🛑 <b>${task}</b>: ${p.gone.length} invii su ${p.attempted} falliti perché l'utente risulta `
      + 'irraggiungibile. Non ho rimosso nessuno: controlla il token e la configurazione del bot.');
  }
  const removed = removeGone && !suspicious && p.gone.length ? await removeUsers(p.gone) : 0;
  const stats = { scanned: p.scanned, sent: p.sent, failed: p.failed, gone: p.gone.length, removed };
  console.log(`${task}: ${JSON.stringify(stats)}`);
  await report?.(stats);
  return { ...stats, done: true };
}
