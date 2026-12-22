// Conversazione /feedback (port di internal/handlers/feedback): voto da 1 a 5,
// commento facoltativo, al massimo un feedback ogni 24 ore.
import { HTML, editText, keyboard, reply, safeAnswer } from './telegram.js';
import { END, callback, command, text } from './conversation.js';
import { lastFeedbackTime, saveFeedback } from './store.js';

const COOLDOWN_HOURS = 24;
const HOUR_MS = 3600_000;
const MAX_COMMENT = 1000;

const SAVED = '✅ <b>Feedback ricevuto!</b>\n\n'
  + 'Grazie per il tuo contributo. Lo useremo per migliorare OctoTracker!';
const NOT_SAVED = '❌ Si è verificato un errore nel salvataggio del feedback.\nRiprova più tardi.';
const CANCELLED = '❌ Feedback annullato.\n\nPuoi riavviare in qualsiasi momento con /feedback';

const stars = (n) => [`${'⭐'.repeat(n)}`, `rating_${n}`];
const RATINGS = keyboard([stars(1), stars(2), stars(3)], [stars(4), stars(5)]);

/** Ore che mancano al prossimo feedback, null se è già consentito. */
export function cooldownHours(last, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\d ([01]\d|2[0-3]):\d\d:\d\d(\.\d+)?$/.test(last ?? '')) return null;
  const elapsed = now - Date.parse(`${last.replace(' ', 'T')}Z`);
  return elapsed < COOLDOWN_HOURS * HOUR_MS ? Math.trunc(COOLDOWN_HOURS - elapsed / HOUR_MS) : null;
}

async function start(c) {
  const hours = cooldownHours(await lastFeedbackTime(c.userId));
  if (hours !== null) {
    await reply(c.message, '⏰ Hai già inviato un feedback di recente!\n\n'
      + `Per evitare spam, puoi dare feedback una volta ogni ${COOLDOWN_HOURS}h.\nRiprova tra circa ${hours}h.`);
    return END;
  }
  c.clearData();
  await reply(c.message, '💬 <b>Grazie per il tuo feedback!</b>\n\nCome valuteresti OctoTracker?\n'
    + 'Seleziona il numero di stelle:', HTML, RATINGS);
  return 'RATING';
}

async function rate(c) {
  await safeAnswer(c.query);
  const rating = Number(c.query.data.split('_')[1]);
  c.data.rating = rating;
  await editText(c.query, `Grazie! Hai dato ${'⭐'.repeat(rating)}\n\n`
    + 'Vuoi aggiungere un commento per aiutarci a migliorare?\n\n'
    + `💬 <i>Scrivi il tuo messaggio (max ${MAX_COMMENT} caratteri) oppure premi Salta.</i>`,
  HTML, keyboard([['⏭️ Salta', 'skip_comment']]));
  return 'COMMENT';
}

const save = async (c, comment) => (await saveFeedback(c.userId, c.data.rating, comment) ? SAVED : NOT_SAVED);

async function comment(c) {
  const content = c.message.text.trim();
  const { length } = [...content];
  if (length > MAX_COMMENT) {
    await reply(c.message, '❌ <b>Commento troppo lungo!</b>\n\n'
      + `Il tuo messaggio ha ${length} caratteri, ma il limite è ${MAX_COMMENT}.\n\n`
      + '💬 <i>Riprova con un messaggio più breve oppure premi /cancel per annullare.</i>', HTML);
    return 'COMMENT';
  }
  await reply(c.message, await save(c, content), HTML);
  return END;
}

async function skipComment(c) {
  await safeAnswer(c.query);
  await editText(c.query, await save(c, null), HTML);
  return END;
}

async function cancel(c) {
  await reply(c.message, CANCELLED);
  return END;
}

export const feedback = {
  name: 'feedback',
  entry: [[command('feedback'), start]],
  states: {
    RATING: [[callback(/^rating_\d$/), rate]],
    COMMENT: [[text, comment], [callback(/^skip_comment$/), skipComment]],
  },
  fallbacks: [[command('cancel'), cancel]],
};
