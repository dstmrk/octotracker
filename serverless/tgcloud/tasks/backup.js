// Manda all'admin un file JSON con tutte le tabelle, nel formato di importData.
// Contiene i dati degli utenti: resta nella chat tra il bot e l'admin.
import { api, db, InputFile } from 'sdk';
import { task } from '../lib/alerts.js';
import { getConfig } from '../lib/config.js';
import { romeDate } from '../lib/dates.js';

export default task('backup', async () => {
  const { adminUserId } = await getConfig();
  if (!adminUserId) throw new Error('backup: adminUserId non configurato');
  const data = {};
  for (const table of ['users', 'feedback', 'rate_history']) data[table] = await db.all(`SELECT * FROM ${table}`, {});
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  await api.sendDocument({
    chat_id: adminUserId,
    document: new InputFile(bytes, `backup-octotracker-${romeDate()}.json`, { type: 'application/json' }),
    disable_notification: true,
  });
  return { bytes: bytes.length, ...Object.fromEntries(Object.entries(data).map(([t, rows]) => [t, rows.length])) };
});
