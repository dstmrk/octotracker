// Pulsanti "Aggiorna tariffe" e "No grazie" delle notifiche e domanda sulla
// nuova scadenza (port di internal/handlers/rateupdate).
import { HTML, answer, editText, keyboard, reply, safeAnswer } from './telegram.js';
import { END, callback, text } from './conversation.js';
import { DATE_INVALID } from './registration.js';
import { displayDate, expiryDate, parseActivationDate } from './dates.js';
import { applyPendingRates, clearPendingRates, updateScadenza } from './store.js';
import { textHtml } from './text-html.js';

export const PROMPT = '👇 Vuoi aggiornare le tariffe memorizzate su OctoTracker con quelle nuove?';
export const UPDATE_KEYBOARD = keyboard([['✅ Aggiorna tariffe', 'rate_update_yes'], ['❌ No grazie', 'rate_update_no']]);

const DECLINED = '🔧 Puoi sempre aggiornare le tariffe con /update.';
const RESULT_TEXT = {
  ok: '✅ Tariffe aggiornate!',
  no_pending: DECLINED,
  validation_error: "❌ Errore nell'aggiornamento. Riprova con /update.",
};
const EXPIRY_DECLINED = '👍 Ok! Se cambi idea puoi impostare la scadenza in qualsiasi momento con /update.';

// Servizi per cui chiedere ancora la data di attivazione.
const QUEUE = 'scadenza_update_services';

const askDate = (servizio) => [
  `📅 Inserisci la <b>data di attivazione</b> della tua nuova offerta ${servizio}.\n\n`
    + 'Calcolerò la scadenza a 12 mesi e ti avviserò un mese prima.\n\n'
    + '💬 Formato GG/MM/AAAA (es. 15/03/2025), oppure premi «Salta».',
  HTML,
  keyboard([['⏭️ Salta', 'skip_scadenza_update']]),
];

/** Sostituisce la domanda in fondo alla notifica e toglie i pulsanti. */
const replacePrompt = (query, replacement) => editText(query, textHtml(query.message).replaceAll(PROMPT, replacement), HTML);

async function accept(c) {
  await answer(c.query);
  const { esito, fisse } = await applyPendingRates(c.userId);
  if (esito !== 'ok') console.warn(`Utente ${c.userId}: tariffe non aggiornate (${esito})`);
  await replacePrompt(c.query, RESULT_TEXT[esito]);
  if (!fisse.length) return END;
  c.data[QUEUE] = fisse;
  await reply(c.query.message, '📅 Hai adottato una nuova offerta a <b>prezzo fisso</b>: la scadenza precedente '
    + 'non è più valida.\n\nVuoi registrare la nuova data di scadenza per ricevere il '
    + 'promemoria un mese prima?', HTML,
  keyboard([['✅ Sì', 'scadenza_update_yes'], ['❌ No', 'scadenza_update_no']]));
  return 'ASK_SCADENZA';
}

/** "No grazie": fuori dalla conversazione. */
export async function decline(c) {
  await answer(c.query);
  await clearPendingRates(c.userId);
  await replacePrompt(c.query, DECLINED);
}

async function chooseExpiry(c) {
  await safeAnswer(c.query);
  if (c.query.data === 'scadenza_update_no') {
    delete c.data[QUEUE];
    await editText(c.query, EXPIRY_DECLINED, HTML);
    return END;
  }
  const [servizio] = c.data[QUEUE] ?? [];
  if (!servizio) return END;
  await editText(c.query, ...askDate(servizio));
  return 'UPDATE_DATE';
}

async function saveDate(c) {
  const [servizio, ...rest] = c.data[QUEUE] ?? [];
  if (!servizio) return END;
  const date = parseActivationDate(c.message.text);
  if (!date) {
    await reply(c.message, DATE_INVALID);
    return 'UPDATE_DATE';
  }
  const scadenza = expiryDate(date);
  await updateScadenza(c.userId, servizio, scadenza);
  await reply(c.message, `✅ Offerta ${servizio}: scadenza impostata al <b>${displayDate(scadenza)}</b>.`, HTML);
  c.data[QUEUE] = rest;
  if (rest.length) {
    await reply(c.message, ...askDate(rest[0]));
    return 'UPDATE_DATE';
  }
  delete c.data[QUEUE];
  await reply(c.message, '🔔 Perfetto, ti avviserò un mese prima della scadenza!', HTML);
  return END;
}

async function skipDate(c) {
  await safeAnswer(c.query);
  const rest = (c.data[QUEUE] ?? []).slice(1);
  if (rest.length) {
    c.data[QUEUE] = rest;
    await reply(c.query.message, ...askDate(rest[0]));
    return 'UPDATE_DATE';
  }
  delete c.data[QUEUE];
  await editText(c.query, EXPIRY_DECLINED, HTML);
  return END;
}

export const rateUpdate = {
  name: 'rate_update',
  entry: [[callback(/^rate_update_yes$/), accept]],
  states: {
    ASK_SCADENZA: [[callback(/^scadenza_update_(yes|no)$/), chooseExpiry]],
    UPDATE_DATE: [[callback(/^skip_scadenza_update$/), skipDate], [text, saveDate]],
  },
};
