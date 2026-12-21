# Security Considerations

Some points to check for a secure usage of this image.
Some of these are more general, some are relevant only using redis commander
as container (marked with "Docker" below but relevant for Kubernetes and similiar too)

### Use Authentication for Web-Access

per Default Redis Commander does not active HTTP authentication - everyone being able
to access the web frontend can do whatever he likes to your redis databases configure
(read: DELETE all keys or modify as he likes)

Redis Commander does not has a full blown user manangement, only basic support for
authentication. No external user store like LDAP or similiar is possible.
(If such feature is required please create an issue to discuss implementation before posting a Pull Request)

#### a) HTTP Basic authentication

One user account (username/password) can be configured to protect the web page.
This account has full rights on the database (as much as redis server allows).

- command line: `--http-user <username>` and `--http-pass <password>`
- environment variables: `HTTP_USER` and `HTTP_PASSWORD` or `HTTP_PASSWORD_HASH`
- config file: `server.httpAuth.username` and `server.httpAuth.password` or `server.httpAuth.passwordHash`
  Booth values must be given (username and either password or password hash)

the passwords can be given as the content of files too for the docker container. Just set the env vars
`HTTP_PASSWORD_FILE` or `HTTP_PASSWORD_HASH_FILE` to the name of the files containing the passwords/hash.

#### b) SSO login via JSON Web Token (JWT)

Alternative authentication of different users can be transfered to other web apps
which generate a JSON web token (see RFC ) that is given when calling redis commander.
The url to call for this SSO feature is `https://<ip>:<port>/sso` with the JWT token send as parameter `access_token`
either via HTTP GET or HTTP POST:

example: `HTTP GET https://<ip>:<port>/sso?access_token=dfgfdg.token...`

`/sso` passes the token on to the web client in the fragment of the url (`/#sso_token=...`), which browsers do not
send to servers and which is not logged. The web client removes it from the url at once and signs in with it
(`POST /api/v3/auth/sso`), where the token is validated. Each token is accepted once. A token that is refused shows
its reason above the sign-in with username and password.

The parameters to validate the jwt are configured in the config file below the
`sso` config object. Tokens signed with a shared secret (HS256, HS384, HS512) as well as tokens
signed with a private key (RS256, PS256, ES256, ...) are supported. For the latter the public key
is either configured directly or downloaded from the JSON Web Key Set (JWKS) endpoint of the
identity provider. Exactly one of these three key sources must be configured:

- `sso.jwtSharedSecret` - the shared secret used to sign the token
- `sso.jwtPublicKey` - PEM encoded public key or the name of a file containing it
- `sso.jwksUri` - url of the JWKS endpoint the public keys are downloaded from

Alternative configuration can be done via environment variables: `SSO_ENABLED`,
`SSO_JWT_SECRET`, `SSO_JWT_PUBLIC_KEY`, `SSO_JWKS_URI`, `SSO_JWKS_CACHE_MAX_AGE`, `SSO_JWKS_ALLOW_INSECURE_HTTP`,
`SSO_JWT_ALGORITHMS`, `SSO_ISSUER`, `SSO_AUDIENCE`, `SSO_SUBJECT`.

**Important:** using a public key or a JWKS endpoint the list of allowed signature algorithms
(`sso.jwtAlgorithms`, default `HS256, HS384, HS512`) must be set to the asymmetric algorithms
used by the identity provider - e.g. `SSO_JWT_ALGORITHMS=RS256`. HMAC algorithms are rejected
on startup in this case as the public key is known to everybody and could be used as shared
secret to sign own tokens otherwise.

The JWKS endpoint must be reached via https, plain http is only accepted for `localhost` or with
`SSO_JWKS_ALLOW_INSECURE_HTTP=true` - otherwise the keys could be replaced on the network path
to sign forged tokens.

The public key may be mounted into the container as a file (with restrictive permissions on it)
and referenced by name, e.g. `SSO_JWT_PUBLIC_KEY=/run/secrets/sso-public-key.pem`.

SSO JWT login must be enabled explicitly within the configuration and all values to check the
token validity for should be set. SSO JWT login is disabled as default.

SSO JWT login can be used alone or together with the HTTP Basic authentication above: enabling it
requires a sign-in even without `HTTP_USER` and `HTTP_PASSWORD`. Without them the sign-in with
username and password is refused and the web client asks to sign in through the identity provider.
All configuration details can be found at [configuration.md](configuration.md).

### Cross-site requests (CSRF) and framing

Redis Commander rejects requests changing data that are sent by web pages of other sites, e.g. a page
visited in the same browser posting a form to `http://localhost:8081/apiv2/exec`. Without this check
any web page could run Redis commands on a Redis Commander without authentication. The session tokens
of the authentication are never sent automatically by the browser (no cookies), which protects
authenticated instances in addition.

Other sites cannot show Redis Commander in a frame (clickjacking), only Redis Commander itself.
Set `server.frameAncestors` (`FRAME_ANCESTORS`) to allow other origins, e.g. a dashboard embedding it.
See [configuration.md](configuration.md#43-security-headers-and-cross-origin-requests) for the headers set.

### DNS rebinding

A web page of another site can change the address of its own host name to the address of Redis Commander
(DNS rebinding), e.g. `127.0.0.1` or an address in the internal network. Its requests count as same-origin
then and pass the cross-site check above; without http auth such a page could read data and run commands.
Set `server.allowedHosts` (`ALLOWED_HOSTS`) to the host names Redis Commander is opened with, all other
host names are rejected. This is recommended for every setup without http auth. IP addresses and
`localhost` are always allowed: a page of another site can only make the browser send its own host name.
See [configuration.md](configuration.md#43-security-headers-and-cross-origin-requests).

### Use TLS

Redis commander does not support TLS encryption out-of-the box. To add TLS encryption
a reverse proxy like NGinx, Apache, Traefik or similiar with working HTTPS setup must
be put in front of Redis Commander to handle the HTTP encryption.
Only if used from localhost alone TLS encryption may be dropped.

### Use Read-Only Mode if possible

The default setup of Redis Commander allows read-write access to the redis databases.
With a confg switch it is possible to start redis-commander in read-only mode and disallow
all redis commands that do modify data.

Configuration parameters:

- command line: `--read-only`
- environment variable: `READ_ONLY`
- config file: `redis.readOnly`

If read-only as well as read-write access via Redis Commander is needed
it is possible to start two instances of this app, one normal and ane with read-only mode
enabled.

Technical info how this is implemented:

- After database connect the `command` command is issued to the server and the list returned
  is parsed for read-only commands that will be allowed (see redis doc: https://redis.io/commands/command).
  Due to this redis servers with custom plugins should work as expected too.
- If `command` execution failes a hard-coded whitelist of commands allowed is used
  (file `packages/server/lib/redisCommands/redisCore.js` all lists starting with `_readCmds...`)

### Remove all Package Manager (Docker)

Whenever the image is final and no modifications during container runtime to install or update
software are needed (should be the case!) all package managers can be removed final step of the
container image build.

For production usage this image should be build by yourself and stored in a trusted registry.
For the build the docker build-arg `REMOVE_APK=1` should be set - this deletes all package
managers (apk, npm, yarn) at the end of the build before finalizing the image.

The image published on Dockerhub does not remove package manager to allow others
to create new iages based on this one (`REMOVE_APK=0`).

### Do not run image as root (Docker)

Current image is build to run as a unprivileged user and not as root.

### Set passwords as secrets (Docker)

Do not set passwords (http auth, redis server, ...) as normal command line parameter (even if supported)
but either use custom config files with correct file protection modes or set them
as Kubernetes Secrets / Docker Secrets.

An alternative is mounting files (with restrictive permissions on them) into the container which
where the passwords is stored in. The name o f the files can be set via docker image environment variables
`HTTP_PASSWORD_FILE`, `HTTP_PASSWORD_HASH_FILE`, `REDIS_PASSWORD_FILE` and `SENTINEL_PASSWORD_FILE`.
