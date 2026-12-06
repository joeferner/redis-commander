/** Resolve the keys used to validate the signature of external SSO JSON Web Tokens.
 *
 *  Beside a shared secret (HMAC signatures like HS256) tokens signed with a private key
 *  (RS256, PS256, ES256, ...) are supported too. The public key needed to validate these
 *  signatures is either configured statically (config key "sso.jwtPublicKey") or downloaded
 *  from the JSON Web Key Set (JWKS) endpoint of the identity provider (config key "sso.jwksUri").
 *
 *  Keys downloaded from a JWKS endpoint are cached in memory. They are refreshed after
 *  "sso.jwksCacheMaxAge" seconds and whenever a token references an unknown key id - the
 *  latter rate limited to not allow flooding the identity provider with requests.
 */

import fs from 'fs';
import http from 'http';
import https from 'https';
import crypto from 'crypto';

import config from 'config';
import type { JwtHeader, SigningKeyCallback } from 'jsonwebtoken';

/** a key of a JSON Web Key Set, with the fields checked here */
interface Jwk extends crypto.JsonWebKey {
  kid?: string;
}

/** a public key of the key set and its id */
interface KeyEntry {
  kid: string | undefined;
  key: crypto.KeyObject;
}

/** message of an error for log and error messages (lib/util.ts imports this module, not the other way) */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** timeout in milliseconds for a single http request to the JWKS endpoint */
const JWKS_REQUEST_TIMEOUT = 5000;
/** maximum size in bytes accepted as answer from the JWKS endpoint */
const JWKS_MAX_RESPONSE_SIZE = 512 * 1024;
/** minimum time in milliseconds between two requests to the JWKS endpoint */
const JWKS_MIN_REFRESH_INTERVAL = 30000;

/** host names allowed to serve the JWKS via unencrypted http without "sso.jwksAllowInsecureHttp" */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

let jwksClient: JwksClient | null = null;
let staticPublicKey: crypto.KeyObject | null = null;

/** Check if the given url may be used to download the JSON Web Key Set.
 *  https is always allowed. Unencrypted http is only allowed for local hosts (testing) or if
 *  explicitly enabled, because anybody able to modify the answer could inject own keys and
 *  sign tokens accepted for login.
 *
 *  @param uri url of the JWKS endpoint
 *  @param allowInsecureHttp true to allow http for every host
 *  @return error message if the url must not be used, null if it is ok
 */
function checkJwksUri(uri: string, allowInsecureHttp: boolean): string | null {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return `"${uri}" is not a valid url`;
  }
  if (url.protocol === 'https:') return null;
  if (url.protocol !== 'http:') return `"${uri}" must be an https url`;
  if (allowInsecureHttp || LOCAL_HOSTS.includes(url.hostname)) return null;
  return (
    `"${uri}" uses unencrypted http, which allows replacing the keys used to validate logins. ` +
    'Use https or, if the network path is trusted, set "sso.jwksAllowInsecureHttp" (env SSO_JWKS_ALLOW_INSECURE_HTTP) to true'
  );
}

/** Download a json document via http or https
 *
 *  @param uri url to fetch the document from
 *  @return parsed json document
 *  @private
 */
function fetchJson(uri: string): Promise<unknown> {
  return new Promise(function (resolve, reject) {
    const target = new URL(uri);
    const client = target.protocol === 'http:' ? http : https;
    const req = client.get(
      target,
      { timeout: JWKS_REQUEST_TIMEOUT, headers: { accept: 'application/json' } },
      function (res) {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`request to ${uri} returned http status ${res.statusCode}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', function (chunk: string) {
          body += chunk;
          if (body.length > JWKS_MAX_RESPONSE_SIZE) {
            req.destroy(new Error(`answer from ${uri} is bigger than the allowed ${JWKS_MAX_RESPONSE_SIZE} bytes`));
          }
        });
        res.on('end', function () {
          try {
            resolve(JSON.parse(body) as unknown);
          } catch (e) {
            reject(new Error(`answer from ${uri} is no valid json - ${errorMessage(e)}`, { cause: e }));
          }
        });
      },
    );
    req.on('timeout', function () {
      req.destroy(new Error(`request to ${uri} timed out after ${JWKS_REQUEST_TIMEOUT} ms`));
    });
    req.on('error', reject);
  });
}

/** Convert a JSON Web Key Set document into a list of public keys usable to verify signatures.
 *  Keys not usable for signature validation are skipped.
 *
 *  @param jwks parsed JSON Web Key Set document
 *  @param uri url the document was downloaded from, used for log messages only
 *  @return the usable keys with their ids
 *  @private
 */
function parseJwks(jwks: unknown, uri: string): KeyEntry[] {
  const jwkList = (jwks as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(jwkList)) {
    throw new Error(`document from ${uri} contains no "keys" list`);
  }
  const keys: KeyEntry[] = [];
  (jwkList as (Jwk | null)[]).forEach(function (jwk) {
    // "oct" keys are shared secrets and must never be accepted from a public key endpoint
    if (!jwk || jwk.kty === 'oct') return;
    if (jwk.use && jwk.use !== 'sig') return;
    if (Array.isArray(jwk.key_ops) && !jwk.key_ops.includes('verify')) return;
    try {
      keys.push({ kid: jwk.kid, key: crypto.createPublicKey({ key: jwk, format: 'jwk' }) });
    } catch (e) {
      console.warn(`Ignoring unusable key "${jwk.kid}" from ${uri} - ${errorMessage(e)}`);
    }
  });
  if (keys.length === 0) {
    throw new Error(`no usable signature validation key found at ${uri}`);
  }
  return keys;
}

/** Client to download and cache the public keys published at a JSON Web Key Set endpoint */
class JwksClient {
  uri: string;
  /** time in milliseconds downloaded keys are used before refreshing them */
  cacheMaxAge: number;
  keys: KeyEntry[];
  /** time of the last successful download (Date.now()) */
  lastSuccess: number;
  /** time of the last download attempt (Date.now()) */
  lastRequest: number;
  lastRequestFailed: boolean;
  pendingRequest: Promise<void> | null;

  /** @param uri url of the JWKS endpoint
   *  @param cacheMaxAge time in seconds downloaded keys are used before refreshing them
   */
  constructor(uri: string, cacheMaxAge: number) {
    this.uri = uri;
    this.cacheMaxAge = (cacheMaxAge > 0 ? cacheMaxAge : 0) * 1000;
    this.keys = [];
    this.lastSuccess = 0;
    this.lastRequest = 0;
    this.lastRequestFailed = false;
    this.pendingRequest = null;
  }

  /** Get the cached public key with the given key id.
   *  Tokens without key id can only be resolved if the key set contains a single key.
   *
   *  @param kid key id to search for
   */
  findKey(kid?: string | null): crypto.KeyObject | null {
    if (kid) {
      const entry = this.keys.find((item) => item.kid === kid);
      return entry ? entry.key : null;
    }
    return this.keys.length === 1 ? (this.keys[0]?.key ?? null) : null;
  }

  /** Download the key set from the JWKS endpoint, running requests are reused */
  refresh(): Promise<void> {
    if (!this.pendingRequest) {
      this.lastRequest = Date.now();
      this.pendingRequest = fetchJson(this.uri)
        .then((jwks) => {
          this.keys = parseJwks(jwks, this.uri);
          this.lastSuccess = Date.now();
          this.lastRequestFailed = false;
          this.pendingRequest = null;
        })
        .catch((err: unknown) => {
          this.pendingRequest = null;
          this.lastRequestFailed = true;
          throw new Error(`Cannot load JSON Web Key Set - ${errorMessage(err)}`, { cause: err });
        });
    }
    return this.pendingRequest;
  }

  /** Get the public key with the given key id, downloading the key set if needed
   *
   *  @param kid key id from the token header, may be empty
   */
  getSigningKey(kid?: string | null): Promise<crypto.KeyObject> {
    const cachedKey = this.findKey(kid);
    if (cachedKey && Date.now() - this.lastSuccess < this.cacheMaxAge) {
      return Promise.resolve(cachedKey);
    }
    // cached key is outdated and the last download a few seconds ago failed: keep using the cached
    // key instead of trying again (and waiting for the timeout) on every login while the endpoint
    // is unreachable
    if (
      cachedKey &&
      this.lastRequestFailed &&
      !this.pendingRequest &&
      Date.now() - this.lastRequest < JWKS_MIN_REFRESH_INTERVAL
    ) {
      return Promise.resolve(cachedKey);
    }
    if (!cachedKey && !this.pendingRequest && Date.now() - this.lastRequest < JWKS_MIN_REFRESH_INTERVAL) {
      return Promise.reject(
        new Error(`unknown key id "${kid || ''}" and key set of ${this.uri} refreshed some seconds ago already`),
      );
    }
    return this.refresh().then(
      () => {
        const key = this.findKey(kid);
        if (!key) throw new Error(`no key with id "${kid || ''}" found at ${this.uri}`);
        return key;
      },
      (err: unknown) => {
        // keep on working with outdated keys as long as possible if endpoint is not reachable
        if (cachedKey) {
          console.warn(`${errorMessage(err)} - using cached key`);
          return cachedKey;
        }
        throw err;
      },
    );
  }
}

/** Load a public key either given as PEM encoded string or as name of a file containing it
 *
 *  @param keyOrFilename PEM encoded public key or name of a file with the key inside
 */
function loadPublicKey(keyOrFilename: string): crypto.KeyObject {
  const pem = /^\s*-----BEGIN /.test(keyOrFilename) ? keyOrFilename : fs.readFileSync(keyOrFilename, 'utf8');
  return crypto.createPublicKey(pem);
}

/** Resolve the key to validate the signature of an external SSO JSON Web Token with.
 *  Parameters and behaviour of this function match the "getKey" callback supported by the
 *  jsonwebtoken module and it can be used as "secretOrPublicKey" param of jwt.verify().
 *
 *  @param header decoded header of the token to validate
 *  @param callback called with the key to use or an error
 */
function ssoKeyResolver(header: JwtHeader | undefined, callback: SigningKeyCallback): void {
  Promise.resolve()
    .then(function (): Promise<crypto.KeyObject> | crypto.KeyObject | string {
      const jwksUri = config.get<string>('sso.jwksUri');
      if (jwksUri) {
        if (!jwksClient) {
          // checked on startup already, repeated here to never download keys via an unsafe url
          const uriError = checkJwksUri(jwksUri, config.get<boolean>('sso.jwksAllowInsecureHttp'));
          if (uriError) throw new Error(`Config key "sso.jwksUri" - ${uriError}`);
          jwksClient = new JwksClient(jwksUri, config.get<number>('sso.jwksCacheMaxAge'));
        }
        return jwksClient.getSigningKey(header ? header.kid : null);
      }
      const jwtPublicKey = config.get<string>('sso.jwtPublicKey');
      if (jwtPublicKey) {
        if (!staticPublicKey) staticPublicKey = loadPublicKey(jwtPublicKey);
        return staticPublicKey;
      }
      return config.get<string>('sso.jwtSharedSecret');
    })
    .then(
      (key) => callback(null, key),
      (err: unknown) => callback(err instanceof Error ? err : new Error(String(err))),
    );
}

/** Drop all cached keys, needed for unit tests changing the configuration at runtime */
function resetKeyCache(): void {
  jwksClient = null;
  staticPublicKey = null;
}

export { JwksClient, checkJwksUri, loadPublicKey, ssoKeyResolver, resetKeyCache };
