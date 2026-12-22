// Messaggio a tutti gli utenti, o solo a quelli in `to`:
//
//   npx tgcloud run tasks/broadcast '{ text: "...", to: [123] }'
//   npx tgcloud run tasks/broadcast '{ text: "...", confirm: true }'
//
// Senza confirm non invia nulla e dice quanti utenti lo riceverebbero.
import { notifyAdmin, task } from '../lib/alerts.js';
import { listSource, runCampaign } from '../lib/campaign.js';
import { countUsers } from '../lib/store.js';

const MAX_TEXT = 4096;

export default task('broadcast', async (input) => {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) throw new TypeError('broadcast: manca text');
  if ([...text].length > MAX_TEXT) throw new TypeError(`broadcast: text supera ${MAX_TEXT} caratteri`);
  if (input.to !== undefined && !(Array.isArray(input.to) && input.to.length)) {
    throw new TypeError('broadcast: to deve essere un elenco di user_id');
  }
  if (input.confirm !== true) {
    return { preview: text, recipients: input.to?.length ?? await countUsers(), note: 'aggiungi confirm: true per inviare' };
  }
  return runCampaign({
    task: 'broadcast',
    input: { ...input, text },
    ...(input.to && { source: listSource(input.to) }),
    prepare: () => ({ text }),
    report: ({ sent, failed, gone }) => notifyAdmin(`📢 Broadcast completato: ${sent} inviati, ${failed + gone} falliti.`),
  });
});
