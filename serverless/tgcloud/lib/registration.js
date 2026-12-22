// Conversazione di registrazione e aggiornamento delle tariffe (port di
// internal/handlers/registration). Ogni passo riceve il contesto dell'update
// (vedi dispatcher.js) e restituisce lo stato successivo o END.
import { MAX_DECIMALS_COST, MAX_DECIMALS_ENERGY, channelInfo, formatNumber, luceConsumption, typeDisplay, utilityLabel, utilityUnit } from './format.js';
import { displayDate, expiryDate, parseActivationDate } from './dates.js';
import { HTML, editText, keyboard, reply, safeAnswer } from './telegram.js';
import { END, callback, command, text } from './conversation.js';
import { getConfig } from './config.js';
import { saveUser, userExists } from './store.js';

const MAX_INPUT_LENGTH = 10;
const TOO_LONG = '❌ Il valore inserito è troppo lungo (max 10 caratteri)';
const NEGATIVE = '❌ Il valore deve essere maggiore o uguale a zero';

const HAS_GAS = 'Hai anche una fornitura gas attiva con Octopus Energy?';
export const DATE_INVALID = '❌ Data non valida. Usa il formato GG/MM/AAAA (es. 15/03/2025)';
const SOURCE = '(come riportato sul sito Octopus Energy/ARERA)\n\n';
const HOUR_BAND_EXAMPLE = '💬 Esempio: 900';
const SAVE_ERROR = '❌ Si è verificato un errore durante il salvataggio dei dati.\n\n'
  + 'Per favore riprova usando il comando /start per ricominciare la registrazione.';

const HAS_GAS_KEYBOARD = keyboard([['✅ Sì', 'gas_si'], ['❌ No', 'gas_no']]);

const askLuceUsage = [
  'Vuoi indicare anche il tuo consumo annuale di energia elettrica (in kWh)?\n\n'
    + '💡 Serve solo per valutare meglio quando una tariffa può convenirti.',
  undefined,
  keyboard([['✅ Sì', 'consumi_luce_si'], ['❌ No', 'consumi_luce_no']]),
];
const askGasUsage = [
  'Vuoi indicare anche il tuo consumo annuale di gas (in Smc)?\n\n'
    + '🔥 Serve solo per valutare meglio quando una tariffa può convenirti.',
  undefined,
  keyboard([['✅ Sì', 'consumi_gas_si'], ['❌ No', 'consumi_gas_no']]),
];
const askActivation = (servizio) => [
  '📅 <b>Reminder scadenza offerta</b>\n\n'
    + "Le offerte a prezzo fisso durano 12 mesi dall'attivazione: alla scadenza Octopus "
    + 'Energy passa in automatico alla tariffa variabile del momento.\n\n'
    + `Se vuoi, indicami la <b>data di attivazione</b> della tua offerta ${servizio} e ti `
    + 'invierò un promemoria un mese prima della scadenza.\n\n'
    + '💬 Scrivila nel formato GG/MM/AAAA (es. 15/03/2025), oppure premi «Salta».',
  HTML,
  keyboard([['⏭️ Salta', `skip_scadenza_${servizio}`]]),
];

/**
 * Valida un numero scritto dall'utente: { value } se valido, { error } con il
 * messaggio se è troppo lungo o negativo, {} se non è un numero finito.
 */
export function validateNumber(input) {
  if ([...input].length > MAX_INPUT_LENGTH) return { error: TOO_LONG };
  const s = input.replaceAll(',', '.').trim();
  if (/^-inf(inity)?$/i.test(s)) return { error: NEGATIVE };
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return {};
  const value = Number(s);
  if (value < 0) return { error: NEGATIVE };
  return Number.isFinite(value) ? { value: value + 0 } : {};
}

// ========== Passi ==========

async function start(c) {
  const isUpdate = await userExists(c.userId);
  c.clearData();
  const question = '👉 Iniziamo: che tipo di tariffa <b>luce</b> hai?';
  const message = isUpdate
    ? '♻️ <b>Aggiorniamo le tue tariffe!</b>\n\n'
      + 'Inserisci di nuovo i valori attuali così OctoTracker potrà confrontarli '
      + 'con le nuove offerte di Octopus Energy.\n\n'
      + "Ti guiderò passo passo come la prima volta: prima la luce, poi (se ce l'hai) il gas.\n\n"
    : '🐙 <b>Benvenuto su OctoTracker!</b>\n\n'
      + 'Questo bot controlla ogni giorno le tariffe di Octopus Energy e ti avvisa '
      + 'se ne trova di più convenienti rispetto alle tue attuali.\n\n'
      + channelInfo((await getConfig()).telegramChannel)
      + "Ti farò qualche semplice domanda per registrare le tue tariffe luce e (se ce l'hai) gas.\n"
      + 'Rispondi passo passo ai messaggi: ci vorrà meno di un minuto. ⚡️\n\n';
  await reply(c.message, message + question, HTML,
    keyboard([['📊 Fissa', 'tipo_fissa'], ['📈 Variabile', 'tipo_variabile']]));
  return 'TIPO_TARIFFA';
}

async function luceType(c) {
  await safeAnswer(c.query);
  if (c.query.data === 'tipo_fissa') {
    Object.assign(c.data, { is_variabile: false, luce_tipo: 'fissa', luce_fascia: 'monoraria' });
    await editText(c.query, '📊 <b>Tariffa Fissa</b>\n\n'
      + 'Perfetto! Ora inserisci i dati della tua tariffa luce.\n\n'
      + '👉 Quanto paghi per la materia energia luce (€/kWh)?\n\n'
      + `ℹ️ Inserisci il prezzo <b>IVA e imposte escluse, perdite incluse</b> ${SOURCE}`
      + '💬 Esempio: 0,145', HTML);
    return 'LUCE_ENERGIA';
  }
  c.data.is_variabile = true;
  await editText(c.query, '📈 <b>Tariffa Variabile</b>\n\n'
    + 'La tua tariffa luce è monoraria o trioraria (F1/F2/F3)?', HTML,
  keyboard([['⏱️ Monoraria', 'luce_mono'], ['⏱️⏱️⏱️ Trioraria', 'luce_tri']]));
  return 'LUCE_TIPO_VARIABILE';
}

async function luceVariable(c) {
  await safeAnswer(c.query);
  const fascia = c.query.data === 'luce_mono' ? 'monoraria' : 'trioraria';
  Object.assign(c.data, { luce_tipo: 'variabile', luce_fascia: fascia });
  await editText(c.query, `⚡ <b>Luce variabile ${fascia} (PUN)</b>\n\n`
    + 'Ora inserisci lo spread della tua tariffa rispetto al PUN.\n\n'
    + `ℹ️ Inserisci il valore <b>IVA e imposte escluse, perdite incluse</b> ${SOURCE}`
    + '💬 Esempio: se la tua tariffa è <b>PUN + 0,0088</b> €/kWh, scrivi <code>0,0088</code>', HTML);
  return 'LUCE_ENERGIA';
}

/**
 * Passo numerico: salva il numero in data[key] e prosegue con then, oppure
 * risponde con l'errore restando nello stesso stato. example(data) è il numero
 * mostrato quando il testo non è un numero.
 */
const numberStep = (key, example, then) => async (c) => {
  const { value, error } = validateNumber(c.message.text);
  if (value === undefined) {
    await reply(c.message, error ?? `❌ Inserisci un numero valido (es: ${typeof example === 'string' ? example : example(c.data)})`);
    return c.state;
  }
  c.data[key] = value;
  return then(c);
};

/** Passo che risponde sempre con lo stesso messaggio e passa a next. */
const say = (args, next) => async (c) => {
  await reply(c.message, ...args);
  return next;
};
const askHasGas = say([HAS_GAS, undefined, HAS_GAS_KEYBOARD], 'HA_GAS');

const luceEnergy = numberStep('luce_energia', (d) => (d.is_variabile === true ? '0,0088' : '0,145'), say([
  'Perfetto! Ora indica il costo di commercializzazione luce, in euro/anno.\n\n💬 Esempio: 72 (se paghi 6 €/mese)',
], 'LUCE_COMM'));

const luceFee = numberStep('luce_comm', '96.50', (c) => (c.data.luce_tipo === 'fissa'
  ? say(askActivation('luce'), 'LUCE_ATTIVAZIONE')(c)
  : say(askLuceUsage, 'VUOI_CONSUMI_LUCE')(c)));

/** Data di attivazione: salva la scadenza (12 mesi dopo) e fa la domanda successiva. */
const activation = (servizio, ask, next) => async (c) => {
  const date = parseActivationDate(c.message.text);
  if (!date) {
    await reply(c.message, DATE_INVALID);
    return c.state;
  }
  const scadenza = expiryDate(date);
  c.data[`${servizio}_scadenza`] = scadenza;
  await reply(c.message, `✅ Perfetto! La tua offerta ${servizio} scade il <b>${displayDate(scadenza)}</b>.\n`
    + 'Ti avviserò un mese prima. 🔔', HTML);
  await reply(c.message, ...ask);
  return next;
};

const skipActivation = (ask, next) => async (c) => {
  await safeAnswer(c.query);
  await editText(c.query, ...ask);
  return next;
};

async function wantsLuceUsage(c) {
  await safeAnswer(c.query);
  if (c.query.data !== 'consumi_luce_si') {
    await editText(c.query, HAS_GAS, undefined, HAS_GAS_KEYBOARD);
    return 'HA_GAS';
  }
  const message = {
    monoraria: 'Inserisci il tuo consumo annuo totale di energia elettrica in kWh.\n\n💬 Esempio: 2700',
    trioraria: 'Inserisci il tuo consumo annuo in fascia F1 in kWh.\n\n(F1 = feriali 8–19)\n\n' + HOUR_BAND_EXAMPLE,
  }[c.data.luce_fascia ?? 'monoraria'] ?? 'Inserisci il tuo consumo annuo in kWh.';
  await editText(c.query, message, HTML);
  return 'LUCE_CONSUMO_F1';
}

const luceF1 = numberStep('luce_consumo_f1', '2700', (c) => ((c.data.luce_fascia ?? 'monoraria') === 'monoraria'
  ? askHasGas(c)
  : say(['Ora inserisci il tuo consumo annuo in fascia F2 in kWh.\n\n'
      + `(F2 = feriali 7–8 e 19–23, sabato 7–23)\n\n${HOUR_BAND_EXAMPLE}`], 'LUCE_CONSUMO_F2')(c)));
const luceF2 = numberStep('luce_consumo_f2', '900', say([
  `Infine, inserisci il tuo consumo annuo in fascia F3 in kWh.\n\n(F3 = notte, domeniche e festivi)\n\n${HOUR_BAND_EXAMPLE}`,
], 'LUCE_CONSUMO_F3'));
const luceF3 = numberStep('luce_consumo_f3', '900', askHasGas);

async function hasGas(c) {
  await safeAnswer(c.query);
  if (c.query.data !== 'gas_si') return saveAndConfirm(c, false);
  await editText(c.query, '🔥 <b>Fornitura Gas</b>\n\nChe tipo di tariffa <b>gas</b> hai?', HTML,
    keyboard([['📊 Fissa', 'gas_tipo_fissa'], ['📈 Variabile', 'gas_tipo_variabile']]));
  return 'GAS_TIPO';
}

async function gasType(c) {
  await safeAnswer(c.query);
  const fissa = c.query.data === 'gas_tipo_fissa';
  Object.assign(c.data, { gas_tipo: fissa ? 'fissa' : 'variabile', gas_fascia: 'monoraria' });
  await editText(c.query, fissa
    ? '🔥 <b>Gas fisso</b>\n\nPerfetto! Inserisci il costo materia energia gas (€/Smc).\n\n'
      + `ℹ️ Inserisci il prezzo <b>IVA e imposte escluse</b> ${SOURCE}💬 Esempio: 0,456`
    : '🔥 <b>Gas variabile</b>\n\nOra inserisci lo spread della tua tariffa rispetto al PSV.\n\n'
      + `ℹ️ Inserisci il valore <b>IVA e imposte escluse</b> ${SOURCE}`
      + '💬 Esempio: se la tua tariffa è <b>PSV + 0,08</b> €/Smc, scrivi <code>0,08</code>', HTML);
  return 'GAS_ENERGIA';
}

const gasEnergy = numberStep('gas_energia', (d) => (d.gas_tipo === 'variabile' ? '0,08' : '0,456'), say([
  'Perfetto! Ora indica il costo di commercializzazione gas, in euro/anno.\n\n💬 Esempio: 84 (se paghi 7 €/mese)',
], 'GAS_COMM'));

const gasFee = numberStep('gas_comm', '144.00', (c) => (c.data.gas_tipo === 'fissa'
  ? say(askActivation('gas'), 'GAS_ATTIVAZIONE')(c)
  : say(askGasUsage, 'VUOI_CONSUMI_GAS')(c)));

async function wantsGasUsage(c) {
  await safeAnswer(c.query);
  if (c.query.data !== 'consumi_gas_si') return saveAndConfirm(c, true);
  await editText(c.query, 'Inserisci il tuo consumo annuo di gas in Smc.\n\n💬 Esempio: 1200');
  return 'GAS_CONSUMO';
}

const gasUsage = numberStep('gas_consumo_annuo', '1200', (c) => saveAndConfirm(c, true));

// ========== Salvataggio ==========

/** Fornitura costruita dalle risposte, null se manca un dato obbligatorio. */
function buildUtility(data, servizio, optional) {
  const field = (k) => data[`${servizio}_${k}`];
  const utility = {
    tipo: field('tipo'), fascia: field('fascia'), energia: field('energia'), commercializzazione: field('comm'),
  };
  if (Object.values(utility).some((v) => v === undefined)) return null;
  for (const k of [...optional, 'scadenza']) if (field(k) !== undefined) utility[k] = field(k);
  return utility;
}

/** Righe di una fornitura nei messaggi di conferma e di /status. */
export function utilityLines(servizio, u, prefix) {
  const usage = servizio === 'luce'
    ? luceConsumption(u, prefix)
    : u.consumo_annuo != null ? `${prefix}Consumo: <b>${formatNumber(u.consumo_annuo, 0)}</b> Smc/anno\n` : '';
  return `${prefix}${utilityLabel(u.tipo, servizio)}: ${formatNumber(u.energia, MAX_DECIMALS_ENERGY)} ${utilityUnit(servizio)}\n`
    + `${prefix}Commercializzazione: ${formatNumber(u.commercializzazione, MAX_DECIMALS_COST)} €/anno\n`
    + usage
    + (u.scadenza ? `${prefix}Scadenza offerta: <b>${displayDate(u.scadenza)}</b>\n` : '');
}

export function confirmationMessage({ luce, gas }) {
  return '✅ <b>Abbiamo finito!</b>\n\nEcco i dati che hai inserito:\n\n'
    + `💡 <b>Luce (${typeDisplay(luce.tipo, luce.fascia)})</b>\n${utilityLines('luce', luce, '- ')}`
    + (gas ? `\n🔥 <b>Gas (${typeDisplay(gas.tipo, gas.fascia)})</b>\n${utilityLines('gas', gas, '- ')}` : '')
    + '\nTutto corretto?\n'
    + 'Se in futuro vuoi modificare qualcosa, puoi usare il comando /update.\n\n'
    + '⚠️ OctoTracker non è affiliato né collegato in alcun modo a Octopus Energy.';
}

async function saveAndConfirm(c, withGas) {
  const send = (message) => (c.query ? editText(c.query, message, HTML) : reply(c.message, message, HTML));
  const luce = buildUtility(c.data, 'luce', ['consumo_f1', 'consumo_f2', 'consumo_f3']);
  const gas = withGas ? buildUtility(c.data, 'gas', ['consumo_annuo']) : null;
  if (!luce || (withGas && !gas)) {
    console.error(`Utente ${c.userId}: dati di registrazione incompleti (${Object.keys(c.data).join(', ')})`);
    await send(SAVE_ERROR);
    return END;
  }
  await saveUser(c.userId, { luce, gas });
  await send(confirmationMessage({ luce, gas }));
  return END;
}

export const registration = {
  name: 'registration',
  entry: [[command('start', 'update'), start]],
  states: {
    TIPO_TARIFFA: [[callback(), luceType]],
    LUCE_TIPO_VARIABILE: [[callback(), luceVariable]],
    LUCE_ENERGIA: [[text, luceEnergy]],
    LUCE_COMM: [[text, luceFee]],
    LUCE_ATTIVAZIONE: [
      [callback(/^skip_scadenza_luce$/), skipActivation(askLuceUsage, 'VUOI_CONSUMI_LUCE')],
      [text, activation('luce', askLuceUsage, 'VUOI_CONSUMI_LUCE')],
    ],
    VUOI_CONSUMI_LUCE: [[callback(), wantsLuceUsage]],
    LUCE_CONSUMO_F1: [[text, luceF1]],
    LUCE_CONSUMO_F2: [[text, luceF2]],
    LUCE_CONSUMO_F3: [[text, luceF3]],
    HA_GAS: [[callback(), hasGas]],
    GAS_TIPO: [[callback(), gasType]],
    GAS_ENERGIA: [[text, gasEnergy]],
    GAS_COMM: [[text, gasFee]],
    GAS_ATTIVAZIONE: [
      [callback(/^skip_scadenza_gas$/), skipActivation(askGasUsage, 'VUOI_CONSUMI_GAS')],
      [text, activation('gas', askGasUsage, 'VUOI_CONSUMI_GAS')],
    ],
    VUOI_CONSUMI_GAS: [[callback(), wantsGasUsage]],
    GAS_CONSUMO: [[text, gasUsage]],
  },
};
