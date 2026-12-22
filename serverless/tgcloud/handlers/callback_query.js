import { handleUpdate } from '../lib/dispatcher.js';

export default (query, ctx) => handleUpdate({ query }, ctx?.update ?? { callback_query: query });
