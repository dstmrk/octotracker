// Conversazioni a stati (sostituisce i conversation handler di gotgbot).
//
// Una conversazione è { name, entry, states, fallbacks }: ogni elenco contiene
// coppie [filtro, handler] e vince la prima che accetta l'update. Senza stato
// valgono solo gli entry point; con uno stato valgono i suoi handler e poi i
// fallback. L'handler restituisce il nuovo stato o END; se lancia, lo stato
// resta quello di prima.
import { isCommand, parseCommand } from './telegram.js';

export const END = null;

/** Accetta i messaggi con uno dei comandi, rivolti a questo bot. */
export const command = (...names) => async (c) => {
  const cmd = c.message && parseCommand(c.message);
  if (!cmd || !names.includes(cmd.name)) return false;
  return cmd.bot === null || cmd.bot === await c.botUsername();
};

/** Accetta i pulsanti, tutti o solo quelli con callback_data uguale al pattern. */
export const callback = (pattern) => (c) => !!c.query && (!pattern || pattern.test(c.query.data ?? ''));

/** Accetta i messaggi di testo che non sono comandi. */
export const text = (c) => !!c.message?.text && !isCommand(c.message);

/** Primo handler di list che accetta l'update, null se nessuno. */
export async function match(list, c) {
  for (const [accepts, handler] of list) if (await accepts(c)) return handler;
  return null;
}

/** Fa avanzare la conversazione; false se l'update non la riguarda. */
export async function advance(conv, c, chats) {
  if (c.chatId == null) return false;
  const state = chats[c.chatId]?.[conv.name];
  const handler = await match(state ? [...(conv.states[state] ?? []), ...conv.fallbacks] : conv.entry, c);
  if (!handler) return false;
  c.state = state ?? END;
  const next = await handler(c);
  const chat = { ...chats[c.chatId] };
  if (next === END) delete chat[conv.name];
  else chat[conv.name] = next;
  if (Object.keys(chat).length) chats[c.chatId] = chat;
  else delete chats[c.chatId];
  return true;
}
