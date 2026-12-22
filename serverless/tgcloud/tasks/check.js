import { notifyAdmin, task } from '../lib/alerts.js';
import { runCampaign } from '../lib/campaign.js';
import { prepareNotification } from '../lib/checker.js';
import { daysUntil } from '../lib/dates.js';
import { UPDATE_KEYBOARD } from '../lib/rate-update.js';
import { currentRates, latestRateDate, saveNotified } from '../lib/store.js';

const STALE_AFTER_DAYS = 3;

/** Avvisa se lo scraper non porta tariffe nuove da troppo tempo. */
async function checkFreshness() {
  const latest = await latestRateDate();
  if (latest && -daysUntil(latest) <= STALE_AFTER_DAYS) return;
  await notifyAdmin(latest
    ? `🕰️ Le ultime tariffe ARERA salvate sono del ${latest}: controlla lo scraper.`
    : '🕰️ Non ci sono tariffe salvate: esegui lo scraper.');
}

export default task('check', async (input) => {
  if (!input.progress) await checkFreshness();
  const rates = await currentRates();
  if (!rates) return { done: true, sent: 0 };
  return runCampaign({
    task: 'check',
    input,
    removeGone: true,
    prepare(user) {
      const n = prepareNotification(user, rates);
      return n && {
        text: n.text,
        markup: UPDATE_KEYBOARD,
        onSent: () => saveNotified(user.id, n.current, n.pending),
      };
    },
  });
});
