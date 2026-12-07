// Generates the typed client of the API v3 (packages/client/src/api/api.gen.ts) from the controllers: the types and
// zod validators of all requests and responses and a fetch based client, a single file without covenix. The file is
// committed; CI fails if it is out of date (--check).
//
//   npm run build:server && npm run generate:client            writes the client
//   npm run generate:client -- --check                         exits with 1 if the committed client is out of date
//
// The client does not depend on the configuration or the version of the installation (url prefix, header of the
// session token): they are not part of the contract.

import 'reflect-metadata';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateTypeScriptClient } from 'covenix';
import { createApi } from '../build/lib/api/index.js';

const target = fileURLToPath(new URL('../../client/src/api/api.gen.ts', import.meta.url));

const api = createApi('0.0.0', '', { disabled: true, headerName: 'Authorization', jwtSecret: '' });
const client = generateTypeScriptClient(api.contract(), { validate: 'zod' });

if (process.argv.includes('--check')) {
  const committed = await readFile(target, 'utf8').catch(() => '');
  if (committed !== client) {
    console.error(`${target} is out of date: run "npm run build:server && npm run generate:client" and commit it`);
    process.exit(1);
  }
  console.log(`${target} is up to date`);
} else {
  await writeFile(target, client);
  console.log(`wrote ${target}`);
}
