// The session tokens of the http auth: JSON Web Tokens signed with the jwtSecret of the app, valid for 60 seconds
// (the browser renews them). Single use tokens (claim singleUse) are for urls that cannot send a header, e.g. the
// downloads of the export; each can be used once. Used by the legacy routes (app.ts) and the API v3 (lib/api).

import crypto from 'crypto';
import jwt, { type JwtPayload } from 'jsonwebtoken';

/** single use tokens already used, kept until shortly after they expire */
const usedTokens = new Set<string>();
/** algorithm of the session tokens */
const jwtSessionSignAlgorithm = 'HS256';

/** marks a single use token (also an SSO token) as used: false if it was used before.
 *  It is forgotten 10 seconds after it expired, it cannot be used again before.
 */
export function claimSingleUseToken(token: string, decodedToken: JwtPayload): boolean {
  if (usedTokens.has(token)) return false;
  usedTokens.add(token);
  if (decodedToken.exp) {
    setTimeout(
      () => {
        usedTokens.delete(token);
      },
      (decodedToken.exp + 10) * 1e3 - Date.now(),
    );
  }
  return true;
}

/** signs a session token with the data as claims */
export function jwtSign(jwtSecret: string, data: object): Promise<string> {
  return new Promise((resolve, reject) =>
    jwt.sign(
      data,
      jwtSecret,
      {
        issuer: 'Redis Commander',
        subject: 'Session Token',
        expiresIn: 60,
        algorithm: jwtSessionSignAlgorithm,
        // unique id, otherwise tokens signed in the same second are equal and a single use token
        // is already used if another one was used before
        jwtid: crypto.randomUUID(),
      },
      (err, token) => (err || token === undefined ? reject(err ?? new Error('no token signed')) : resolve(token)),
    ),
  );
}

/** the claims of a valid session token (signature, issuer, subject, not expired), undefined otherwise.
 *  A single use token is claimed (marked as used): it is undefined the second time.
 */
export function jwtDecodeSession(jwtSecret: string, token: string): Promise<JwtPayload | undefined> {
  return new Promise((resolve) => {
    jwt.verify(
      token,
      jwtSecret,
      { issuer: 'Redis Commander', subject: 'Session Token', algorithms: [jwtSessionSignAlgorithm] },
      (err, decodedToken) => {
        if (err || typeof decodedToken !== 'object') {
          resolve(undefined);
          return;
        }
        if (decodedToken['singleUse'] && !claimSingleUseToken(token, decodedToken)) {
          console.log('Single-Usage token already used');
          resolve(undefined);
          return;
        }
        resolve(decodedToken);
      },
    );
  });
}

/** true for a valid session token or an unused single use token */
export async function jwtVerify(jwtSecret: string, token: string): Promise<boolean> {
  return (await jwtDecodeSession(jwtSecret, token)) !== undefined;
}

/** a new session token and a single use token, e.g. for the query of export/import downloads */
export async function signSessionTokens(jwtSecret: string): Promise<{ bearerToken: string; queryToken: string }> {
  const [bearerToken, queryToken] = await Promise.all([
    jwtSign(jwtSecret, {}),
    jwtSign(jwtSecret, { singleUse: true }),
  ]);
  return { bearerToken, queryToken };
}
