import { EndpointError } from 'sdk';
import { loadUser } from '../lib/store.js';

export default async function (_input, ctx) {
  const id = String(ctx.initData.user.id);
  const user = await loadUser(id);
  if (!user) throw new EndpointError(`User not found: ${id}`, { code: 'NOT_FOUND' });
  return { luce: user.luce, gas: user.gas };
}
