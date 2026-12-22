import { notifyAdmin, task } from '../lib/alerts.js';
import { romeDate } from '../lib/dates.js';
import { scrape } from '../lib/scraper.js';
import { purgeSessions } from '../lib/store.js';

// A dicembre 2026 il file più grande è di 21 MB e costa 0,35 s di CPU. Avvisa
// prima che la crescita dei file si avvicini ai limiti del runtime.
const LARGE_FILE = 40_000_000;

export default task('scrape', async () => {
  await purgeSessions();
  const result = await scrape(romeDate());
  if (result.maxBytes > LARGE_FILE) {
    await notifyAdmin(`📦 I file ARERA sono arrivati a ${Math.round(result.maxBytes / 1e6)} MB: `
      + 'verifica che lo scraper resti nei limiti del runtime.');
  }
  return result;
});
