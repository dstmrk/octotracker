// Smista gli update tra conversazioni e comandi (port di internal/app/dispatcher.go).
import { advance, callback, command, match } from './conversation.js';
import { getBot, isCommand } from './telegram.js';
import { loadSession, saveSession } from './store.js';
import { reportUpdateError } from './alerts.js';
import { registration } from './registration.js';
import { feedback } from './feedback.js';
import { rateUpdate, decline } from './rate-update.js';
import * as commands from './commands.js';

const cancel = [command('cancel'), commands.cancel];

// Le conversazioni vengono prima dei comandi, nell'ordine: vince la prima che
// accetta l'update.
const CONVERSATIONS = [
  { ...registration, fallbacks: [cancel, [command('help'), commands.help]] },
  feedback,
  { ...rateUpdate, fallbacks: [cancel] },
];

const HANDLERS = [
  [callback(/^rate_update_no$/), decline],
  cancel,
  [command('status'), commands.status],
  [command('history'), commands.history],
  [command('remove'), commands.remove],
  [command('help'), commands.help],
  [(c) => isCommand(c.message), commands.unknown],
];

/**
 * Contesto passato agli handler: { message | query, userId, chatId, data,
 * state }. data sono le risposte in corso dell'utente, condivise tra le
 * conversazioni e salvate a fine update.
 */
function createContext({ message, query }, session) {
  return {
    message,
    query,
    userId: String((message ?? query).from.id),
    chatId: (message ?? query.message)?.chat.id,
    data: session.data,
    clearData() { for (const k of Object.keys(this.data)) delete this.data[k]; },
    botUsername: async () => (await getBot()).username.toLowerCase(),
  };
}

/** Gestisce { message } o { query }; restituisce true se un handler ha accettato l'update. */
export async function dispatch(payload) {
  const from = (payload.message ?? payload.query).from;
  if (!from) return false; // post di canale e simili
  const userId = String(from.id);
  const session = await loadSession(userId);
  const before = JSON.stringify(session);
  const c = createContext(payload, session);
  try {
    for (const conv of CONVERSATIONS) if (await advance(conv, c, session.chats)) return true;
    const handler = await match(HANDLERS, c);
    if (handler) await handler(c);
    return handler !== null;
  } finally {
    // Anche se l'handler lancia: le risposte già date restano valide.
    if (JSON.stringify(session) !== before) await saveSession(userId, session);
  }
}

/** Come dispatch, ma un errore viene segnalato all'admin invece di propagarsi. */
export async function handleUpdate(payload, update) {
  try {
    await dispatch(payload);
  } catch (e) {
    await reportUpdateError(e, update);
  }
}
