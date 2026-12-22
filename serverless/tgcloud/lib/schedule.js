import { romeHour } from './dates.js';

// Ore italiane dei job giornalieri. I cron in tgcloud.jsonc devono coprire
// l'ora UTC corrispondente sia con l'ora solare sia con quella legale.
export const HOURS = { scrape: 11, remind: 11, check: 12 };

/**
 * true se il task deve lavorare: sempre quando è lanciato a mano o da un
 * altro run, solo all'ora italiana giusta quando parte da uno schedule.
 */
export function isDue(name, ctx) {
  const time = ctx?.task?.schedule?.time;
  return time == null || romeHour(time * 1000) === HOURS[name];
}
