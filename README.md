# Redis Commander

Redis web management tool written in node.js

![GUI image](./docs/GUI_EXAMPLE.png)

# Install and Run

```bash
$ npm install -g redis-commander
$ redis-commander
```

Installation via `yarn` is currently not supported. Please use `npm` as package manager.

Or run Redis Commander as Docker image `ghcr.io/joeferner/redis-commander` ~~rediscommander/redis-commander~~ (instructions see below).

Multi-Arch images built are available at `ghcr.io/joeferner/redis-commander:latest` (the latest release; the tag
`master` has the current state of the `master` branch).
(https://github.com/joeferner/redis-commander/pkgs/container/redis-commander)

_Remark: new version are not published to Dockerhub right now._

# Features

Web-UI to display and edit data within multiple different Redis servers.
It can connect to Redis standalone server, Sentinel based setups and Redis Cluster.

It has support for the following data types to view, add, update and delete data:

- Strings
- Lists
- Sets
- Sorted Set
- Streams (Basic support based on HFXBus project from https://github.com/exocet-engineering/hfx-bus, only view/add/delete data)
- ReJSON documents (Basic support, only for viewing values of ReJSON type keys)

# Usage

```
$ redis-commander --help
Options:
  --version                            Show version number                                                                                      [boolean]
  --redis-port                         The port to find redis on.                                                                                [number]
  --redis-host                         The host to find redis on.                                                                                [string]
  --redis-socket                       The unix-socket to find redis on.                                                                         [string]
  --redis-username                     The redis username.                                                                                       [string]
  --redis-password                     The redis password.                                                                                       [string]
  --redis-db                           The redis database.                                                                                       [number]
  --redis-optional                     Set to true if no permanent auto-reconnect shall be done if server is down.             [boolean] [default: false]
  --sentinel-port                      The port to find sentinel on.                                                                             [number]
  --sentinel-host                      The host to find sentinel on.                                                                             [string]
  --sentinels                          Comma separated list of sentinels with host:port.                                                         [string]
  --sentinel-name                      The sentinel group name to use.                                                                           [string]
  --sentinel-username                  The sentinel username to use.                                                                             [string]
  --sentinel-password                  The sentinel password to use.                                                                             [string]
  --clusters                           Comma separated list of redis cluster server with host:port.                                              [string]
  --is-cluster                         Flag to use parameter from redis-host and redis-port as Redis cluster member            [boolean] [default: false]
  --cluster-no-tls-validation          Flag to disable tls host name validation within cluster setups (needed for AWS)         [boolean] [default: false]
  --redis-tls                          Use TLS for connection to redis server. Required for TLS connections.                   [boolean] [default: false]
  --redis-tls-ca-cert                  Use PEM-style CA certificate key for connection to redis server. Requires "redis-tls=true"                [string]
  --redis-tls-ca-cert-file             File path to PEM-style CA certificate key for connection to redis server. Requires "redis-tls=true", Overrides
                                       "redis-tls-ca-cert" if set too.                                                                           [string]
  --redis-tls-cert                     Use PEM-style public key for connection to redis server. Requires "redis-tls=true"                        [string]
  --redis-tls-cert-file                File path to PEM-style public key for connection to redis server. Requires "redis-tls=true", Overrides
                                       "redis-tls-cert" if set too.                                                                              [string]
  --redis-tls-key                      Use PEM-style private key for connection to redis server. Requires "redis-tls=true"                       [string]
  --redis-tls-key-file                 File path PEM-style private key for connection to redis server. Requires "redis-tls=true", Overrides
                                       "redis-tls-key" if set too.                                                                               [string]
  --redis-tls-server-name              Server name to confirm client connection. Server name for the SNI (Server Name Indication) TLS extension. Requires
                                       "redis-tls=true"                                                                                          [string]
  --sentinel-tls                       Enable TLS for sentinel mode. If no special "sentinel-tls-*" option is defined the redis TLS settings are
                                       reused ("redis-tls-*"). Required for TLS sentinel connections.                          [boolean] [default: false]
  --sentinel-tls-ca-cert               Use PEM-style CA certificate key for connection to sentinel. Requires "sentinel-tls=true"                 [string]
  --sentinel-tls-ca-cert-file          File path to PEM-style CA certificate key for connection to sentinel. Requires "sentinel-tls=true", Overrides
                                       "sentinel-tls-ca-cert" if set too.                                                                        [string]
  --sentinel-tls-cert                  Use PEM-style public key for connection to sentinel. Requires "sentinel-tls=true"                         [string]
  --sentinel-tls-cert-file             File path to PEM-style public key for connection to sentinel. Requires "sentinel-tls=true", Overrides
                                       "sentinel-tls-cert" if set too.                                                                           [string]
  --sentinel-tls-key                   Use PEM-style private key for connection to sentinel. Requires "sentinel-tls=true"                        [string]
  --sentinel-tls-key-file              File path to PEM-style private key for connection to sentinel. Requires "sentinel-tls=true", Overrides
                                       "sentinel-tls-key" if set too.                                                                            [string]
  --sentinel-tls-server-name           Server name to confirm client connection. Server name for the SNI (Server Name Indication) TLS extension. Requires
                                       "sentinel-tls=true"                                                                                       [string]
  --insecure-certificate               Disable certificate check for all certificates (Redis, Sentinel, Cluster). Should not be used in
                                       production!                                                                            [boolean] [Standard: false]
  --noload, --nl                       Do not load connections from config.                                                                     [boolean]
  --clear-config, --cc                 Clear configuration file.                                                                                [boolean]
  --migrate-config                     Migrate old configuration file in $HOME to new style.                                                    [boolean]
  --test                               Test final configuration (file, env-vars, command line).                                                 [boolean]
  --open                               Open web-browser with Redis-Commander.                                                  [boolean] [default: false]
  --redis-label                        The label to display for the connection.                                               [string] [default: "local"]
  --read-only                          Start app in read-only mode.                                                            [boolean] [default: false]
  --http-auth-username, --http-u       The http authorisation username.                                                        [string] [default: "test"]
  --http-auth-password, --http-p       The http authorisation password.                                                            [string] [default: ""]
  --http-auth-password-hash, --http-h  The http authorisation password hash.                                                       [string] [default: ""]
  --address                            The address to run the server on.                                                    [string] [default: "0.0.0.0"]
  --port                               The port to run the server on.                                                            [number] [default: 8081]
  --url-prefix                         The url prefix to respond on.                                                               [string] [default: ""]
  --trust-proxy                        App is run behind proxy (enable Express "trust proxy").                                 [boolean] [default: false]
  --max-hash-field-size                The max number of bytes for a hash field before you must click to view it.                   [number] [default: 0]
  --nosave, --ns                       Do not save new connections to config file.                                             [boolean] [default: false]
  --no-log-data                        Do not log data values from redis store.                                                [boolean] [default: false]
  --folding-char, --fc                 Character to fold keys at for tree view.                                                   [string] [default: ":"]
  --root-pattern, --rp                 Default root pattern for redis keys.                                                       [string] [default: "*"]
  --use-scan, --sc                     Use SCAN instead of KEYS.                                                                [boolean] [default: true]
  --scan-count                         The size of each separate scan.                                                            [number] [default: 200]
  -h, -?, --help                       Show help                                                                                                [boolean]
```

The connection can be established either via direct connection to redis server or indirect
via a sentinel instance. Most of this command line parameters map onto configuration params read from
the config file - see [docs/configuration.md](docs/configuration.md) and [docs/connections.md](docs/connections.md).

## REST API

The REST API (v3) is built with [covenix](https://github.com/joeferner/covenix). Its OpenAPI document is
served at `/api/v3/openapi.json` and the API docs, listing all endpoints, at `/api/docs` (both below
`server.urlPrefix` if set). With http auth configured, sign in with `POST /api/v3/auth/signin` and send the
returned `bearerToken` as `Authorization: Bearer <token>` (or in the header set by `server.httpAuthHeaderName`);
it is valid for 60 seconds, renew it with `POST /api/v3/auth/token`.

The legacy routes `/apiv1` and `/apiv2`, and the JSON routes the old web UI used (`/connections`, `/login`,
`/config`, `/logout`, `/tools/export`, `/tools/import`, the sign-in at `server.signinPath`) are deprecated: they
answer with a `Deprecation` header (RFC 9745) and a `Link` to the API docs. They will be removed in a later major
version. Use the API v3 instead.

## Configuration

Redis Commander can be configured by configuration files, environment variables or using command line
parameters. The different types of config values overwrite each other, only the last (most important)
value is used.

For configuration files the `node-config` module (https://github.com/lorenwest/node-config) is used, with default to json syntax.

The order of precedence for all configuration values (from least to most important) is:

- Configuration files

  `default.json` - this file contains all default values and SHOULD NOT be changed

  `local.json` - optional file, all local overwrites for values inside default.json should be placed here as well
  as a list of redis connections to use at startup

  `local-<NODE_ENV>.json` - Do not add anything else than connections to this file! Redis Commander will overwrite this whenever a
  connection is added or removed via user interface. The connections given by env vars (`REDIS_HOSTS`, `REDIS_HOST`, ...)
  or command line parameters (`--redis-host`, ...) are not saved there: they are kept in memory only and created again
  on every start, so their passwords are not written to disk.
  This file overwrites all connections defined inside `local.json`

  There are some more possible files available to use - please check the node-config Wiki
  for a complete list of all possible file names (https://github.com/lorenwest/node-config/wiki/Configuration-Files)

- Environment variables - the full list of env vars possible (except the docker specific ones)
  can be got from the file `config/custom-environment-variables.json` together with their mapping
  to the respective configuration key.

- Command line parameters - Overwrites everything

To check the final configuration created from files, env-vars set and command line param overwrites
start redis commander with additional param "--test". All invalid configuration keys will be listed
in the output. The config test does not check if hostnames or ip addresses can be resolved.

More information can be found in the documentation at [docs/configuration.md](docs/configuration.md)
and [docs/connections.md](docs/connections.md).

_Remark: Errors on image startup with "permission denied" on config files might be caused due to
wrong runtime users running the image. "docker compose" in recent versions does not pick up the
user defined inside the Dockerfile and uses some other user, therefor it should be explicit set inside
the docker-compose.yml file as shown in the example file._

## Environment Variables

These environment variables can be used starting Redis Commander as normal
application or inside docker container (defined inside file `config/custom-environment-variables.json`)
and at [docs/configuration.md](docs/configuration.md):

```
HTTP_USER
HTTP_PASSWORD
HTTP_PASSWORD_HASH
ADDRESS
PORT
READ_ONLY
URL_PREFIX
SIGNIN_PATH
ROOT_PATTERN
NOSAVE
NO_LOG_DATA
FOLDING_CHAR
VIEW_JSON_DEFAULT
USE_SCAN
SCAN_COUNT
FLUSH_ON_IMPORT
REDIS_CONNECTION_NAME
REDIS_LABEL
CLIENT_MAX_BODY_SIZE
BINARY_AS_HEX
SSO_ENABLED
SSO_JWT_SECRET
SSO_JWT_PUBLIC_KEY
SSO_JWKS_URI
SSO_JWKS_CACHE_MAX_AGE
SSO_JWKS_ALLOW_INSECURE_HTTP
SSO_JWT_ALGORITHMS
SSO_ISSUER
SSO_AUDIENCE
SSO_SUBJECT
```

## Additional Docker Environment Variables

All environment variables listed at "Environment Variables" can be used running image
with Docker. The following additional environment variables are available too (defined inside
docker startup script):

```
HTTP_PASSWORD_FILE
HTTP_PASSWORD_HASH_FILE
REDIS_PORT
REDIS_HOST
REDIS_SOCKET
REDIS_USERNAME
REDIS_PASSWORD
REDIS_PASSWORD_FILE
REDIS_TLS
REDIS_TLS_CA_CERT
REDIS_TLS_CA_CERT_FILE
REDIS_TLS_CERT
REDIS_TLS_CERT_FILE
REDIS_TLS_KEY
REDIS_TLS_KEY_FILE
REDIS_TLS_SERVER_NAME
REDIS_DB
REDIS_HOSTS
REDIS_OPTIONAL
SENTINEL_PORT
SENTINEL_HOST
SENTINEL_NAME
SENTINEL_USERNAME
SENTINEL_PASSWORD
SENTINEL_PASSWORD_FILE
SENTINEL_TLS
SENTINEL_TLS_CA_CERT
SENTINEL_TLS_CA_CERT_FILE
SENTINEL_TLS_CERT
SENTINEL_TLS_CERT_FILE
SENTINEL_TLS_KEY
SENTINEL_TLS_KEY_FILE
SENTINEL_TLS_SERVER_NAME
SENTINELS
K8S_SIGTERM
RUNTIME_CONFIG_DIR
CLUSTERS
IS_CLUSTER
CLUSTER_NO_TLS_VALIDATION
```

A (partial) description for the mapping onto the cli params and into the config files can be found
at the [docs/connections.md](docs/connections.md) file.

The `K8S_SIGTERM` variable (default "0") can be set to "1" to work around kubernetes specifics
to allow pod replacement with zero downtime. More information on how kubernetes handles termination of old pods and the
setup of new ones can be found within the thread [https://github.com/kubernetes/contrib/issues/1140#issuecomment-290836405]

The container can run with a read-only root filesystem (e.g. `docker run --read-only --tmpfs /tmp ...`).
If the config directory is not writable, the config files are copied on every start to a writable
directory, `/tmp/redis-commander/config` by default or the one set with `RUNTIME_CONFIG_DIR`, and used from there.
Ensure `/tmp` (or the directory set via `RUNTIME_CONFIG_DIR`) is mounted writable (for example as tmpfs/emptyDir).

Hosts can be optionally specified with a comma separated string by setting the `REDIS_HOSTS` environment variable.

After running the container, `redis-commander` will be available at [localhost:8081](http://localhost:8081).

### Using TLS secured connections

Booth connections to the Redis server itself as well as to the Redis Sentinels (if used)
can be configured to require TLS encryption. With the simples use case just set
the environment vars `REDIS_TLS=1` and (if sentinels are used) `SENTINEL_TLS=1`
to enable TLS without further checks and special configurations.

The corresponding command line parameters (starting Redis Commander locally without docker)
are

`--redis-tls --sentinel-tls`

More complex use cases are documented in the [docs/connections.md](docs/connections.md) file
at "Configure TLS Support".

### Valid host strings (used for REDIS_HOSTS)

the `REDIS_HOSTS` environment variable is a comma separated list of host definitions,
where each host should follow one of these templates:

`hostname`

`label:hostname`

`label:hostname:port`

`label:hostname:port:dbIndex`

`label:hostname:port:dbIndex:password`

The connections of `REDIS_HOSTS` are kept in memory only, they are not written to a config file. An invalid port or
dbIndex stops Redis Commander with an error.

Connection strings defined with `REDIS_HOSTS` variable do not support TLS connections.
If remote redis server needs TLS write all connections into a config file instead
of using `REDIS_HOSTS` (see [docs/connections.md](docs/connections.md) at the end
within the more complex examples).

This environment variable `REDIS_HOSTS` does not support IPv6 addresses. It supports IPv4 or hostnames only due to ':'
used as separator within IPv6 addresses and this fields here.

### With docker-compose

```yml
version: '3'
services:
  redis:
    container_name: redis
    hostname: redis
    image: redis

  redis-commander:
    container_name: redis-commander
    hostname: redis-commander
    image: ghcr.io/joeferner/redis-commander:latest
    restart: always
    environment:
      - REDIS_HOSTS=local:redis:6379
    ports:
      - '8081:8081'
    user: redis
```

Attention - later version of compose do not honor the "USER" directive from the Dockerfile anymore,
user must be set explicit. Otherwise, "permission denied" errors are shown on startup.

### Without docker-compose

#### Simplest

If you're running redis on `localhost:6379`, this is all you need to get started.

```bash
docker run --rm --name redis-commander -d -p 8081:8081 \
  ghcr.io/joeferner/redis-commander:latest
```

#### Specify single host

```bash
docker run --rm --name redis-commander -d -p 8081:8081 \
  --env REDIS_HOSTS=10.10.20.30 \
  ghcr.io/joeferner/redis-commander:latest
```

#### Specify multiple hosts with labels

```bash
docker run --rm --name redis-commander -d -p 8081:8081 \
  --env REDIS_HOSTS=local:localhost:6379,myredis:10.10.20.30 \
  ghcr.io/joeferner/redis-commander:latest
```

## Kubernetes

An example deployment can be found at [k8s/redis-commander/deployment.yaml](k8s/redis-commander/deployment.yaml).

If you already have a cluster running with `redis` in the default namespace, deploy `redis-commander` with `kubectl apply -f k8s/redis-commander`. If you don't have `redis` running yet, you can deploy a simple pod with `kubectl apply -f k8s/redis`.

Alternatively, you can add a container to a deployment's spec like this:

```
containers:
- name: redis-commander
  image: ghcr.io/joeferner/redis-commander
  env:
  - name: REDIS_HOSTS
    value: instance1:redis:6379
  ports:
  - name: redis-commander
    containerPort: 8081
```

known issues with Kubernetes:

- using REDIS_HOSTS works only with a password-less redis db. You must specify REDIS_HOST on a password
  protected redis db
- using REDIS_HOSTS does not work with IPv6 addresses. For connections to IPv6 addresses either use `REDIS_HOST` and `REDIS_PORT`
  env var or a custom `config/local.json` configuration file mounted into the redis container.

## Helm chart

You can install the application on any Kubernetes cluster using Helm. The chart is published with
every release and deploys the image of the same version.

From the OCI registry on ghcr.io (Helm 3.8 or newer):

```sh
helm -n myspace install redis-web-ui oci://ghcr.io/joeferner/charts/redis-commander
```

Or from the helm repository:

```sh
helm repo add redis-commander https://joeferner.github.io/redis-commander/
helm -n myspace install redis-web-ui redis-commander/redis-commander
```

Add `--version <version>` to install a specific release. To install the chart from a git checkout
of this repository (deploys the `latest` image):

```sh
helm -n myspace install redis-web-ui ./k8s/helm-chart/redis-commander
```

More [Documentation](k8s/helm-chart/README.md) about this Helm chart and its values.

## OpenShift V3

To use the stock Node.js image builder do the following.

1. Open Catalog and select the Node.js template
1. Specify the name of the application and the URL to the [redis-command github repository](https://github.com/joeferner/redis-commander.git)
1. Click the `advanced options` link
1. (optional) specify the hostname for the route - _if one is not specified it will be generated_
1. In the Deployment Configuration section
   - Add `REDIS_HOST` environment variable whose value is the name of the redis service - e.g., `redis`
   - Add `REDIS_PORT` environment variable whose value is the port exposed of the redis service - e.g., `6379`
   - Add value from secret generated by the [redis template](https://github.com/sclorg/redis-container/blob/master/examples/redis-persistent-template.json):
     - name: `REDIS_PASSWORD`
     - resource: `redis`
     - key: `database-password`
1. (optional) specify a label such as `appl=redis-commander-dev1`
   - _this label will be applied on all objects created allowing for easy deletion later via:_
   ```bash
   oc delete all --selector appl=redis-commander-dev1
   ```

## Dev Container

1. Open project in VSCode dev container
1. Start Redis with Docker Compose (only the `redis` service, with port 6379 published):
   ```bash
   docker compose run -d --rm --name redis-dev -p 6379:6379 redis
   ```
1. Run `npm ci`, then start the app in dev mode:
   ```bash
   npm run dev -- --redis-host 172.17.0.1
   ```
   The dev container uses the host's Docker daemon, so Redis is not on `localhost` inside the
   container; `172.17.0.1` is the default Docker bridge gateway. When running outside the dev
   container, use `npm run dev` (defaults to `localhost:6379`).
1. Click on http://127.0.0.1:8081 in the terminal (the current UI)
1. For the new web client (work in progress) start the Vite dev server in a second terminal and open
   http://localhost:5173:
   ```bash
   npm run dev:client
   ```
1. Stop Redis when done with `docker stop redis-dev`

The repository is an npm workspace. The published npm package `redis-commander` is
`packages/server` (server, the current web UI in `web/`, config and the server tests); the root holds
the shared tooling (ESLint, Prettier, Playwright, TypeScript), the e2e tests, Docker and Helm files
and the docs. `packages/shared` (TypeScript) holds code for both the server and the web client; it
may only use the JavaScript standard library, no Node.js or browser APIs. `packages/client` is the new
web client (React, TypeScript, [Vite](https://vite.dev)), work in progress on the `ui-refactor` branch; it
talks to the server only through the API v3: components use the [TanStack Query](https://tanstack.com/query)
hooks of `src/api/api.hooks.gen.ts` on the client of `src/api/api.gen.ts`, both generated from the controllers
(`npm run build:server -w packages/server && npm run generate:client`, CI checks they are up to date). Run all
`npm` commands from the root, they run the scripts of the packages. `npm run build` type checks with
`npx tsc -b` (and builds `packages/shared` to its `dist/`), builds the server with esbuild to
`packages/server/build/`, and builds the web client to `packages/client/dist/`. `packages/shared` is not published to npm:
the server build contains it as `build/shared/index.js`, the files in `build/lib/` keep the structure
of `lib/`. The server is still JavaScript until its files are converted to TypeScript. The npm
package and the Docker image contain the build, not the source; the commands in
`packages/server/bin/` are small launchers of the build, so run `npm run build` before starting them
from the repository. `npm test` and `npm run test:e2e` build first.

In dev mode (`tsx watch`, runs the source in `packages/server/lib/` and `packages/shared/src/`
without a build) the server restarts automatically when its files, the files of `packages/shared` or
the files in `config/` change (except the `local*.json` files the app writes itself). It serves the web client
from `packages/client/dist/` (run `npm run build -w packages/client` after changes), or use the Vite dev server
below.

The Vite dev server of the web client (`npm run dev:client`, http://localhost:5173) needs the server
started with `npm run dev`. Vite reloads the page on changes and forwards the `/api` requests to the
server on port 8081; set `REDIS_COMMANDER_URL` (e.g. `REDIS_COMMANDER_URL=http://localhost:8082 npm run
dev:client`) for a server elsewhere. The proxy gives the requests of the page the server as `Origin`, so the
cross-origin check of the server lets them through also when the dev server is opened by an address other than
localhost.

The web client is built on these libraries; use them instead of adding others for the same purpose:

- [Mantine](https://mantine.dev) (`@mantine/core`, `@mantine/hooks`) for all components (layout, dialogs,
  forms, notifications), themed in `src/theme.ts`. It styles with CSS modules, with no styling at runtime;
  the color scheme follows the operating system, so take colors from the theme, not fixed values.
- [TanStack Virtual](https://tanstack.com/virtual) for long lists: the key tree (our own tree component:
  each folder is loaded lazily and in pages, which tree libraries handle badly), long values and the hex view.
- [react-json-view-lite](https://github.com/AnyRoad/react-json-view-lite) for the collapsible tree view of
  JSON values.
- [CodeMirror 6](https://codemirror.net) (`@uiw/react-codemirror`, `@codemirror/lang-json`) for the text
  view and the editors of values and for the CLI input (history, autocomplete of the commands). It renders
  only the visible lines, so large values stay fast. Monaco and xterm.js are too heavy for this.

Run the tests with `npm test`: the [vitest](https://vitest.dev) tests of `packages/shared`
(`test/`, type checked by `tsc -b` too), of the web client (`packages/client/src/**/*.test.{ts,tsx}`; the component
tests render the app in jsdom against a fake server, see `src/test/renderApp.tsx`) and of the
server (`packages/server/test/`). The integration tests of the server start the app as a separate process on a free
port and need Redis (the one started above): they use database 15 and flush it before each test.
In the dev container run `REDIS_TEST_HOST=172.17.0.1 npm test`. Set `REDIS_TEST_HOST`,
`REDIS_TEST_PORT` and `REDIS_TEST_DB` to use another server or database; the tests refuse to flush
a database that contains keys they did not create. `npm run coverage` runs them with
[c8](https://github.com/bcoe/c8) and writes a coverage report of the server code to `packages/server/coverage/`
(open its `index.html`); CI adds it to the summary of the test job.

The end-to-end tests in `e2e/` drive the web client (`packages/client`) in Chromium with
[Playwright](https://playwright.dev), against the same Redis database. They find elements by their role and
accessible name, as a user sees them. Install the browser once with
`npx playwright install --with-deps chromium`, then run `npm run test:e2e` (in the dev container
`REDIS_TEST_HOST=172.17.0.1 npm run test:e2e`). Failed tests keep a trace in `test-results/`, open it
with `npx playwright show-trace <path to trace.zip>`; in CI the report is attached to the workflow run.

Before committing, run `npm run lint` and `npm run format` (Prettier); CI checks both. ESLint
checks TypeScript files with the strict type-checked rules of [typescript-eslint](https://typescript-eslint.io);
warnings fail the lint too. The dev
container formats files on save. To hide the bulk reformatting commit from `git blame`, run
`git config blame.ignoreRevsFile .git-blame-ignore-revs` once.

## Helper Scripts

### Generate BCrypted password hash

Redis commander allows setting either a plain text password for http authentication or a "bcrypt"
password hash.
To generate a hashed password the script `bin/bcrypt-password.js` (in the installed package, `packages/server/bin/` in the repository) can be used. The parameter "-p" to set password should be given.

Usage example:

```shell script
$ git clone https://github.com/joeferner/redis-commander.git
$ cd redis-commander/bin
$ node bcrypt-password.js -p myplainpass
$2b$10BQPbC8dlxeEqB/nXOkyjr.tlafGZ28J3ug8sWIMRoeq5LSVOXpl3W
```

This generated hash can be set inside the config file as "server.httpAuth.passwordHash", as env var "HTTP_PASSWORD_HASH"
or on the command line as `--http-auth-password-hash`.
Running inside docker image a file containing this password hash can be set via env var
`HTTP_PASSWORD_HASH_FILE`

## Build images based on this one

To use this images as a base image for other images you need to call "apk update" inside your Dockerfile
before adding other apk packages with "apk add foo". Afterwards, to reduce your image size, you may
remove all temporary apk configs too again as this Dockerfile does.
