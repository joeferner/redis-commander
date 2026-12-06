#!/bin/bash
# Checks a redis commander release installed with the Helm chart in the current kubectl context:
#   1. the deployment is rolled out and the healthcheck of the image passes
#   2. all redis connections of redis commander are connected
#   3. "helm test" (templates/tests) succeeds
# Used by the install-chart job of .github/workflows/chart-test.yml.
#
#   .github/chart-install-check.sh <release name>
set -euo pipefail

RELEASE="$1"
DEPLOYMENT="deployment/${RELEASE}-redis-commander"

# retries a command for up to 60 seconds
retry() {
  for i in $(seq 1 30); do
    if "$@"; then return 0; fi
    echo "attempt ${i} failed, retrying..."
    sleep 2
  done
  return 1
}

kubectl rollout status "${DEPLOYMENT}" --timeout=180s
# the pod of the current rollout: pods of the previous one may still be terminating after an upgrade
POD="pod/$(kubectl get pods --selector "app.kubernetes.io/instance=${RELEASE},app.kubernetes.io/name=redis-commander" \
  --output go-template='{{range .items}}{{if not .metadata.deletionTimestamp}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}' |
  head -1)"
echo "checking ${POD}"

echo "healthcheck"
retry kubectl exec "${POD}" -- /redis-commander/bin/healthcheck.js

echo "redis connections"
retry kubectl exec "${POD}" -- node -e '
fetch("http://127.0.0.1:8081/apiv2/server/info")
  .then((res) => res.json())
  .then(({ data }) => {
    for (const s of data) console.log(`${s.label} ${s.host}:${s.port} ${s.disabled ? s.error : "connected"}`);
    process.exit(data.length > 0 && data.every((s) => !s.disabled) ? 0 : 1);
  })
  .catch((err) => {
    console.error(err.message);
    process.exit(1);
  });'

helm test "${RELEASE}" --logs
