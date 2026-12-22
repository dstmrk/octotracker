// Date delle offerte e ora italiana. Le date sono stringhe ISO YYYY-MM-DD.

export const REMINDER_DAYS_BEFORE = 30;
const FIXED_OFFER_MONTHS = 12;
const MIN_YEAR = 2015;
const DAY_MS = 86400_000;

const pad = (n, len = 2) => String(n).padStart(len, '0');
const iso = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

function daysInMonth(y, m) {
  if (m === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(m) ? 30 : 31;
}

function parts(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate ?? '');
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo) ? [y, mo, d] : null;
}

/** Data italiana di un istante. */
export function romeDate(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(now));
}

/** Ora italiana (0-23) di un istante. */
export function romeHour(now = Date.now()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', hourCycle: 'h23' })
    .format(new Date(now)));
}

/** Data `days` giorni prima di isoDate. */
export function daysBefore(isoDate, days) {
  return new Date(Date.parse(isoDate) - days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Data di attivazione scritta dall'utente (GG/MM/AAAA, anche con - o .), null
 * se non valida, prima del 2015 o oltre l'anno prossimo.
 */
export function parseActivationDate(text, today = romeDate()) {
  const m = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const [d, mo, y] = [m[1], m[3], m[4]].map(Number);
  if (y < MIN_YEAR || y > Number(today.slice(0, 4)) + 1) return null;
  const value = iso(y, mo, d);
  return parts(value) ? value : null;
}

/** Aggiunge mesi; il giorno si ferma all'ultimo del mese (29/02 → 28/02). */
export function addMonths(isoDate, months) {
  const [y, m, d] = parts(isoDate);
  const index = y * 12 + (m - 1) + months;
  const ny = Math.floor(index / 12);
  const nm = (index % 12 + 12) % 12 + 1;
  return iso(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export const expiryDate = (activation) => addMonths(activation, FIXED_OFFER_MONTHS);

/** GG/MM/AAAA, '' se la data non è valida. */
export function displayDate(isoDate) {
  const p = parts(isoDate);
  return p ? `${pad(p[2])}/${pad(p[1])}/${p[0]}` : '';
}

/** Giorni da today a isoDate (negativi se passata), null se non valida. */
export function daysUntil(isoDate, today = romeDate()) {
  return parts(isoDate) ? Math.round((Date.parse(isoDate) - Date.parse(today)) / DAY_MS) : null;
}
