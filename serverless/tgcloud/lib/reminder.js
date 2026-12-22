// Promemoria per le offerte fisse in scadenza (port di internal/reminder).
import { MAX_DECIMALS_COST, MAX_DECIMALS_ENERGY, capitalize, formatNumber, utilityLabel, utilityUnit } from './format.js';
import { REMINDER_DAYS_BEFORE, daysUntil, displayDate } from './dates.js';
import { currentRate } from './checker.js';

const EMOJI = { luce: '💡', gas: '🔥' };

/** Offerte fisse che scadono entro 30 giorni e non ancora segnalate. */
export function expiringServices(user, today) {
  return ['luce', 'gas'].flatMap((servizio) => {
    const u = user[servizio];
    if (u?.tipo !== 'fissa' || !u.scadenza || user.reminded[servizio] === u.scadenza) return [];
    const daysLeft = daysUntil(u.scadenza, today);
    return daysLeft !== null && daysLeft >= 0 && daysLeft <= REMINDER_DAYS_BEFORE
      ? [{ servizio, scadenza: u.scadenza, daysLeft }] : [];
  });
}

export const daysLeftText = (n) => (n === 0 ? 'oggi' : n === 1 ? 'tra 1 giorno' : `tra ${n} giorni`);

function section({ servizio, scadenza, daysLeft }, user, rates) {
  const u = user[servizio];
  const price = (v) => `${utilityLabel('fissa', servizio)} ${formatNumber(v, MAX_DECIMALS_ENERGY)} ${utilityUnit(servizio)}`;
  const cost = (v) => `Comm. ${formatNumber(v, MAX_DECIMALS_COST)} €/anno`;
  const offer = currentRate(rates, servizio, { tipo: 'fissa', fascia: u.fascia });
  return `${EMOJI[servizio]} <b>${capitalize(servizio)}</b>\n`
    + `La tua offerta a prezzo fisso scade il <b>${displayDate(scadenza)}</b> (${daysLeftText(daysLeft)}).\n`
    + `La tua tariffa: ${price(u.energia)}, ${cost(u.commercializzazione)}\n`
    + (offer
      ? `Offerta fissa Octopus oggi: ${price(offer.energia)}${offer.commercializzazione == null ? '' : `, ${cost(offer.commercializzazione)}`}\n`
        + (offer.cod_offerta ? `📋 Codice offerta: <code>${offer.cod_offerta}</code>\n` : '')
      : '')
    + '\n';
}

export function reminderMessage(expiring, user, rates) {
  return `⏰ <b>La tua offerta a prezzo fisso sta per scadere</b>\n\n${expiring.map((e) => section(e, user, rates)).join('')}`
    + 'ℹ️ Alla scadenza Octopus Energy applica in automatico la tariffa variabile del '
    + "momento. Se preferisci un'altra offerta, valuta le opzioni per tempo.\n\n"
    + '🔎 Con /history vedi lo storico delle tariffe, con /update aggiorni i tuoi dati.\n\n'
    + '🔗 Maggiori info: https://octopusenergy.it/le-nostre-tariffe\n\n'
    + '⚠️ OctoTracker non è affiliato né collegato in alcun modo a Octopus Energy.';
}
