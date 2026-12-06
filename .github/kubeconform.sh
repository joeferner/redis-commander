#!/bin/bash
# Validates the rendered Helm chart against the Kubernetes API schemas with kubeconform, for each Kubernetes
# version and each set of values. Used by .github/workflows/chart-test.yml, runs locally too (npm run helm-test, needs helm).
#
#   KUBERNETES_VERSIONS="1.36.5 1.37.3" .github/kubeconform.sh
set -euo pipefail

# keep in sync with KUBECONFORM_VERSION in .devcontainer/Dockerfile
KUBECONFORM_VERSION="0.8.0"
KUBERNETES_VERSIONS="${KUBERNETES_VERSIONS:-master}"
ROOT="$(git rev-parse --show-toplevel)"
CHART_DIR="${ROOT}/k8s/helm-chart/redis-commander"

# value sets to render: each line is one "helm template" call, together they enable every template
VALUE_SETS=(
  ""
  "--set ingress.enabled=true --set ingress.className=nginx --set ingress.tls[0].secretName=tls --set ingress.tls[0].hosts[0]=chart-example.local"
  "--set autoscaling.enabled=true --set autoscaling.targetMemoryUtilizationPercentage=80"
  "--set serviceAccount.create=true --set securityContext.readOnlyRootFilesystem=true --set redis.password=secret --set httpAuth.username=admin --set httpAuth.password=secret"
  "--set istio.enabled=true --set istio.gateway=gateway --set istio.host=redis-commander.example.com"
  "-f ${ROOT}/k8s/helm-chart/example-values-as-yml.yaml"
  "-f ${ROOT}/k8s/helm-chart/example-values-as-json.yaml"
)

# a kubeconform on the PATH (devcontainer) is used, otherwise the linux amd64 release is downloaded
if command -v kubeconform > /dev/null; then
  KUBECONFORM="kubeconform"
else
  BIN_DIR="$(mktemp -d)"
  trap 'rm -rf "${BIN_DIR}"' EXIT
  curl --silent --show-error --fail --location \
    "https://github.com/yannh/kubeconform/releases/download/v${KUBECONFORM_VERSION}/kubeconform-linux-amd64.tar.gz" |
    tar -xz -C "${BIN_DIR}" kubeconform
  KUBECONFORM="${BIN_DIR}/kubeconform"
fi

for KUBERNETES_VERSION in ${KUBERNETES_VERSIONS}; do
  for VALUES in "${VALUE_SETS[@]}"; do
    echo "::group::Kubernetes ${KUBERNETES_VERSION}: helm template ${VALUES:-(default values)}"
    # word splitting of VALUES is intended
    # shellcheck disable=SC2086
    helm template redis-commander "${CHART_DIR}" --namespace redis --kube-version "${KUBERNETES_VERSION#v}" ${VALUES} |
      "${KUBECONFORM}" -strict -summary -output pretty \
        -kubernetes-version "${KUBERNETES_VERSION#v}" \
        -schema-location default \
        -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
    echo "::endgroup::"
  done
done
