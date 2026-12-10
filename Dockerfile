# ---- build: type check with tsc, build the server with esbuild and the web client with Vite -----
# the output is JavaScript for every platform: runs once on the platform of the build machine
FROM --platform=$BUILDPLATFORM alpine:3.24 AS build

WORKDIR /src
RUN apk add --no-cache nodejs npm
# all dependencies of the workspace (tsc is a dev dependency of the root), no install scripts needed
# (they would only compile the optional native bcrypt)
COPY package.json package-lock.json tsconfig.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/client/package.json packages/client/
RUN npm ci --ignore-scripts -s
COPY packages/shared/ packages/shared/
COPY packages/server/ packages/server/
COPY packages/client/ packages/client/
RUN npm run build:server -w packages/server -s \
  && find packages/server/build \( -name '*.map' -o -name '*.tsbuildinfo' \) -delete \
  && npm run build -w packages/client -s

# ---- runtime image ------------------------------------------------------------------------------
FROM alpine:3.24

WORKDIR /redis-commander

# optional build arg to let the hardening process remove all package manager (apk, npm, yarn) too to not allow
# installation of packages anymore, default: do not remove "apk" to allow others to use this as a base image
# for own images
ARG REMOVE_APK=0

ENV SERVICE_USER=redis
ENV HOME=/redis-commander
ENV NODE_ENV=production
# node-config instance: config files "*-docker.json" (e.g. local-production-docker.json of the Helm chart) are loaded
# by every process of the container, the app started by the entrypoint and the healthcheck
# (the empty config/default-docker.json created below keeps node-config from warning that no file matches it)
ENV NODE_APP_INSTANCE=docker

# the files of the npm package of the server (packages/server) at /redis-commander:
# /redis-commander/{bin,build,client,config}, with the docker scripts in /redis-commander/docker
COPY packages/server/package.json ./
COPY packages/server/bin/ ./bin/
COPY packages/server/config/ ./config/
COPY --from=build /src/packages/server/build/ ./build/
# the web client, served at {urlPrefix}/ (lib/ui.ts)
COPY --from=build /src/packages/client/dist/ ./client/
COPY docker/ ./docker/
# npm workspace files to install the exact dependency versions of package-lock.json
COPY package.json package-lock.json /tmp/workspace/
COPY packages/server/package.json /tmp/workspace/packages/server/

# for Openshift compatibility set project config dir itself group root and make it group writeable
RUN  apk update \
  && apk upgrade \
  && apk add --no-cache ca-certificates dumb-init sed jq moreutils nodejs npm yarn icu-libs icu-data-en \
  && update-ca-certificates \
  && echo -e "\n---- Create runtime user and fix file access rights ----------" \
  && adduser "${SERVICE_USER}" -h "${HOME}" -G root -S -u 10000 \
  && echo '{}' > "${HOME}/config/default-docker.json" \
  && chown -R root:root "${HOME}" \
  && chown -R "${SERVICE_USER}" "${HOME}/config" \
  && chmod g+w "${HOME}/config" \
  && chmod ug+r,o-rwx "${HOME}"/config/*.json \
  && echo -e "\n---- Check config file syntax --------------------------------" \
  && for i in "${HOME}"/config/*.json; do echo "checking config file $i"; cat "$i" | jq empty; ret=$?; if [ $ret -ne 0 ]; then exit $ret; fi; done \
  && echo -e "\n---- Installing app ------------------------------------------" \
  && cd /tmp/workspace \
  && npm ci --omit=dev --workspace packages/server -s \
  && if [ -d packages/server/node_modules ]; then echo "dependencies not hoisted to the workspace root, see Dockerfile" >&2; exit 1; fi \
  && rm -f node_modules/redis-commander node_modules/.bin/redis-commander \
  && mv node_modules "${HOME}/node_modules" \
  && cd "${HOME}" \
  && echo -e "\n---- Cleanup and hardening -----------------------------------" \
  && "${HOME}/docker/harden.sh" \
  && rm -rf /tmp/* /root/.??* /root/cache /var/cache/apk/*

USER 10000

HEALTHCHECK --interval=1m --timeout=2s --start-period=30s --start-interval=2s CMD ["/redis-commander/bin/healthcheck.js"]

ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["/redis-commander/docker/entrypoint.sh"]

EXPOSE 8081
