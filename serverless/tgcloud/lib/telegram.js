// Helper per la Bot API (port di internal/tg).
import { api, cache, BotApiError } from 'sdk';

export const HTML = 'HTML';

/** Tastiera inline: ogni argomento è una riga di [testo, callback_data]. */
export const keyboard = (...rows) => ({
  inline_keyboard: rows.map((row) => row.map(([text, data]) => ({ text, callback_data: data }))),
});

/** Parametri opzionali di un messaggio: parse_mode e tastiera. */
const extras = (parseMode, markup) => ({
  ...(parseMode && { parse_mode: parseMode }),
  ...(markup && { reply_markup: markup }),
});

/** Invia text nella chat di msg, nello stesso topic, senza citarlo. */
export async function reply(msg, text, parseMode, markup) {
  if (!msg) throw new Error('update senza messaggio');
  await api.sendMessage({
    chat_id: msg.chat.id,
    text,
    ...extras(parseMode, markup),
    ...(msg.is_topic_message && { message_thread_id: msg.message_thread_id }),
    ...(msg.direct_messages_topic && { direct_messages_topic_id: msg.direct_messages_topic.topic_id }),
  });
}

/** Modifica il messaggio del pulsante premuto; senza markup toglie la tastiera. */
export async function editText(query, text, parseMode, markup) {
  const msg = query.message;
  if (!query.inline_message_id && !msg) throw new Error('update senza messaggio');
  await api.editMessageText({
    ...(query.inline_message_id
      ? { inline_message_id: query.inline_message_id }
      : { chat_id: msg.chat.id, message_id: msg.message_id }),
    text,
    ...extras(parseMode, markup),
  });
}

export const answer = (query) => api.answerCallbackQuery({ callback_query_id: query.id });

/** Come answer, ma ignora le callback scadute: l'utente ha premuto comunque. */
export async function safeAnswer(query) {
  try {
    await answer(query);
  } catch (e) {
    if (!(e instanceof BotApiError && e.code === 400 && /too old|query id is invalid/i.test(e.description))) throw e;
  }
}

/** Messaggio che inizia con un comando (prima entità bot_command in testa). */
export function isCommand(msg) {
  const e = msg?.entities?.[0];
  return e?.type === 'bot_command' && e.offset === 0;
}

/** Nome del comando in minuscolo e bot a cui è rivolto (null se non indicato). */
export function parseCommand(msg) {
  if (!isCommand(msg)) return null;
  const m = /^\/([^@]*)(?:@(.*))?$/s.exec(msg.text.slice(0, msg.entities[0].length));
  return m && { name: m[1].toLowerCase(), bot: m[2]?.toLowerCase() ?? null };
}

/** getMe, in cache per un'ora. */
export async function getBot() {
  const cached = await cache.get('bot');
  if (cached) return cached;
  const { id, username } = await api.getMe();
  const bot = { id, username };
  await cache.set('bot', bot, { ttl: 3600 });
  return bot;
}

export const escapeHtml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
