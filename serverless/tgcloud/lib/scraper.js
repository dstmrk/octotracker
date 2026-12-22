// Download dei file ARERA e salvataggio delle tariffe (port di internal/scraper).
import { fetch } from 'sdk';
import { HEADERS, areraReader, areraUrl, flatten } from './arera.js';
import { XmlError } from './xml.js';
import { daysBefore } from './dates.js';
import { saveRates } from './store.js';

const MAX_DAYS_BACK = 7;

// Le 5 tariffe che Octopus pubblica di norma: senza nemmeno una di queste il
// file non è affidabile e non si salva nulla.
const MAIN_RATES = ['luce/fissa/monoraria', 'luce/variabile/monoraria', 'luce/variabile/trioraria',
  'gas/fissa/monoraria', 'gas/variabile/monoraria'];

export const rateKey = (r) => `${r.servizio}/${r.tipo}/${r.fascia}`;

/**
 * Scarica e legge il file di un giorno (service E o G): { rows, bytes }, null
 * se non è disponibile o il download si interrompe. Un XML malformato vale
 * come file senza offerte; un'offerta Octopus illeggibile lancia.
 */
export async function fetchDay(date, service) {
  const reader = areraReader(service);
  let malformed = null;
  const feed = (text) => {
    if (malformed) return; // si continua a leggere solo per verificare il resto del file
    try { reader.feed(text); } catch (e) {
      if (!(e instanceof XmlError)) throw e;
      malformed = e;
    }
  };
  let bytes = 0;
  try {
    const res = await fetch(areraUrl(date, service), { headers: HEADERS });
    if (!res.ok) {
      console.warn(`${service} ${date}: HTTP ${res.status}`);
      return null;
    }
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for await (const chunk of res.body) {
      bytes += chunk.length;
      feed(decoder.decode(chunk, { stream: true }));
    }
    feed(decoder.decode());
  } catch (e) {
    console.warn(`${service} ${date}: download fallito (${e.message})`);
    return null;
  }
  try {
    if (malformed) throw malformed;
    return { rows: flatten(service, reader.result().rates), bytes };
  } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    console.warn(`${service} ${date}: XML malformato (${e.message})`);
    return { rows: [], bytes };
  }
}

/** File più recente di un servizio, tornando indietro fino a maxDaysBack giorni. */
async function fetchLatest(service, today, maxDaysBack) {
  for (let back = 0; back <= maxDaysBack; back++) {
    const date = daysBefore(today, back);
    const day = await fetchDay(date, service);
    if (day) return { date, ...day };
  }
  return { date: null, rows: [], bytes: 0 };
}

/** Legge le tariffe più recenti e le salva sotto la data del file più recente. */
export async function scrape(today, maxDaysBack = MAX_DAYS_BACK) {
  const luce = await fetchLatest('E', today, maxDaysBack);
  const gas = await fetchLatest('G', today, maxDaysBack);
  const rows = [...luce.rows, ...gas.rows];
  const dataFonte = [luce.date, gas.date].filter(Boolean).sort().at(-1) ?? null;
  const found = new Set(rows.map(rateKey));
  const main = MAIN_RATES.filter((k) => found.has(k)).length;
  return {
    dataFonte,
    main,
    inserted: main ? await saveRates(dataFonte, rows) : 0,
    maxBytes: Math.max(luce.bytes, gas.bytes),
    rows,
  };
}
