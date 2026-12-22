// Accesso al database (port di internal/database). Gli errori SQL vengono
// lanciati: li gestisce chi ha avviato il run (lib/alerts.js).
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { roundEven } from './format.js';

const TIPI = ['fissa', 'variabile'];
const FASCE = { luce: ['monoraria', 'bioraria', 'trioraria'], gas: ['monoraria'] };

const validUtility = (servizio, u) => TIPI.includes(u.tipo) && FASCE[servizio].includes(u.fascia);

/** Copia obj senza le chiavi null o vuote. */
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v != null && v !== ''));

const changed = (result) => result.rowsAffected > 0;

// ========== Utenti ==========

function rowToUser(r) {
  const user = {
    id: r.user_id,
    luce: compact({
      tipo: r.luce_tipo, fascia: r.luce_fascia, energia: r.luce_energia,
      commercializzazione: r.luce_commercializzazione,
      consumo_f1: r.luce_consumo_f1, consumo_f2: r.luce_consumo_f2, consumo_f3: r.luce_consumo_f3,
      scadenza: r.luce_scadenza,
    }),
    gas: r.gas_tipo ? compact({
      tipo: r.gas_tipo, fascia: r.gas_fascia, energia: r.gas_energia,
      commercializzazione: r.gas_commercializzazione,
      consumo_annuo: r.gas_consumo_annuo, scadenza: r.gas_scadenza,
    }) : null,
    lastNotified: {},
    reminded: { luce: r.luce_scadenza_reminded, gas: r.gas_scadenza_reminded },
  };
  // Un JSON illeggibile vale come "mai notificato": al peggio una notifica in più.
  try { user.lastNotified = JSON.parse(r.last_notified_rates || '{}') ?? {}; } catch { /* come sopra */ }
  return user;
}

export async function loadUser(userId) {
  const row = await db.get(sql`SELECT * FROM users WHERE user_id = ${userId}`);
  return row ? rowToUser(row) : null;
}

/** Pagina di utenti con user_id > after, in ordine di user_id. */
export async function loadUsersAfter(after, limit) {
  const rows = await db.all(sql`SELECT * FROM users WHERE user_id > ${after} ORDER BY user_id LIMIT ${limit}`);
  return rows.map(rowToUser);
}

export async function loadUsersById(ids) {
  if (!ids.length) return [];
  const rows = await db.all(sql`SELECT * FROM users
    WHERE user_id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) ORDER BY user_id`);
  return rows.map(rowToUser);
}

export async function countUsers() {
  return (await db.get(sql`SELECT COUNT(*) AS n FROM users`)).n;
}

export async function userExists(userId) {
  return (await db.get(sql`SELECT 1 AS x FROM users WHERE user_id = ${userId}`)) != null;
}

/** Crea o aggiorna le tariffe dell'utente; azzera last_notified_rates. */
export async function saveUser(userId, { luce, gas }) {
  if (!validUtility('luce', luce) || (gas && !validUtility('gas', gas))) {
    throw new TypeError(`tipo o fascia non validi per l'utente ${userId}`);
  }
  const g = gas ?? {};
  await db.run(sql`INSERT INTO users (
      user_id, luce_tipo, luce_fascia, luce_energia, luce_commercializzazione,
      gas_tipo, gas_fascia, gas_energia, gas_commercializzazione,
      luce_consumo_f1, luce_consumo_f2, luce_consumo_f3, gas_consumo_annuo,
      luce_scadenza, gas_scadenza, updated_at
    ) VALUES (
      ${userId}, ${luce.tipo}, ${luce.fascia}, ${luce.energia}, ${luce.commercializzazione},
      ${g.tipo ?? null}, ${g.fascia ?? null}, ${g.energia ?? null}, ${g.commercializzazione ?? null},
      ${luce.consumo_f1 ?? null}, ${luce.consumo_f2 ?? null}, ${luce.consumo_f3 ?? null}, ${g.consumo_annuo ?? null},
      ${luce.scadenza ?? null}, ${g.scadenza ?? null}, CURRENT_TIMESTAMP
    ) ON CONFLICT(user_id) DO UPDATE SET
      luce_tipo = excluded.luce_tipo, luce_fascia = excluded.luce_fascia,
      luce_energia = excluded.luce_energia, luce_commercializzazione = excluded.luce_commercializzazione,
      gas_tipo = excluded.gas_tipo, gas_fascia = excluded.gas_fascia,
      gas_energia = excluded.gas_energia, gas_commercializzazione = excluded.gas_commercializzazione,
      luce_consumo_f1 = excluded.luce_consumo_f1, luce_consumo_f2 = excluded.luce_consumo_f2,
      luce_consumo_f3 = excluded.luce_consumo_f3, gas_consumo_annuo = excluded.gas_consumo_annuo,
      luce_scadenza = excluded.luce_scadenza, gas_scadenza = excluded.gas_scadenza,
      last_notified_rates = NULL, updated_at = CURRENT_TIMESTAMP`);
}

/** Rimuove l'utente e i suoi feedback (nel runtime non c'è ON DELETE CASCADE). */
export async function removeUser(userId) {
  await db.run(sql`DELETE FROM feedback WHERE user_id = ${userId}`);
  return changed(await db.run(sql`DELETE FROM users WHERE user_id = ${userId}`));
}

export async function removeUsers(ids) {
  const list = JSON.stringify(ids);
  await db.run(sql`DELETE FROM feedback WHERE user_id IN (SELECT value FROM json_each(${list}))`);
  await db.run(sql`DELETE FROM sessions WHERE user_id IN (SELECT value FROM json_each(${list}))`);
  return (await db.run(sql`DELETE FROM users WHERE user_id IN (SELECT value FROM json_each(${list}))`)).rowsAffected;
}

// ========== Notifiche e tariffe pendenti ==========

/** Registra una notifica inviata: tariffe viste e tariffe adottabili col pulsante. */
export async function saveNotified(userId, lastNotified, pending) {
  await db.run(sql`UPDATE users SET last_notified_rates = ${JSON.stringify(lastNotified)},
    pending_rates = ${JSON.stringify(pending)}, updated_at = CURRENT_TIMESTAMP WHERE user_id = ${userId}`);
}

export async function clearPendingRates(userId) {
  await db.run(sql`UPDATE users SET pending_rates = NULL, updated_at = CURRENT_TIMESTAMP WHERE user_id = ${userId}`);
}

const num = (v) => typeof v === 'number';
const optionalNumber = (v) => v == null || num(v);

/** pending_rates decodificato e validato, null se non è utilizzabile. */
function parsePending(raw) {
  let p;
  try { p = JSON.parse(raw); } catch { return null; }
  const ok = (servizio, u, consumi) => u && typeof u === 'object' && validUtility(servizio, u)
    && num(u.energia) && num(u.commercializzazione) && consumi.every((k) => optionalNumber(u[k]));
  if (!ok('luce', p?.luce, ['consumo_f1', 'consumo_f2', 'consumo_f3'])) return null;
  if (p.gas != null && !ok('gas', p.gas, ['consumo_annuo'])) return null;
  if (p.updated_services != null && !Array.isArray(p.updated_services)) return null;
  return { luce: p.luce, gas: p.gas ?? {}, updated: p.updated_services ?? [] };
}

/**
 * Adotta le tariffe pendenti e azzera scadenza e promemoria dei soli servizi
 * aggiornati. L'UPDATE vale solo se pending_rates è ancora quello letto: due
 * tocchi ravvicinati sul pulsante lo applicano una volta sola.
 *
 * Restituisce { esito: 'ok' | 'no_pending' | 'validation_error', fisse }, con
 * i servizi aggiornati a prezzo fisso.
 */
export async function applyPendingRates(userId) {
  const row = await db.get(sql`SELECT pending_rates FROM users WHERE user_id = ${userId}`);
  const raw = row?.pending_rates;
  if (!raw) return { esito: 'no_pending', fisse: [] };
  const p = parsePending(raw);
  if (!p) return { esito: 'validation_error', fisse: [] };
  const { luce, gas, updated } = p;
  const luceNew = updated.includes('luce') ? 1 : 0;
  const gasNew = updated.includes('gas') ? 1 : 0;
  const done = changed(await db.run(sql`UPDATE users SET
      luce_tipo = ${luce.tipo}, luce_fascia = ${luce.fascia},
      luce_energia = ${luce.energia}, luce_commercializzazione = ${luce.commercializzazione},
      gas_tipo = ${gas.tipo ?? null}, gas_fascia = ${gas.fascia ?? null},
      gas_energia = ${gas.energia ?? null}, gas_commercializzazione = ${gas.commercializzazione ?? null},
      luce_consumo_f1 = ${luce.consumo_f1 ?? null}, luce_consumo_f2 = ${luce.consumo_f2 ?? null},
      luce_consumo_f3 = ${luce.consumo_f3 ?? null}, gas_consumo_annuo = ${gas.consumo_annuo ?? null},
      luce_scadenza = CASE WHEN ${luceNew} THEN NULL ELSE luce_scadenza END,
      gas_scadenza = CASE WHEN ${gasNew} THEN NULL ELSE gas_scadenza END,
      luce_scadenza_reminded = CASE WHEN ${luceNew} THEN NULL ELSE luce_scadenza_reminded END,
      gas_scadenza_reminded = CASE WHEN ${gasNew} THEN NULL ELSE gas_scadenza_reminded END,
      last_notified_rates = NULL, pending_rates = NULL, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ${userId} AND pending_rates = ${raw}`));
  if (!done) return { esito: 'no_pending', fisse: [] };
  return { esito: 'ok', fisse: ['luce', 'gas'].filter((s) => updated.includes(s) && p[s].tipo === 'fissa') };
}

// ========== Scadenze ==========

export async function markReminded(userId, servizio, scadenza) {
  await db.run(servizio === 'luce'
    ? sql`UPDATE users SET luce_scadenza_reminded = ${scadenza} WHERE user_id = ${userId}`
    : sql`UPDATE users SET gas_scadenza_reminded = ${scadenza} WHERE user_id = ${userId}`);
}

export async function updateScadenza(userId, servizio, scadenza) {
  await db.run(servizio === 'luce'
    ? sql`UPDATE users SET luce_scadenza = ${scadenza}, luce_scadenza_reminded = NULL,
        updated_at = CURRENT_TIMESTAMP WHERE user_id = ${userId}`
    : sql`UPDATE users SET gas_scadenza = ${scadenza}, gas_scadenza_reminded = NULL,
        updated_at = CURRENT_TIMESTAMP WHERE user_id = ${userId}`);
}

// ========== Feedback ==========

/** Salva il feedback; false se l'utente non è registrato. */
export async function saveFeedback(userId, rating, comment) {
  const saved = changed(await db.run(sql`INSERT INTO feedback (user_id, feedback_type, rating, comment)
    SELECT user_id, 'command', ${rating ?? null}, ${comment ?? null} FROM users WHERE user_id = ${userId}`));
  if (saved) await db.run(sql`UPDATE users SET last_feedback_at = CURRENT_TIMESTAMP WHERE user_id = ${userId}`);
  return saved;
}

/** Istante UTC dell'ultimo feedback ("YYYY-MM-DD HH:MM:SS") o null. */
export async function lastFeedbackTime(userId) {
  return (await db.get(sql`SELECT last_feedback_at FROM users WHERE user_id = ${userId}`))?.last_feedback_at ?? null;
}

// ========== Tariffe ==========

/** Inserisce le tariffe di una data ignorando quelle già presenti; ritorna quante sono nuove. */
export async function saveRates(dataFonte, rates) {
  if (!rates.length) return 0;
  // Un solo statement: o entrano tutte o nessuna.
  const result = await db.run(sql`INSERT OR IGNORE INTO rate_history
      (data_fonte, servizio, tipo, fascia, energia, commercializzazione, cod_offerta)
    SELECT ${dataFonte}, value ->> 'servizio', value ->> 'tipo', value ->> 'fascia',
      value ->> 'energia', value ->> 'commercializzazione', value ->> 'codOfferta'
    FROM json_each(${JSON.stringify(rates)})`);
  return result.rowsAffected;
}

/** Chiavi "servizio/tipo/fascia" già salvate per una data. */
export async function savedRateKeys(dataFonte) {
  const rows = await db.all(sql`SELECT servizio, tipo, fascia FROM rate_history WHERE data_fonte = ${dataFonte}`);
  return new Set(rows.map((r) => `${r.servizio}/${r.tipo}/${r.fascia}`));
}

/** Tariffe della data più recente: { luce: { fissa: { monoraria: {...} } }, ... }, null se non ce ne sono. */
export async function currentRates() {
  const rows = await db.all(sql`SELECT servizio, tipo, fascia, energia, commercializzazione, cod_offerta
    FROM rate_history WHERE data_fonte = (SELECT MAX(data_fonte) FROM rate_history)`);
  if (!rows.length) return null;
  const rates = { luce: { fissa: {}, variabile: {} }, gas: { fissa: {}, variabile: {} } };
  for (const { servizio, tipo, fascia, ...rate } of rows) {
    const byTipo = rates[servizio]?.[tipo];
    if (byTipo) byTipo[fascia] = compact(rate);
  }
  return rates;
}

export async function latestRateDate() {
  return (await db.get(sql`SELECT MAX(data_fonte) AS d FROM rate_history`))?.d ?? null;
}

/** Media con somma compensata (Neumaier), come sum() di Python. */
function mean(xs) {
  let sum = 0;
  let c = 0;
  for (const x of xs) {
    const t = sum + x;
    c += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
    sum = t;
  }
  return (sum + c) / xs.length;
}

/** Serie storica per il grafico della Mini App. */
export async function rateHistory(servizio, tipo, fascia, days) {
  const rows = await db.all(sql`SELECT data_fonte, energia, commercializzazione FROM rate_history
    WHERE servizio = ${servizio} AND tipo = ${tipo} AND fascia = ${fascia}
      AND data_fonte >= date('now', '-' || ${days} || ' days')
    ORDER BY data_fonte`);
  const labels = rows.map((r) => r.data_fonte);
  const data = rows.map((r) => r.energia);
  const empty = !rows.length;
  return {
    labels,
    data,
    period: { from: labels[0] ?? null, to: labels.at(-1) ?? null },
    commercializzazione: rows.map((r) => r.commercializzazione),
    stats: {
      min: empty ? null : roundEven(Math.min(...data), 6),
      max: empty ? null : roundEven(Math.max(...data), 6),
      avg: empty ? null : roundEven(mean(data), 6),
    },
  };
}

// ========== Sessioni ==========

const SESSION_DAYS = 7;

/** Conversazioni in corso dell'utente: { data, chats }. */
export async function loadSession(userId) {
  const row = await db.get(sql`SELECT data FROM sessions WHERE user_id = ${userId}`);
  return row ? JSON.parse(row.data) : { data: {}, chats: {} };
}

export async function saveSession(userId, session) {
  if (!Object.keys(session.data).length && !Object.keys(session.chats).length) {
    await db.run(sql`DELETE FROM sessions WHERE user_id = ${userId}`);
    return;
  }
  await db.run(sql`INSERT INTO sessions (user_id, data, updated_at)
    VALUES (${userId}, ${JSON.stringify(session)}, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`);
}

/** Elimina le conversazioni ferme da più di una settimana. */
export async function purgeSessions() {
  await db.run(sql`DELETE FROM sessions WHERE updated_at < datetime('now', ${`-${SESSION_DAYS} days`})`);
}
