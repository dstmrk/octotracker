// Copia ../webapp in dist/, la cartella pubblicata come sito statico del bot.
import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../../webapp', import.meta.url));
const target = fileURLToPath(new URL('../dist', import.meta.url));

await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true, filter: (path) => !path.endsWith('.go') });
console.log(`Mini App copiata in ${target}`);
