// Confronto delle tariffe e testo delle notifiche (port di internal/checker).
import { MAX_DECIMALS_COST, MAX_DECIMALS_ENERGY, capitalize, formatNumber, typeDisplay, utilityLabel, utilityUnit } from './format.js';
import { PROMPT } from './rate-update.js';

const SERVICES = ['luce', 'gas'];
const EMOJI = { luce: '💡', gas: '🔥' };

/** Tariffa corrente dello stesso tipo e fascia dell'utente. */
export const currentRate = (rates, servizio, { tipo, fascia }) => rates[servizio]?.[tipo]?.[fascia];

/** Commercializzazione della tariffa: lancia se ARERA non la riporta. */
function fee(rate) {
  if (rate.commercializzazione == null) throw new Error('tariffa corrente senza commercializzazione');
  return rate.commercializzazione;
}

const compare = (mine, current) => (current == null || current === mine ? 'same' : current < mine ? 'better' : 'worse');

/** Confronto di una fornitura: energia e comm sono 'better', 'worse' o 'same'. */
export function compareUtility(utility, rate) {
  const energia = rate ? compare(utility.energia, rate.energia) : 'same';
  const comm = rate ? compare(utility.commercializzazione, rate.commercializzazione) : 'same';
  const improved = energia === 'better' || comm === 'better';
  return { energia, comm, improved, mixed: improved && (energia === 'worse' || comm === 'worse') };
}

function annualUsage(servizio, u) {
  if (servizio === 'gas') return u.consumo_annuo ?? null;
  return u.consumo_f1 == null ? null : u.consumo_f1 + (u.consumo_f2 ?? 0) + (u.consumo_f3 ?? 0);
}

/** Risparmio stimato in €/anno, null senza consumi. */
function estimateSavings(servizio, utility, rate) {
  const usage = annualUsage(servizio, utility);
  if (usage === null || !rate) return null;
  return (utility.energia - rate.energia) * usage + (utility.commercializzazione - fee(rate));
}

/**
 * Valuta una fornitura: { show, estimate }. Una tariffa che migliora una
 * componente e peggiora l'altra si mostra solo se con i consumi dell'utente fa
 * risparmiare, o se i consumi non sono noti.
 */
export function evaluateUtility(servizio, utility, rate) {
  const { improved, mixed } = utility ? compareUtility(utility, rate) : {};
  if (!improved) return { show: false, estimate: null };
  const estimate = estimateSavings(servizio, utility, rate);
  return { show: !mixed || estimate === null || estimate > 0, estimate };
}

// ========== Messaggio ==========

const styled = (value, comparison) => ({ better: `<b>${value}</b>`, worse: `<u>${value}</u>` }[comparison] ?? value);

function utilitySection(servizio, utility, rate, estimate) {
  const { energia, comm, improved } = compareUtility(utility, rate);
  if (!improved) return '';
  const unit = utilityUnit(servizio);
  const label = utilityLabel(utility.tipo, servizio);
  const energy = (v) => `${formatNumber(v, MAX_DECIMALS_ENERGY)} ${unit}`;
  const cost = (v) => `${formatNumber(v, MAX_DECIMALS_COST)} €/anno`;
  return `${EMOJI[servizio]} <b>${capitalize(servizio)} (${typeDisplay(utility.tipo, utility.fascia)}):</b>\n`
    + `Tua tariffa: ${label} ${energy(utility.energia)}, Comm. ${cost(utility.commercializzazione)}\n`
    + `Nuova tariffa: ${label} ${styled(energy(rate.energia), energia)}, Comm. ${styled(cost(fee(rate)), comm)}\n`
    + (rate.cod_offerta ? `📋 Codice offerta: <code>${rate.cod_offerta}</code>\n` : '')
    + (estimate === null ? '' : `💰 In base ai tuoi consumi di ${servizio}, stimiamo un risparmio di circa ${cost(Math.abs(estimate))}.\n`)
    + '\n';
}

/** Suggerimento sui consumi per le forniture miste mostrate, date le loro stime. */
function usageHint(estimates) {
  if (!estimates.includes(null)) return '';
  return estimates.some((e) => e !== null)
    ? '📊 Per una stima ancora più precisa, puoi indicare tutti i tuoi consumi con /update.\n\n'
    : '📊 In questi casi la convenienza dipende dai tuoi consumi.\n'
      + 'Se vuoi una stima più precisa, puoi indicare i tuoi consumi usando il comando /update.\n\n';
}

/** Testo della notifica; verdicts = { luce: { show, estimate }, gas: ... }. */
export function notificationMessage(user, rates, verdicts) {
  const isMixed = (s) => !!user[s] && compareUtility(user[s], currentRate(rates, s, user[s])).mixed;
  const shown = SERVICES.filter((s) => verdicts[s].show);
  return (SERVICES.some(isMixed)
    ? '⚖️ <b>Aggiornamento tariffe Octopus Energy</b>\n'
      + 'OctoTracker ha rilevato una variazione nelle tariffe, ma non è detto che sia automaticamente più conveniente: una delle due componenti è migliorata, l\'altra è aumentata.\n\n'
    : '⚡️ <b>Buone notizie!</b>\n'
      + 'OctoTracker ha trovato una tariffa Octopus Energy più conveniente rispetto a quella che hai attiva.\n\n')
    + shown.filter((s) => user[s])
      .map((s) => utilitySection(s, user[s], currentRate(rates, s, user[s]), verdicts[s].estimate)).join('')
    + usageHint(shown.filter(isMixed).map((s) => verdicts[s].estimate))
    + `${PROMPT}\n\n`
    + '🔗 Maggiori info: https://octopusenergy.it/le-nostre-tariffe\n\n'
    + '☕️ Se pensi che questo bot ti sia utile, puoi offrirmi un caffè su ko-fi.com/dstmrk — grazie di cuore! 💙';
}

// ========== Dati salvati con la notifica ==========

const USAGE = ['consumo_f1', 'consumo_f2', 'consumo_f3', 'consumo_annuo'];

/** Tariffe che il pulsante "Aggiorna tariffe" applicherà: nuove solo per le forniture mostrate. */
export function pendingRates(user, rates, verdicts) {
  const pending = {};
  const updated = [];
  for (const s of SERVICES) {
    const u = user[s];
    if (!u) continue;
    const rate = verdicts[s].show ? currentRate(rates, s, u) : undefined;
    pending[s] = {
      tipo: u.tipo,
      fascia: u.fascia,
      energia: rate ? rate.energia : u.energia,
      commercializzazione: rate ? fee(rate) : u.commercializzazione,
      ...Object.fromEntries(USAGE.filter((k) => u[k] != null).map((k) => [k, u[k]])),
    };
    if (rate) updated.push(s);
  }
  return { ...pending, updated_services: updated };
}

/** Tariffe correnti dell'utente, salvate in last_notified_rates. */
export function relevantRates(user, rates) {
  const found = {};
  for (const s of SERVICES) {
    const rate = user[s] && currentRate(rates, s, user[s]);
    if (rate) found[s] = { energia: rate.energia, commercializzazione: fee(rate) };
  }
  return found;
}

/** Confronto per valore, senza badare all'ordine delle chiavi (Go le ordina, Python no). */
function same(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/** Notifica per l'utente, null se non c'è niente di nuovo da dirgli. */
export function prepareNotification(user, rates) {
  const evaluate = (s) => evaluateUtility(s, user[s], user[s] && currentRate(rates, s, user[s]));
  if (!SERVICES.some((s) => user[s] && compareUtility(user[s], currentRate(rates, s, user[s])).improved)) return null;
  const current = relevantRates(user, rates);
  if (same(user.lastNotified, current)) return null;
  const verdicts = { luce: evaluate('luce'), gas: evaluate('gas') };
  if (!verdicts.luce.show && !verdicts.gas.show) return null;
  return {
    text: notificationMessage(user, rates, verdicts),
    current,
    pending: pendingRates(user, rates, verdicts),
  };
}
