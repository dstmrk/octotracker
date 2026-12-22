import { task } from '../lib/alerts.js';
import { runCampaign } from '../lib/campaign.js';
import { romeDate } from '../lib/dates.js';
import { expiringServices, reminderMessage } from '../lib/reminder.js';
import { currentRates, markReminded } from '../lib/store.js';

export default task('remind', async (input) => {
  const today = romeDate();
  const rates = await currentRates() ?? {};
  return runCampaign({
    task: 'remind',
    input,
    removeGone: true,
    prepare(user) {
      const expiring = expiringServices(user, today);
      return expiring.length ? {
        text: reminderMessage(expiring, user, rates),
        async onSent() {
          for (const e of expiring) await markReminded(user.id, e.servizio, e.scadenza);
        },
      } : null;
    },
  });
});
