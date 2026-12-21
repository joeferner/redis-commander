# Redis-Commander CHANGELOG

## Next Version

## Version 1.0.2

#### Security
* SSO sign-in without username and password (`SSO_ENABLED` without `HTTP_USER` and `HTTP_PASSWORD`/`HTTP_PASSWORD_HASH`) left the http auth disabled: all routes were open without sign-in and every SSO token was accepted (GHSA-ffqj-cp2f-gx9w, affects 0.7.0 to 1.0.1). SSO alone now requires the sign-in; the sign-in with username and password is refused if none is configured, and the web client asks to sign in through the identity provider instead

## Version 1.0.1

#### Bugfixes
* read-only mode with servers that do not list their commands (`COMMAND` fails, e.g. denied by an ACL or renamed): the built-in list of read-only commands now checks subcommands and no longer allows commands that change data, the connection or the server, or that read the server's configuration (`CONFIG GET`, `DEBUG OBJECT`); a warning is logged when read-only mode uses this list

## Version 1.0.0
The new web UI (React) and the REST API v3, released as 1.0.0-beta.1: upgrading from 0.12, read the upgrade notes of [1.0.0-beta.1](https://github.com/joeferner/redis-commander/blob/master/CHANGELOG.md#version-100-beta1) too. The old web UI is removed; the legacy routes `/apiv1` and `/apiv2` are deprecated and will be removed in a later major version.

#### Upgrade notes
* connections given by env vars (`REDIS_HOSTS`, `REDIS_HOST`, `REDIS_PASSWORD`, ...) or command line parameters (`--redis-host`, `--redis-password`, ...) are kept in memory only and no longer saved to `local-<NODE_ENV>.json` (#602): they are created again on every start. A connection given only once on the command line is no longer remembered for later starts without it; add it in the UI or a config file instead. Copies saved by older versions are removed from the file at the next start

#### Enhancements
* jsonwebtoken 9.0.2 → 9.0.3 (jws 3 → 4), used to check the tokens of the SSO sign-in

#### Bugfixes
* passwords of connections given by env vars or command line parameters were written to disk: the Docker entrypoint wrote the connections of `REDIS_HOSTS` into `local-production.json`, and Redis Commander saved the connection of the command line and, on every change in the UI, all connections into it (#602); `REDIS_HOSTS` is read by Redis Commander itself now
* adding a connection in the UI failed with 500 (`The "path" argument must be of type string`) without the env var `NODE_CONFIG_DIR`, e.g. in the Docker image with a writable config directory or with the npm package: the connections are saved to `./config` then, as node-config reads them from there
* Docker image and Helm chart: the config files `*-docker.json` are loaded, e.g. the connections of the Helm chart's `connections.local_production_json` (`local-production-docker.json`), which were ignored; the image sets `NODE_APP_INSTANCE=docker` for the app and the healthcheck (#565)
* Helm chart: the liveness probe requested `/favicon.png`, which the new UI no longer has, so Kubernetes kept restarting the pod; it requests `/healthcheck` now
* a connection to another database than 0 of a server that reports cluster mode (e.g. Dragonfly with `--cluster_mode=emulated`) is no longer switched to a cluster connection, which only has database 0: all such connections showed database 0 (#606)

## Version 1.0.0-beta.1
#### Upgrade notes
* Docker: the `latest` image tag moves only with releases, not with prereleases such as this one; images of the `master` branch are tagged `master` instead of `latest`
* the old web UI is removed, with its pages `/tools/forms/export` and `/tools/forms/import` and the static files it loaded (`/scripts/...`, `/jstree/...`, ...); the new web UI is at the same url
* the SSO sign-in at `/sso` redirects to the web client instead of rendering a page; identity providers keep calling `/sso` with `access_token` as before
* `/healthcheck` answers `ok` from a route instead of a static file, at the same url

#### Enhancements
* start of the REST API v3 built with covenix: OpenAPI document at `/api/v3/openapi.json`, API docs (Scalar) at `/api/docs`, errors as RFC 9457 Problem Details
* API v3 sign-in: auth status, sign-in with username and password or an SSO token, renewal of the session token (`/api/v3/auth`); the session token is sent as `Bearer` token, read-only mode answers write requests with 403
* API v3 connections: list, add, detect the databases of a server, remove (`/api/v3/connections`)
* API v3 UI settings (`/api/v3/config`); the auth status tells the header to send the session token in
* API v3 server info by section with the keys of Redis, cluster nodes (`/api/v3/servers`) and the commands for the CLI autocomplete (`/api/v3/commands`)
* API v3 keys (`/api/v3/keys`): key tree per prefix (paged), search, type/TTL/size, create with a value of any type, rename, TTL, delete, delete a branch; key names and values may be any bytes (base64)
* API v3 values of string and JSON keys (`/api/v3/strings`, `/api/v3/json`): read and replace, the time to live is kept
* API v3 values of list, set and sorted set keys (`/api/v3/lists`, `/api/v3/sets`, `/api/v3/zsets`): read in parts (by index, sets by cursor), add, replace and remove elements; removing a list element by index no longer also removes elements holding the fixed marker value the legacy API used
* API v3 values of hash and stream keys (`/api/v3/hashes`, `/api/v3/streams`): read in parts (hashes by cursor, streams by entry id), values of `ui.maxHashFieldSize` bytes or more left out and read one at a time, add, change and remove hash fields, add and remove stream entries
* API v3 CLI (`POST /api/v3/exec`): runs a command line, the reply of Redis as a tree (strings, binary as base64, integers, nil, errors, arrays); an error reply of Redis is a reply, read-only mode answers write commands with 403
* API v3 export as a file download (`GET /api/v3/export`, with http auth a browser sends the single use token in the query parameter `token`) and import of an uploaded file of Redis commands (`POST /api/v3/import`, at most `server.clientMaxBodySize`)
* typed client of the API v3 generated from its controllers (`npm run generate:client`, `packages/client/src/api/api.gen.ts`): types and zod validators of all requests and responses; CI fails if the committed client is out of date
* new web UI (React, TypeScript) replaces the old one (jQuery, Bootstrap 2, jstree, EJS): key tree with lazy loading, value views and editors of every type (JSON tree, hex view, "Decode as" gzip/deflate/brotli/base64/hex), key actions, CLI with history and completion of command and key names, import and export, server info; `/ui/` (where it was previewed) redirects to it
* the SSO sign-in (`/sso`) passes the token of the identity provider to the web client in the url fragment, which signs in with `POST /api/v3/auth/sso`
* the Content-Security-Policy no longer allows inline scripts and `eval`
* `redis.flushOnImport` and `ui.locked` are used by the new UI (`GET /api/v3/config`)
* deprecated: `/apiv1`, `/apiv2` and the JSON routes of the old UI (`/connections`, `/login`, `/config`, `/logout`, `/tools/export`, `/tools/import`, the sign-in at `server.signinPath`), replaced by the API v3; they answer with a `Deprecation` header (RFC 9745) and a `Link` to the API docs, and will be removed in a later major version

## Version 0.12.0
#### Upgrade notes
* Express 5: apps embedding redis-commander (`require("redis-commander")`) get an Express 5 app; query strings are parsed with the simple parser (`a[b]=1` is no longer an object)
* node-config 5: config files named after `NODE_ENV` must start with it or follow the documented names (`local-<NODE_ENV>.json`, `<NODE_ENV>-<NODE_APP_INSTANCE>.json`, ...), a file like `preprod.json` is no longer loaded for `NODE_ENV=prod`; YAML config files need the `yaml` package installed instead of `js-yaml`
* bcryptjs 3: `bin/bcrypt-password.js` writes `$2b$` hashes; existing `$2a$` hashes keep working
* other sites can no longer show Redis Commander in a frame: set `server.frameAncestors` (`FRAME_ANCESTORS`) to allow them, e.g. `"'self' https://dashboard.example.com"`
* requests changing data (POST, PUT, PATCH, DELETE) sent by web pages of other origins are rejected with 403; scripts and curl are not affected

#### Enhancements
* new config `server.allowedHosts` (`ALLOWED_HOSTS`): rejects requests with other host names in the `Host` header, protects against DNS rebinding; recommended without http auth, default: all host names allowed as before
* security headers on all responses: `Content-Security-Policy` (as strict as the current UI allows), `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy`
* the info of all servers (`/apiv2/server/info`) lists the connections in their order, no longer in the order their servers answered
* an old style config file (`~/.redis-commander`) that cannot be read at startup is reported in the log instead of being ignored silently
* the server code uses async/await instead of callbacks, the `async` dependency is removed
* Express 4 → 5, the `body-parser` dependency is removed (built into Express 5)
* a server port already in use is reported with a short error message and exit code 1 instead of an uncaught exception
* ioredis 5 → 6: the connections keep using RESP2 (ioredis 6 defaults to RESP3), idle connections send TCP keep-alive probes after 30 seconds
* config 3 → 5, yargs 17 → 18, bcryptjs 2 → 3, inflection 1 → 3; the unused `dateformat` dependency is removed (its script was loaded by the page but never called)
* releases: the GitHub Release has the SBOM of the npm package attached (`redis-commander-<version>.cdx.json`, CycloneDX, runtime dependencies only), the Docker images have SBOM and provenance attestations; `sbom.json` is no longer committed
* helm chart checks in CI: Helm 4, chart-testing 3.15, helm-docs 1.15, `kubeconform` instead of `kubeval` for Kubernetes 1.34 to 1.37 (`npm run helm-test`), the chart is installed on kind clusters with a Redis and checked (healthcheck, Redis connection, `helm test`); the published chart of a release is pulled from the OCI registry and the helm repo and checked; the chart is published with Helm 4

#### Bugfixes
* any web page visited could change data of a Redis Commander without http auth (e.g. run commands with a form posted to `/apiv2/exec`): requests changing data from other origins are rejected now (CSRF)
* helm chart: the HorizontalPodAutoscaler had the CPU target twice and an empty memory target with `autoscaling.targetMemoryUtilizationPercentage`
* helm chart: a Service named `redis` in the namespace added a second connection without password (Kubernetes service env var `REDIS_PORT=tcp://...`), the pod has `enableServiceLinks: false` now

## Version 0.11.0
#### Upgrade notes
* the code is ES modules now (`"type": "module"`): `require("redis-commander")` needs Node.js 22.12 or newer and returns the module, the app function is its `default` export
* pm2: the config file in the repository is renamed from `ecosystem.config.js` to `ecosystem.config.cjs`
* the npm package and the Docker image contain the built server in `build/` instead of `lib/`; `bin/redis-commander.js`, `bin/healthcheck.js` and `bin/bcrypt-password.js` stay at their paths, `require("redis-commander")` loads `build/lib/app.js`

#### Enhancements
* Docker image: built in two stages, the server is compiled in the first one; the image contains only the files of the app (`bin`, `build`, `config`, `web`, the Docker scripts and the production dependencies), no longer the source, docs, tests and other repository files; `bin`, `config` and `web` keep their paths
* the server is written in TypeScript now (built with esbuild into `build/`)

#### Bugfixes
* web CLI: a backslash at the end of a command added the text "undefined" to the last argument
* http auth sign-in: text typed into the password field while the sign-in dialog was still fading in landed in the username field
* dialogs to add or edit keys and values (add key, rename key, list/set/zset/hash/stream entries): text typed into a field while the dialog was still fading in landed in its first field
* `--redis-port tcp://host:port` works again: Kubernetes sets `REDIS_PORT` to this form for a service named `redis` (passed on by the Docker entrypoint), the start failed with "invalid redis-port" since the switch to yargs
* `--sentinel-tls --insecure-certificate` without `--redis-tls` crashed at startup
* adding a sentinel connection without a sentinel group name crashed when it was compared with the existing connections; the default group is used now
* saving a hash key without field name, or a stream entry without timestamp or field, answers 400 instead of throwing an error in the server
* errors during sign-in, SSO sign-in and the session token check answer with an error instead of leaving the request without an answer; errors when closing a connection on logout or reconnecting an optional connection are logged instead of being unhandled
* lists of sentinels and cluster nodes (`--sentinels`, `--clusters`, config) are sorted by host, then port; the sort mixed up hosts and ports before
* `--migrate-config`: if the existing local config file could not be read, the "migration aborted" error was printed twice

## Version 0.10.0
#### Upgrade notes
* Node.js 22 or newer is required
* import accepts only commands that write data (`SET`, `RPUSH`, `SADD`, `ZADD`, `HSET`, `XADD`, `JSON.SET`, `RESTOREB64`, ...), other lines are reported as errors
* export: the key prefix is a plain prefix, `*` and `?` are no longer glob patterns
* `dump-base64` exports of older versions wrote TTLs in seconds, keys with a TTL imported from them expire 1000 times earlier
* `sso.jwksUri` must use https (http only for localhost or with `sso.jwksAllowInsecureHttp`)
* the process exits with code 0 on SIGTERM and SIGINT (before 143 and 130)

#### Bugfixes
* http auth: session tokens signed in the same second were equal, so a single use token (used for export downloads and imports) could already count as used if another user or browser tab signed in at the same time; each token now has a unique id
* add new connection: fix server crash on an invalid database index (e.g. "abc"), it was also saved to the config file; database index and port are now checked and saved as numbers
* add new connection: a connection added in the UI was disconnected for good on its first error after the login (e.g. Redis restart), now it reconnects like the connections from the config file
* add new connection: stop reconnecting after a failed login (wrong host, port or password), before the client kept trying every second in the background
* add new connection: fix TLS server name (SNI) taken from the sentinel field instead of the Redis field
* add new connection: when adding several databases found by "detect databases", wait for all logins before reloading the page
* remove connection: return 404 instead of 500 with an HTML stack trace for an unknown connection
* import: fix server crash on lines that could not be parsed, e.g. a value containing a command name like `SET k "RESET me"`; import errors are now reported per line and the other lines are still imported
* import: fix import of `dump-base64` exports (`RESTOREB64` lines), nothing was imported before
* export as redis commands: lists were written as one element joined with commas, quotes and backslashes in keys and values were not escaped, and a stream key made the whole export fail; binary keys and values are written as `\xHH` escapes
* export and import no longer open a new Redis connection each time that was never closed
* export `dump-base64`: write the TTL in milliseconds as `RESTORE` expects, before seconds were written (keys of older exports expire 1000 times earlier)
* `/apiv2/exec` and `/apiv1/exec` return 400 instead of 500 if the command is missing or empty
* web CLI: pressing Enter on an empty line no longer leaves the console without a prompt
* reading cluster nodes from a server that is not a cluster crashed the server process, now returns an error message
* key tree: an error reading the size of one key no longer stops loading the branch
* fix error message when removing a connection fails
* fix config key "sso.subject" overwriting the expected token audience instead of the expected subject
* fix server crash and lost member when editing a set or sorted set member without a new value; all list, set, sorted set, hash and stream member routes now answer 400 for missing fields
* editing a sorted set member with an invalid score no longer deletes the member (and likewise for sets: the new member is added before the old one is removed)
* fix server crash when decoding a key that does not exist (`POST /apiv2/key/...?action=decode`), now returns 404
* fix server crash when creating a key without `stringValue`, now returns 400
* key tree: answer with an error if listing the keys fails (e.g. missing SCAN permission), before the request never got an answer
* fix connection id "R:undefined:undefined:undefined" of the default connection to localhost:6379 used if no connection is configured
* sentinel and cluster connections: resolve host names to IPv6 addresses too (e.g. on IPv6-only networks like Fly.io), before only plain connections did, #532
* fix XSS via crafted `data-target`/`href` selectors in the bundled Bootstrap alert, carousel, collapse, dropdown, modal and tab plugins, #612
* Docker healthcheck: wait 30s after container start before failing, checking every 2s during that time, #603

#### Enhancements
* exit with code 0 on SIGTERM and SIGINT (e.g. `docker stop`, Ctrl+C) after closing the Redis connections
* export and import: replace the library node-redis-dump2 with an own implementation; the export as redis commands also writes streams (`XADD`), ReJSON keys (`JSON.SET`), TTLs (`PEXPIRE`) and keys of other module types (`RESTOREB64`); the import reads the arguments like redis-cli and accepts `SET`, `RPUSH`, `RPUSHX`, `LPUSH`, `LPUSHX`, `LSET`, `LTRIM`, `SADD`, `ZADD`, `HSET`, `XADD`, `JSON.SET`, `EXPIRE`, `PEXPIRE`, `RESTORE` and `RESTOREB64`
* export: the key prefix is a plain prefix, glob characters like `*` and `?` are no longer patterns; the JSON export also writes streams and ReJSON keys and is named `.json`
* document reverse proxy setup for nginx that keeps keys with special characters in the URL intact, #393
* require Node.js 22 or newer (`engines.node`), matching the versions tested in CI; the Docker image uses Node.js 24
* validate SSO JWT signed with a private key (RS256, PS256, ES256, ...), the public key is either
  configured directly (`sso.jwtPublicKey`) or downloaded from the JWKS endpoint of the identity
  provider (`sso.jwksUri`)
* reject HMAC algorithms at startup if a public key is used to validate SSO JWT signatures
* allow setting the list of allowed SSO JWT algorithms via env var `SSO_JWT_ALGORITHMS`
* `sso.jwksUri` must use https (http only for localhost or with `sso.jwksAllowInsecureHttp`)
* add optional Redis username (ACL user, e.g. AWS ElastiCache Valkey) to the web UI form for adding a new connection, #599
* Docker image supports a read-only root filesystem: config files are copied to `/tmp/redis-commander/config`
  (or `RUNTIME_CONFIG_DIR`) if the config directory is not writable, #599
* helm chart: mount an emptyDir at `/tmp` if `securityContext.readOnlyRootFilesystem` is true
* helm chart is published with every release, versioned like the app and deploying the image of the same version:
  `oci://ghcr.io/joeferner/charts/redis-commander` and helm repo `https://joeferner.github.io/redis-commander/`, #447 #573

## Version 0.9.2
#### Bugfixes
* update base image to Alpine@3.24 and Node.js@24 (Alpine 3.21 is end-of-life)
* update express from 4.21.2 to 4.22.3 (fix GHSA for body-parser, path-to-regexp, qs and proxy-addr)
* update body-parser from 1.20.3 to 1.20.9 (fix qs DoS vulnerabilities)
* update transitive dependencies via `npm audit fix` (incl. underscore, fix GHSA-qpx9-hpmf-5gmw)
* replace browserify and uglify-js with esbuild to build the browser bundle, now `web/static/scripts/vendor.js` (removes vulnerable crypto-browserify/elliptic dev dependencies)
* update dev-dependency mocha from 11 to 12 (fix diff and serialize-javascript advisories)
* replace dev-dependency nyc with c8 and mocha-junit-reporter with mocha's built-in xunit reporter

#### Enhancements
* releases are published by GitHub Actions: Docker images on ghcr.io, npm package with provenance, and GitHub Releases (see docs/releasing.md)
* Docker images are published to ghcr.io only, the Docker Hub image `rediscommander/redis-commander` is no longer updated
* npm package only contains the files needed at runtime (231 kB instead of 444 kB)
* add `npm run dev` to restart the server on code changes during development

## Version 0.9.1
#### Bugfixes
* fix bug with docker variables used by REPLACE_CONFIG_ENV containing some special characters
* update express from 4.21.1 to 4.21.2 (fix CVE-2024-52798)
* update cross-spawn from 7.0.3 to 7.0.6 (fix CVE-2024-21538)  
* update base image to Alpine@3.21 and Node.js@22 
* update bcrypt from 5.2.1 to 6.0.0 (fix SNYK-JS-INFLIGHT-6095116 for production image)
* update elliptic from 6.6.0 to 6.6.1 (fix SNYK-JS-ELLIPTIC-8720086)
* update @babel/helpers from 7.26.7 to 7.26.10 (fix CVE-2025-27789)
* update tarfs from 2.1.2 to 2.1.3 (fix CVE-2025-48)
* update pbkdf2 from 3.1.2 to 3.1.3 (fix CVE-2025-6545, CVE-2025-6547)
* update brace-expansion from 1.1.11 to 1.1.12 (fix CVE-2025-5889)

#### Enhancements
* update ioredis from 5.4.1 to 5.5.0
* update chai from 4.5.0 to 5.2.1
* update mocha from 11.1.0 to 11.7.1

## Version 0.9.0
#### Bugfixes
* update jsonwebtoken from 8.5.1 to 9.0.0 (fix CVE-2022-23529, CVE-2022-23541, CVE-2022-23539, CVE-2022-23540)
* update json5 from 2.2.1 to 2.2.3 (fix CVE-2022-46175)
* update cmdparser from 0.0.3 to 0.1.0 (fix CVE-2021-43138), #517
* partial update of semver to 7.5.4 (fix CVE-2022-2588)
* update @babel/traverse from 7.22.5 to 7.23.3 (fix CVE-2023-45133) 
* update browserify-sign from 4.2.1 to 4.2.2 (fix CVE-2023-46234)
* update elliptic from 6.5.4 to 6.6.0 (fix CVE-2024-42459, CVE-2024-42460, CVE-2024-42461, CVE-2024-48948)
* update cookie from 0.6.0 to 0.7.1 (fix CVE-2024-47764)

#### Enhancements
* allow using IPv6 addresses for Redis connection definitions. (except REDIS_HOSTS env var, here no IPv6 allowed, use host names instead) 
* allow setting a custom HTTP header name used for the JWT session authentication token
* add option to overwrite global folding character per connection
* add Sentinel TLS connections and improved configuration and env var handling for TLS secured connections, #514 
* add Redis Cluster support, #160 #216 #527
* allow defining additional commands as safe for read-only mode, defaulting to "info" and "select", #542
* update base image to alpine@3.17 using NodeJS 18.x now, #511
* update helm chart autoscaling apis for newer K8s versions, #520
* update helm chart to allow setting ingressClassName for newer K8s versions, #494
* update UI for better visibility on how to close redis commands modal, #456
* update ioredis from 4.28.5 to 5.4.1
* update dependencies yargs@17.7.2, ejs@3.1.10, jstree@3.3.17, config@3.3.12, body-parser@1.20.3
* update "@cyclonedx/cyclonedx-npm"@1.19.3
* improve password login check and prevent timing attacks on username check

## Version 0.8.1
#### Bugfixes
* fix text not copied when in json view mode
* fix display of big integer and float numbers in json view, #479
* update to alpine:3.16 as base image, #495
* update shell-quote from 1.7.2 to 1.7.3 (fix CVE-2021-42740)
#### Enhancements
* display ReJSON data as formatted json with support for big numbers and floats, #478
* add editing ReJSON data, #452
* update dependencies to fix security vulnerabilities in ansi-regex@5.0.1, filelist@1.0.4, minimatch@3.1.2, shell-quote@1.7.3
* update dependencies express@4.18.2, body-parser@1.20.1, ejs@3.1.8, async@3.2.4, clipboard@2.0.11, yargs@17.6.0, inflection@1.13.4. config@3.3.8
* improve documentation, #498 #500 #506
* add software bill of material in CycloneDX format

## Version 0.8.0
#### Bugfixes
#### Enhancements
* update dependencies to fix security vulnerabilities in minimist, json-viewer, async, config, clipboard
* make url path of signin route configurable (config file and env var), #467
* add redis username and sentinel username support, #476
* update helm chart to allow setting redis username
* fix json display of big numbers not fitting into javascript "number" type, #400

## Version 0.7.3
#### Bugfixes
#### Enhancements
* minimum node version supported 12.x
* update ejs from 2.7.4 to 3.1.6
* update dependencies to fix vulnerabilities in async, tar, yargs, async, ejs, cached-path-relative
* add new import/export function with redis DUMP command and base64 encoded content to work around problems with
* update base image to Alpine 3.15 with NodeJS 16

## Version 0.7.2
#### Bugfixes
#### Enhancements
* update dependencies to fix vulnerabilities in async, tar, yargs, async, ejs, cached-path-relative
* update documentation regarding command line params and environment variables
* update kubernetes examples for seccomp/apparmor profile and not mounting service account token
* update helm chart for service accounts and account token mount
  multi-line redis values or some special data types and binary values

## Version 0.7.2
#### Bugfixes
#### Enhancements
* check for jwt token algorithms used to reject "none" algorithm 
* update dependencies to fix vulnerabilities in elliptic and some other
* add helper script to generated bcrypt password hash and allow setting http auth password hash from file inside docker, #434
* update base image to alpine:3.12
* switch from node-redis-dump to node-redis-dump2 and remove now obsolete docker build patch

## Version 0.7.1
#### Bugfixes
* update handling of big numbers displayed as json formatted values. For big numbers wrong values may be shown, #400 
* increase width of cli input to use full width available, #404 
* fix problem not setting sentinel password from command line, #416
* fix missing quotes for keys with a backslash, #421
* fix possible bug comparing sentinel connections
* block "monitor" at cli to not block redis connections, #424
* fix bug showing additional white spaces in edit hash popup, #426
* fix bug wih config validation for boolean values
* validate urlPrefix config param given for correct use of slashes (start+trailing), #419

#### Enhancements
* Adding maxHashFieldSize config to limit the size of hash fields, #409 (chrisregnier)
* set user in Dockerfile as numeric value to allow Kubernetes to enforce non-root user
* update Kubernetes examples with security settings for Redis Commander
* add config examples for starting Redis Commander with SystemD or PM2, #158
* allow flagging redis connection as optional, if true no permanant auto-reconnect is tried if server is down, reconnection done on request only, #230
* add basic helm chart for k8s installation, based on PR by @aabdennour, #412
* allow partial export of redis data
* add function to rename existing keys, #378
* update dependencies to fix vulnerabilities in multiple packages
* better handle special chars and spaces inside env vars given to docker container

## Version 0.7.0
#### Bugfixes
* fix error on Windows on getting package installation path, #388
* fix wrong connection info data shown on import and export page (sentinel and sockets)

#### Enhancements
* update dependencies to fix vulnerabilities in multiple packages
* change deprecated package "optimist" to "yargs" to fix prototype pollution in dependent minimist package
* add new route /sso to login with signed Json Web Token from external apps with a PSK

#### Breaking Change
* Base image changed from end-of-life Node-8 to pure Alpine 3.11, booth package managers (npm and yarn)
  are available but installed as system package now under different path (`/usr/bin`).
  This change is relevant only when this image is used as base image for other container.
     
## Version 0.6.7
#### Bugfixes
* do not display content of passwords read from env var or file on docker startup, #372
* fix display errors on early display of import/export page
* dependency updates for security fixes (elliptic) and change runtime umask to 027
* fix problem with sentinel connections without explict group name given, #381
* fix problem not showing all nodes after refresh (menu entry), #382

#### Enhancements
* add new docker env vars to load passwords from file (REDIS_PASSWORD_FILE, SENTINEL_PASSWORD_FILE), #364
* add docker image HEALTHCHECK command
* add basic support to display redis string values as hex values, #140
* add basic support to display ReJSON type data, #371
* switch library to display json objects from "json-tree" to "jquery.json-viewer", #375
* add config value and env var to display valid json data as default as formatted json tree object (VIEW_JSON_DEFAULT), #375  
* add config value and env var to disable display of strings as hexadecimal binary data (BINARY_AS_HEX), #376
* add basic validation to redis connection params given via command line and config files, #377
* allow docker image security scanner to work even if apk related files are removed
* add json formatted view to List, Set and SortedSet elements too

## Version 0.6.6
#### Bugfixes
* fix display bug for keys starting with configured foldingchar, #355
* fix bug where cli params do not overwrite other config params, #354
* fix handling of some special chars inside env vars at docker startup script
* disable MULTI command via redis cli to prevent crashes, #358
* fix double html encoding of key data, #362

#### Enhancements
* dependencies updated to fix security problems
* add valid url on startup to access redis commander via browser
* improve console log message for redis connection errors
* add dialog for auto-detection of used redis databases, #121
* change api content-type of methods to "application/json" and move arrays returned down into json object "data" property

## Version 0.6.5
#### Bugfixes
* fix display of keys having multiple consecutive folding chars, #342
* fix connection id handling for node >= 10.x, #270
* fix setting initial ui.locked, cliOpen and height from config file

#### Enhancements
* add redis stream support (display, add, delete), thanks to Adrian Oanca and vflopes
* fix redis sentinel connection handling and make it configurable via config file too
* allow configuration of max allowed request body size via env var or config file, #352
* add json view to hash sets
* improve logging if run behind http reverse proxy like nginx, add config setting and env var, #348
* some ui improvements
* some dependencies updated to fix security problems
* improve documentation

## Version 0.6.4
#### Bugfixes
* fix redis connections via unix sockets, #270
* build redis server command list dynamically to allow usage of all new redis commands via cli (read-write and read-only mode), #210
#### Enhancements
* some ui improvements
* some dependencies updated to fix security problems

## Version 0.6.3
