/**
 * The http auth: sign-in with username and password, and with the JSON Web Token of an identity provider (SSO).
 * Used by the legacy routes (app.ts) and the API v3 (AuthController). The session tokens it leads to are in
 * express/sessionTokens.ts.
 */

import crypto from 'crypto';
import { createRequire } from 'module';
import config from 'config';
import jwt, { type Algorithm, type VerifyOptions } from 'jsonwebtoken';
import * as ssoKeys from '../ssoKeys.js';
import { claimSingleUseToken } from '../express/sessionTokens.js';

/** the part of bcrypt and bcryptjs used here */
interface Bcrypt {
  compareSync(data: string, encrypted: string): boolean;
}

// the optional native bcrypt, bcryptjs otherwise
const require = createRequire(import.meta.url);
let bcrypt: Bcrypt;
try {
  bcrypt = require('bcrypt') as Bcrypt;
} catch {
  bcrypt = require('bcryptjs') as Bcrypt;
}

/** compares in constant time: both are hashed to fixed length hmacs first, the length cannot be guessed */
function comparePasswords(a: string, b: string): boolean {
  const key = crypto.randomBytes(32);
  const bufA = crypto.createHmac('sha256', key).update(a).digest();
  const bufB = crypto.createHmac('sha256', key).update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

/** a string claim, undefined for a missing or non-string value */
function stringClaim(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** true if username and password match server.httpAuth, the outcome is logged with the remote ip.
 *  No fast exit on a wrong username: the time does not tell which usernames exist.
 */
export function checkCredentials(username: string, password: string, remoteIp: string | undefined): boolean {
  // String(): username and password may be numbers in the config
  const validUser = comparePasswords(username, String(config.get<string | number>('server.httpAuth.username')));
  let validPass: boolean;
  if (config.get<string>('server.httpAuth.passwordHash')) {
    validPass = bcrypt.compareSync(password, config.get<string>('server.httpAuth.passwordHash'));
  } else {
    validPass = comparePasswords(password, String(config.get<string | number>('server.httpAuth.password')));
  }
  // logged on sign-in only, all following requests use session tokens
  if (validUser && validPass) {
    console.log(`Login success for user ${username} from remote ip ${remoteIp}`);
  } else {
    console.log(`Login failed from remote ip ${remoteIp}`);
  }
  return validUser && validPass;
}

/** true if SSO sign-in is enabled (sso.enabled) */
export function ssoEnabled(): boolean {
  return config.get<boolean>('sso.enabled');
}

/** true for a valid SSO token of the identity provider (signature, issuer, audience, subject, not expired) that
 *  was not used before: each SSO token can be used once. The login is logged.
 */
export function verifySsoToken(token: string): Promise<boolean> {
  return new Promise((resolve) => {
    // without "complete" jwt.verify() passes the payload only
    const verifyOpts: VerifyOptions & { complete?: false } = {
      issuer: config.get<string>('sso.allowedIssuer'),
      algorithms: config.get<Algorithm[]>('sso.jwtAlgorithms'),
    };
    if (config.get<string>('sso.audience')) {
      verifyOpts.audience = config.get<string>('sso.audience');
    }
    if (config.get<string>('sso.subject')) {
      verifyOpts.subject = config.get<string>('sso.subject');
    }
    // key to validate the signature with is either a shared secret, a configured public key
    // or one downloaded from the JWKS endpoint of the identity provider
    jwt.verify(token, ssoKeys.ssoKeyResolver, verifyOpts, (err, decodedToken) => {
      if (err || typeof decodedToken !== 'object') {
        console.log('SSO JWT token invalid: ' + (err ? err.message : 'no payload'));
        resolve(false);
        return;
      }
      // the token should have an expiry, to free the list of used tokens
      if (!claimSingleUseToken(token, decodedToken)) {
        console.log('Single-Usage SSO token already used');
        resolve(false);
        return;
      }
      const subject = decodedToken.sub;
      const email = stringClaim(decodedToken['email']) || '<email not set>';
      const name = stringClaim(decodedToken['name']) || '<name not set>';
      console.log(`remote sso login for user "${subject}" (${email}, ${name})`);
      resolve(true);
    });
  });
}
