// Testi e numeri condivisi (port di internal/formatters).

export const MAX_DECIMALS_ENERGY = 4;
export const MAX_DECIMALS_COST = 2;

/**
 * value con `decimals` decimali, arrotondando il valore binario esatto e
 * scegliendo la cifra pari sui pareggi. toFixed arrotonda i pareggi per
 * eccesso: 0.125 diventerebbe 0.13 invece di 0.12.
 */
export function toFixedEven(value, decimals) {
  if (Math.abs(value) >= 1e21) {
    return BigInt(value) + (decimals ? '.' + '0'.repeat(decimals) : '');
  }
  const up = value.toFixed(decimals);
  const exact = Math.abs(value).toFixed(100);
  const cut = exact.indexOf('.') + 1 + decimals;
  if (!/^50*$/.test(exact.slice(cut))) return up;
  const down = exact.slice(0, decimals ? cut : cut - 1);
  const even = '02468'.includes(down.at(-1));
  if (even) return (value < 0 ? '-' : '') + down;
  // Il troncato è dispari: si va via dallo zero di un'unità.
  const n = BigInt(down.replace('.', '')) + 1n;
  const digits = n.toString().padStart(decimals + 1, '0');
  const at = digits.length - decimals;
  return (value < 0 ? '-' : '') + digits.slice(0, at) + (decimals ? '.' + digits.slice(at) : '');
}

/** round(x, decimals) con i pareggi al pari. */
export const roundEven = (x, decimals) => Number(toFixedEven(x, decimals));

/**
 * Numero in stile italiano: interi senza decimali, altrimenti almeno due
 * decimali senza zeri finali oltre il secondo. Lancia su NaN e infiniti.
 */
export function formatNumber(value, maxDecimals = 3) {
  if (!Number.isFinite(value)) throw new RangeError(`formatNumber: valore non finito (${value})`);
  const rounded = roundEven(value, maxDecimals);
  if (rounded === 0) return '0';
  if (Number.isInteger(rounded)) return BigInt(rounded).toString();
  const [int, dec] = toFixedEven(rounded, maxDecimals).split('.');
  return `${int},${dec.replace(/0+$/, '').padEnd(2, '0')}`;
}

export const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

export const typeDisplay = (tipo, fascia) => `${capitalize(tipo)} ${capitalize(fascia)}`;

export function utilityLabel(tipo, servizio) {
  if (tipo === 'fissa') return 'Prezzo fisso';
  return servizio === 'luce' ? 'Spread (PUN +)' : 'Spread (PSV +)';
}

export const utilityUnit = (servizio) => (servizio === 'luce' ? '€/kWh' : '€/Smc');

/** Riga dei consumi luce, '' se non ci sono. Lancia se manca una fascia. */
export function luceConsumption(luce, prefix = '- ') {
  const { fascia, consumo_f1: f1, consumo_f2: f2, consumo_f3: f3 } = luce;
  if (f1 == null) return '';
  const kwh = (v) => {
    if (v == null) throw new TypeError('luceConsumption: consumo mancante');
    return formatNumber(v, 0);
  };
  switch (fascia) {
    case 'monoraria':
      return `${prefix}Consumo: <b>${kwh(f1)}</b> kWh/anno\n`;
    case 'bioraria':
      return `${prefix}Consumo: <b>${kwh(f2 == null ? null : f1 + f2)}</b> kWh/anno - F1: ${kwh(f1)} kWh | F23: ${kwh(f2)} kWh\n`;
    case 'trioraria':
      return `${prefix}Consumo: <b>${kwh(f2 == null || f3 == null ? null : f1 + f2 + f3)}</b> kWh/anno - `
        + `F1: ${kwh(f1)} kWh | F2: ${kwh(f2)} kWh | F3: ${kwh(f3)} kWh\n`;
    default:
      return '';
  }
}

/** Link al canale Telegram, '' se non configurato. */
export function channelInfo(channel) {
  if (!channel) return '';
  const name = channel.replace(/^@+/, '');
  return 'Per avere aggiornamenti sulle nuove funzionalità, iscriviti al canale '
    + `<a href="https://t.me/${name}">@${name}</a>!\n\n`;
}
