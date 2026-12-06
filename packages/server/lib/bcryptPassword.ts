// The bcrypt-password command: started by bin/bcrypt-password.js from the build (build/lib/bcryptPassword.js).

/** small helper script to generate a bcrypt hashed password from plain text password
 *  Example:
 *  <code>
 *  $ export HTTP_PASSWORD_HASH=$(bcrypt-password.js -p myplainpass)
 *  $ echo $HTTP_PASSWORD_HASH
 *  $2b$10$BQPbC8dlxeEqB/nXOkyjr.tlafGZ28J3ug8sWIMRoeq5LSVOXpl3W
 *
 *  or
 *  $ bcrypt-password.js -p myplainpass > my-secrets-file
 *  $ cat my-secrets-file
 *  $2b$10$BQPbC8dlxeEqB/nXOkyjr.tlafGZ28J3ug8sWIMRoeq5LSVOXpl3W
 *  </code>
 *
 *  This generated password can be given to redis commander as a password-hash file
 *  (param "--http-auth-password-hash") or set as env var "HTTP_PASSWORD_HASH".
 *
 *  Additionally the docker container of redis commander is reading the hashed
 *  http auth password from a secrets file too.
 */

import fs from 'fs';
import { createRequire } from 'module';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { packageDir } from './packageDir.js';

/** the part of bcrypt and bcryptjs used here */
interface Bcrypt {
  hashSync(data: string, saltRounds: number): string;
}

const require = createRequire(import.meta.url);
let bcrypt: Bcrypt;
try {
  bcrypt = require('bcrypt') as Bcrypt;
  // console.debug('using native bcrypt implementation');
} catch {
  bcrypt = require('bcryptjs') as Bcrypt;
  // console.debug('using javascript bcryptjs implementation');
}

// yargs 18 does not find the version in package.json by itself
const { version } = JSON.parse(fs.readFileSync(`${packageDir}/package.json`, 'utf8')) as { version: string };
const parser = yargs(hideBin(process.argv)).version(version);
const args = parser
  .alias('h', 'help')
  .alias('h', '?')
  .options('password', {
    alias: 'p',
    type: 'string',
    describe: 'The plain text password to hash',
  })
  .check(function (value) {
    if (typeof value['password'] === 'undefined' || value['password'].trim() === '') {
      console.error('password parameter missing and must not be empty');
      console.error('usage:   bcrypt-password.js -p <mysecretpass>');
      process.exit(-1);
    }
    return true;
  })
  .usage('Usage: $0 [options]')
  .wrap(parser.terminalWidth())
  .parseSync();

if (args.help) {
  parser.help();
  process.exit(0);
}

// the check above exits without a password
console.log(bcrypt.hashSync(args['password'] ?? '', 10));
