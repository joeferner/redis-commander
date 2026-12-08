// Generates the typed client of the API v3 from the controllers, in packages/client/src/api:
//   api.gen.ts        the types and zod validators of all requests and responses and a fetch based client
//   api.hooks.gen.ts  TanStack Query bindings on top of it: query keys, query/mutation option factories and hooks
// Neither file needs covenix at runtime. They are committed; CI fails if they are out of date (--check).
//
//   npm run build:server && npm run generate:client            writes the files
//   npm run generate:client -- --check                         exits with 1 if a committed file is out of date
//
// The client does not depend on the configuration or the version of the installation (url prefix, header of the
// session token): they are not part of the contract.

import 'reflect-metadata';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { generateReactQueryClient, generateTypeScriptClient } from 'covenix';
import { createApi } from '../build/lib/api/index.js';

const api = createApi('0.0.0', '', { disabled: true, headerName: 'Authorization', jwtSecret: '' });
const contract = api.contract();
const files = [
  ['api.gen.ts', generateTypeScriptClient(contract, { validate: 'zod' })],
  // the Vite app resolves the import without an extension
  ['api.hooks.gen.ts', generateReactQueryClient(contract, { clientImport: './api.gen' })],
];

const check = process.argv.includes('--check');
let outdated = false;
for (const [name, content] of files) {
  const target = fileURLToPath(new URL(`../../client/src/api/${name}`, import.meta.url));
  if (check) {
    const committed = await readFile(target, 'utf8').catch(() => '');
    if (committed === content) {
      console.log(`${target} is up to date`);
    } else {
      console.error(`${target} is out of date: run "npm run build:server && npm run generate:client" and commit it`);
      outdated = true;
    }
  } else {
    await writeFile(target, content);
    console.log(`wrote ${target}`);
  }
}
if (outdated) {
  process.exit(1);
}
