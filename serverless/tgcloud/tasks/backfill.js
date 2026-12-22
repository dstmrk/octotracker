// Recupera lo storico delle tariffe, un giorno per run, dal più vecchio a oggi:
//
//   npx tgcloud run tasks/backfill '{ days: 30, dryRun: true }'
import { tasks } from 'sdk';
import { notifyAdmin, task } from '../lib/alerts.js';
import { daysBefore, romeDate } from '../lib/dates.js';
import { fetchDay, rateKey } from '../lib/scraper.js';
import { saveRates, savedRateKeys } from '../lib/store.js';

const MAX_DAYS = 3650;

export default task('backfill', async ({ days = 365, dryRun = false, progress }) => {
  if (!Number.isInteger(days) || days < 0 || days > MAX_DAYS) throw new TypeError(`backfill: days fuori da 0-${MAX_DAYS}`);
  const p = progress ?? { date: daysBefore(romeDate(), days), until: romeDate(), inserted: 0, present: 0, empty: 0 };

  const files = [await fetchDay(p.date, 'E'), await fetchDay(p.date, 'G')];
  const rows = files.flatMap((f) => f?.rows ?? []);
  const known = await savedRateKeys(p.date);
  const missing = rows.filter((r) => !known.has(rateKey(r)));
  if (!rows.length) p.empty++;
  else if (!missing.length) p.present++;
  else p.inserted += dryRun ? missing.length : await saveRates(p.date, missing);

  if (p.date < p.until) {
    const next = { ...p, date: daysBefore(p.date, -1) };
    await tasks.enqueue('backfill', { days, dryRun, progress: next }, { delay: 1 });
    return { ...next, done: false };
  }
  await notifyAdmin(`📊 Backfill completato${dryRun ? ' (prova, nulla è stato salvato)' : ''}: ${p.inserted} tariffe, `
    + `${p.present} giorni già presenti, ${p.empty} senza dati.`);
  return { ...p, done: true };
});
