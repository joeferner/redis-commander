FROM alpine:3.24

WORKDIR /redis-commander

# optional build arg to let the hardening process remove all package manager (apk, npm, yarn) too to not allow
# installation of packages anymore, default: do not remove "apk" to allow others to use this as a base image
# for own images
ARG REMOVE_APK=0

ENV SERVICE_USER=redis
ENV HOME=/redis-commander
ENV NODE_ENV=production

# the npm package of the server (packages/server) is installed at /redis-commander, the runtime
# layout stays /redis-commander/{bin,lib,config,web} with the docker scripts in /redis-commander/docker
COPY packages/server/ ./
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
