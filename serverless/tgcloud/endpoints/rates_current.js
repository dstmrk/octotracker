import { EndpointError } from 'sdk';
import { currentRates, latestRateDate } from '../lib/store.js';

export default async function () {
  const rates = await currentRates();
  if (!rates) throw new EndpointError('No rates found', { code: 'NOT_FOUND' });
  return { date: await latestRateDate(), ...rates };
}
