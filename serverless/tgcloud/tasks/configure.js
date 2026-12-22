// Configurazione, tenuta in kv perché il repository è pubblico:
//
//   npx tgcloud run tasks/configure '{ adminUserId: 123, telegramChannel: "@canale" }'
//
// Un campo null viene rimosso; senza argomenti mostra la configurazione. Se
// c'è un admin gli manda un messaggio di prova: il bot può scrivere solo a chi
// lo ha avviato.
import { getConfig, setConfig, webAppUrl } from '../lib/config.js';
import { notifyAdmin } from '../lib/alerts.js';

const FIELDS = ['adminUserId', 'telegramChannel'];

export default async function (input = {}) {
  const unknown = Object.keys(input).filter((k) => !FIELDS.includes(k));
  if (unknown.length) throw new TypeError(`configure: campi sconosciuti: ${unknown.join(', ')}`);
  if (!Object.keys(input).length) return { config: await getConfig(), webApp: await webAppUrl() };
  const changes = { ...input };
  if (typeof changes.telegramChannel === 'string') changes.telegramChannel = changes.telegramChannel.trim();
  const config = await setConfig(changes);
  const adminReachable = config.adminUserId ? await notifyAdmin('✅ Gli avvisi di OctoTracker arriveranno qui.') : false;
  return { config, webApp: await webAppUrl(), adminReachable };
}
