#!/bin/bash
# Checks a published Helm chart release as users get it: pulls the chart from the OCI registry and from the
# helm repo on gh-pages, then checks version, appVersion and image tag of both and renders them.
# Used by .github/workflows/helm-publish.yml after publishing, runs locally too (needs helm):
#
#   .github/chart-release-check.sh 0.11.0 ghcr.io/joeferner/charts https://joeferner.github.io/redis-commander/
set -euo pipefail

VERSION="$1"
OCI_REGISTRY="$2"
REPO_URL="$3"
CHART_NAME="${CHART_NAME:-redis-commander}"

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "${WORK_DIR}"' EXIT
mkdir "${WORK_DIR}/oci" "${WORK_DIR}/repo"
export HELM_REPOSITORY_CONFIG="${WORK_DIR}/repositories.yaml"
export HELM_REPOSITORY_CACHE="${WORK_DIR}/repository-cache"

echo "::group::helm pull oci://${OCI_REGISTRY}/${CHART_NAME} --version ${VERSION}"
helm pull "oci://${OCI_REGISTRY}/${CHART_NAME}" --version "${VERSION}" --destination "${WORK_DIR}/oci"
echo "::endgroup::"

echo "::group::helm repo add ${REPO_URL}, helm pull ${CHART_NAME} --version ${VERSION}"
helm repo add release-check "${REPO_URL}"
# GitHub Pages needs a few minutes to deploy the index.yaml committed by the publish job
for i in $(seq 1 20); do
  helm repo update release-check
  if helm pull "release-check/${CHART_NAME}" --version "${VERSION}" --destination "${WORK_DIR}/repo"; then break; fi
  if [[ "${i}" == 20 ]]; then
    echo "::error::chart ${CHART_NAME} ${VERSION} not found in the helm repo ${REPO_URL}"
    exit 1
  fi
  echo "not in the index yet, retrying in 30s..."
  sleep 30
done
echo "::endgroup::"

for CHART in "${WORK_DIR}/oci/${CHART_NAME}-${VERSION}.tgz" "${WORK_DIR}/repo/${CHART_NAME}-${VERSION}.tgz"; do
  SOURCE="$(basename "$(dirname "${CHART}")")"
  echo "::group::check chart from ${SOURCE}"
  helm show chart "${CHART}" > "${WORK_DIR}/Chart.yaml"
  cat "${WORK_DIR}/Chart.yaml"
  for FIELD in version appVersion; do
    VALUE="$(sed -n "s/^${FIELD}: //p" "${WORK_DIR}/Chart.yaml")"
    if [[ "${VALUE}" != "${VERSION}" ]]; then
      echo "::error::chart from ${SOURCE}: ${FIELD} is ${VALUE}, expected ${VERSION}"
      exit 1
    fi
  done
  helm lint "${CHART}"
  IMAGE="$(helm template redis-commander "${CHART}" | sed -n 's/^ *image: *"\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' | head -1)"
  echo "image: ${IMAGE}"
  if [[ "${IMAGE}" != *":${VERSION}" ]]; then
    echo "::error::chart from ${SOURCE}: image ${IMAGE} is not the image of version ${VERSION}"
    exit 1
  fi
  echo "::endgroup::"
done

# both sources serve the same chart
if ! cmp -s "${WORK_DIR}/oci/${CHART_NAME}-${VERSION}.tgz" "${WORK_DIR}/repo/${CHART_NAME}-${VERSION}.tgz"; then
  echo "::warning::the charts from the OCI registry and the helm repo differ"
fi
echo "chart ${CHART_NAME} ${VERSION} ok"
