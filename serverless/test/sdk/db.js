// db e sql sopra node:sqlite, limitati a ciò che usa il bot. Lo schema dei test
// nasce da tgcloud/schema.js, come nel runtime.
import { DatabaseSync } from 'node:sqlite';

let database;

// ---------- sql`...` ----------

class Sql {
  constructor(text, params) { this.text = text; this.params = params; }
}
export function sql(strings, ...values) {
  const params = {};
  const text = strings.reduce((out, s, i) => {
    params[`:p${i}`] = values[i - 1];
    return `${out}:p${i}${s}`;
  });
  return new Sql(text, params);
}

function prepare(query, params = {}) {
  const [text, values] = query instanceof Sql ? [query.text, query.params] : [query, params];
  for (const [k, v] of Object.entries(values)) {
    if (v !== null && !['string', 'number'].includes(typeof v)) throw new TypeError(`parametro ${k} non valido: ${v}`);
  }
  return [database.prepare(text), values];
}
const plain = (row) => (row ? { ...row } : undefined);

export const db = {
  async all(q, p) { const [s, v] = prepare(q, p); return s.all(v).map(plain); },
  async get(q, p) { const [s, v] = prepare(q, p); return plain(s.get(v)); },
  async run(q, p) {
    const [s, v] = prepare(q, p);
    const { changes, lastInsertRowid } = s.run(v);
    return { rowsAffected: changes, lastInsertRowid, rows: [] };
  },
};

// ---------- schema ----------

class Column {
  constructor(type, name) { Object.assign(this, { type, name, clauses: [] }); }
  notNull() { this.clauses.push('NOT NULL'); return this; }
  primaryKey(o) { this.clauses.push(`PRIMARY KEY${o?.autoIncrement ? ' AUTOINCREMENT' : ''}`); return this; }
  default(v) { this.clauses.push(`DEFAULT ${v.text}`); return this; }
}
const column = (type) => (name) => new Column(type, name);
export const integer = column('INTEGER');
export const real = column('REAL');
export const text = column('TEXT');
const constraint = (kind) => (name) => ({ on: (...cols) => ({ kind, name, cols: cols.map((c) => c.name) }) });
export const index = constraint('INDEX');
export const unique = constraint('UNIQUE');
export const table = (name, columns, extra = () => ({})) => ({ name, columns, extra: Object.values(extra(columns)) });

/** Database vuoto in memoria con le tabelle dello schema. */
export function resetDatabase(schema) {
  database = new DatabaseSync(':memory:');
  for (const t of Object.values(schema)) {
    const cols = Object.values(t.columns).map((c) => `${c.name} ${c.type} ${c.clauses.join(' ')}`);
    const uniques = t.extra.filter((x) => x.kind === 'UNIQUE').map((x) => `UNIQUE (${x.cols.join(', ')})`);
    database.exec(`CREATE TABLE ${t.name} (${[...cols, ...uniques].join(', ')})`);
    for (const x of t.extra.filter((e) => e.kind === 'INDEX')) {
      database.exec(`CREATE INDEX ${x.name} ON ${t.name} (${x.cols.join(', ')})`);
    }
  }
  return database;
}
