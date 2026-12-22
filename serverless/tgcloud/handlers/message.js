import { handleUpdate } from '../lib/dispatcher.js';

export default (message, ctx) => handleUpdate({ message }, ctx?.update ?? { message });
