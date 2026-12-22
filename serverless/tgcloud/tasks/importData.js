// Importa righe dal database della versione Go (vedi scripts/import-db.mjs).
// Non sovrascrive mai righe già presenti: si può ripetere senza danni. Gli id
// numerici non si importano: potrebbero essere già di altre righe, che
// farebbero scartare quelle nuove.
import { db } from 'sdk';

const COLUMNS = {
  users: ['user_id', 'luce_tipo', 'luce_fascia', 'luce_energia', 'luce_commercializzazione', 'gas_tipo', 'gas_fascia',
    'gas_energia', 'gas_commercializzazione', 'luce_consumo_f1', 'luce_consumo_f2', 'luce_consumo_f3',
    'gas_consumo_annuo', 'luce_scadenza', 'gas_scadenza', 'luce_scadenza_reminded', 'gas_scadenza_reminded',
    'last_notified_rates', 'pending_rates', 'last_feedback_at', 'created_at', 'updated_at'],
  feedback: ['user_id', 'feedback_type', 'rating', 'comment', 'created_at'],
  rate_history: ['data_fonte', 'servizio', 'tipo', 'fascia', 'energia', 'commercializzazione', 'cod_offerta', 'created_at'],
};

/** `users` e `rate_history` hanno una chiave univoca, `feedback` no. */
const NEW_ROWS = {
  feedback: `WHERE NOT EXISTS (SELECT 1 FROM feedback AS f
    WHERE f.user_id = value ->> 'user_id' AND f.created_at = value ->> 'created_at')`,
};

const count = async (table) => (await db.get(`SELECT COUNT(*) AS n FROM ${table}`, {})).n;

export default async function ({ table, rows } = {}) {
  let inserted = 0;
  if (table !== undefined) {
    if (!Object.hasOwn(COLUMNS, table) || !Array.isArray(rows)) throw new TypeError('importData: servono table e rows');
    const columns = COLUMNS[table];
    inserted = (await db.run(`INSERT OR IGNORE INTO ${table} (${columns.join(', ')})
      SELECT ${columns.map((c) => `value ->> '${c}'`).join(', ')} FROM json_each(:rows) ${NEW_ROWS[table] ?? ''}`,
    { ':rows': JSON.stringify(rows) })).rowsAffected;
  }
  return { inserted, users: await count('users'), feedback: await count('feedback'), rate_history: await count('rate_history') };
}
