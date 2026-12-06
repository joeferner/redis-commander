#!/bin/bash
# Checks that the README.md of the Helm chart is generated from README.md.gotmpl and values.yaml by helm-docs.
# Run it locally to update the README after changes to values.yaml (needs curl).
set -euo pipefail

HELM_DOCS_VERSION="1.15.1"

BIN_DIR="$(mktemp -d)"
trap 'rm -rf "${BIN_DIR}"' EXIT
curl --silent --show-error --fail --location \
  "https://github.com/norwoodj/helm-docs/releases/download/v${HELM_DOCS_VERSION}/helm-docs_${HELM_DOCS_VERSION}_Linux_x86_64.tar.gz" |
  tar -xz -C "${BIN_DIR}" helm-docs

cd "$(git rev-parse --show-toplevel)"
"${BIN_DIR}/helm-docs" --chart-search-root k8s/helm-chart
git diff --exit-code -- k8s/helm-chart
