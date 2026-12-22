import { table, integer, real, text, index, unique, sql } from 'sdk/db';

// Stesse tabelle e colonne del database SQLite della versione Go. Il runtime
// non supporta le foreign key: la cancellazione dei feedback di un utente
// rimosso è in lib/store.js.
export const users = table('users', {
  user_id: text('user_id').primaryKey(),
  luce_tipo: text('luce_tipo').notNull(),
  luce_fascia: text('luce_fascia').notNull(),
  luce_energia: real('luce_energia').notNull(),
  luce_commercializzazione: real('luce_commercializzazione').notNull(),
  gas_tipo: text('gas_tipo'),
  gas_fascia: text('gas_fascia'),
  gas_energia: real('gas_energia'),
  gas_commercializzazione: real('gas_commercializzazione'),
  luce_consumo_f1: real('luce_consumo_f1'),
  luce_consumo_f2: real('luce_consumo_f2'),
  luce_consumo_f3: real('luce_consumo_f3'),
  gas_consumo_annuo: real('gas_consumo_annuo'),
  luce_scadenza: text('luce_scadenza'),
  gas_scadenza: text('gas_scadenza'),
  luce_scadenza_reminded: text('luce_scadenza_reminded'),
  gas_scadenza_reminded: text('gas_scadenza_reminded'),
  last_notified_rates: text('last_notified_rates'),
  pending_rates: text('pending_rates'),
  last_feedback_at: text('last_feedback_at'),
  created_at: text('created_at').default(sql`CURRENT_TIMESTAMP`),
  updated_at: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
});

export const feedback = table('feedback', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  user_id: text('user_id').notNull(),
  feedback_type: text('feedback_type').notNull(),
  rating: integer('rating'),
  comment: text('comment'),
  created_at: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  user: index('idx_feedback_user').on(t.user_id),
}));

export const rateHistory = table('rate_history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  data_fonte: text('data_fonte').notNull(),
  servizio: text('servizio').notNull(),
  tipo: text('tipo').notNull(),
  fascia: text('fascia').notNull(),
  energia: real('energia').notNull(),
  commercializzazione: real('commercializzazione'),
  cod_offerta: text('cod_offerta'),
  created_at: text('created_at').default(sql`CURRENT_TIMESTAMP`),
}, (t) => ({
  uq: unique('uq_rate_history').on(t.data_fonte, t.servizio, t.tipo, t.fascia),
  data: index('idx_rate_history_data').on(t.data_fonte),
  serie: index('idx_rate_history_servizio').on(t.servizio, t.tipo, t.fascia),
}));

// Conversazioni in corso: nella versione Go erano in memoria. `data` è
// {"data": {...risposte...}, "chats": {"<chat>": {"<conversazione>": "<stato>"}}}.
export const sessions = table('sessions', {
  user_id: text('user_id').primaryKey(),
  data: text('data').notNull(),
  updated_at: text('updated_at').default(sql`CURRENT_TIMESTAMP`),
});
