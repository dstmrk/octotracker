// Port di internal/scraper: estrae le tariffe Octopus dai file Open Data ARERA.
import { XmlScanner } from './xml.js';

const OCTOPUS_PIVA = '01771990445';
const BASE = 'https://www.ilportaleofferte.it/portaleOfferte/resources/opendata/csv/offerteML';
const SERVIZI = { E: 'luce', G: 'gas' };
export const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; OctoTracker/1.0; +https://github.com/)',
  'Accept': 'application/xml,text/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
};

/** URL del file del giorno (data YYYY-MM-DD): il mese nel path è senza zero iniziale. */
export function areraUrl(data, service) {
  const [y, m] = data.split('-').map(Number);
  return `${BASE}/${y}_${m}/PO_Offerte_${service}_MLIBERO_${data.replaceAll('-', '')}.xml`;
}

export function normalizedCode(v) {
  const s = v?.trim();
  if (!s) return null;
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

function* descendants(e) {
  for (const c of e.children) { yield c; yield* descendants(c); }
}
function find(e, tag) {
  for (const c of descendants(e)) if (c.tag === tag) return c;
  return null;
}
const codeOf = (e, tag) => normalizedCode(find(e, tag)?.text);

function prezzo(text) {
  const s = text?.trim() ?? '';
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) throw new Error(`PREZZO non valido: ${s}`);
  return Number(s);
}

/** Prezzi del primo ComponenteImpresa con la MACROAREA indicata, null se manca. */
function componente(offerta, macroarea) {
  for (const comp of descendants(offerta)) {
    if (comp.tag !== 'ComponenteImpresa') continue;
    const macro = comp.children.find((c) => c.tag === 'MACROAREA');
    if (normalizedCode(macro?.text) !== macroarea) continue;
    return [...descendants(comp)]
      .filter((c) => c.tag === 'IntervalloPrezzi')
      .map((iv) => iv.children.find((c) => c.tag === 'PREZZO'))
      .filter(Boolean)
      .map((p) => prezzo(p.text));
  }
  return null;
}

function parseOfferta(o, service) {
  if (find(o, 'PIVA_UTENTE')?.text !== OCTOPUS_PIVA) return null;
  if (codeOf(o, 'TIPO_MERCATO') !== (service === 'E' ? '1' : '2')) return null;
  const tipoCode = codeOf(o, 'TIPO_OFFERTA');
  if (tipoCode === null) return null;
  const comm = componente(o, '1')?.[0] ?? null;
  // Luce: MACROAREA 04 (tracciato storico) o, se manca, 06 (nuovo tracciato).
  const energia = (componente(o, '4') ?? (service === 'E' ? componente(o, '6') : null))?.[0];
  if (energia === undefined) {
    if (!find(o, 'NOME_OFFERTA')) throw new Error('offerta senza prezzo energia e senza NOME_OFFERTA');
    return null;
  }
  const fascia = service === 'E'
    ? { 3: 'trioraria', 2: 'bioraria' }[codeOf(o, 'TIPOLOGIA_FASCE')] ?? 'monoraria'
    : 'monoraria';
  return {
    tipo: tipoCode === '1' ? 'fissa' : 'variabile', fascia,
    dati: { energia, commercializzazione: comm, cod_offerta: find(o, 'COD_OFFERTA')?.text ?? null },
  };
}

/** Lettore in streaming: feed(testo) a blocchi, poi result(). Lancia se l'XML è malformato. */
export function areraReader(service) {
  const lists = { offerta: { count: 0, out: [] }, Offerta: { count: 0, out: [] } };
  const add = (n) => {
    const l = lists[n.tag];
    if (!l) return;
    l.count++;
    if (l.error) return;
    try {
      const p = parseOfferta(n, service);
      if (p) l.out.push(p);
    } catch (e) { l.error = e; }
  };
  const scanner = new XmlScanner(
    (tag, depth) => depth >= 2 && (tag === 'offerta' || tag === 'Offerta'),
    (tree) => { add(tree); for (const d of descendants(tree)) add(d); },
  );
  return {
    feed: (s) => scanner.feed(s),
    result() {
      scanner.finish();
      const l = lists.offerta.count ? lists.offerta : lists.Offerta;
      if (l.error) throw l.error;
      const rates = { fissa: {}, variabile: {} };
      for (const p of l.out) rates[p.tipo][p.fascia] = p.dati;
      return { count: l.count, rates };
    },
  };
}

/** Righe di rate_history, nell'ordine fissa → variabile. */
export function flatten(service, rates) {
  return Object.entries(rates).flatMap(([tipo, fasce]) => Object.entries(fasce)
    .map(([fascia, d]) => ({
      servizio: SERVIZI[service], tipo, fascia, energia: d.energia,
      commercializzazione: d.commercializzazione, codOfferta: d.cod_offerta,
    })));
}
