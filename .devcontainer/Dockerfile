FROM mcr.microsoft.com/devcontainers/typescript-node:22

# Install Redis server from the official redis.io apt repository so the app
# can be run and tested against a local Redis instance.
RUN <<EOF
  set -e
  apt-get update
  apt-get install -y --no-install-recommends lsb-release curl gpg
  curl -fsSL https://packages.redis.io/gpg | gpg --dearmor -o /usr/share/keyrings/redis-archive-keyring.gpg
  chmod 644 /usr/share/keyrings/redis-archive-keyring.gpg
  echo "deb [signed-by=/usr/share/keyrings/redis-archive-keyring.gpg] https://packages.redis.io/deb $(lsb_release -cs) main" > /etc/apt/sources.list.d/redis.list
  apt-get update
  apt-get install -y --no-install-recommends redis
  rm -rf /var/lib/apt/lists/*
EOF

# Helm chart tools used by .github/kubeconform.sh (npm run helm-test) and .github/helm-docs.sh (npm run helm-doc).
# Keep the versions in sync with KUBECONFORM_VERSION and HELM_DOCS_VERSION in those scripts.
ARG KUBECONFORM_VERSION=0.8.0
ARG HELM_DOCS_VERSION=1.15.1
RUN <<EOF
  set -e
  arch="$(dpkg --print-architecture)"
  case "${arch}" in
    amd64) helm_docs_arch=x86_64 ;;
    arm64) helm_docs_arch=arm64 ;;
    *) echo "unsupported architecture ${arch}" >&2; exit 1 ;;
  esac
  tmp="$(mktemp -d)"
  cd "${tmp}"

  kubeconform_url="https://github.com/yannh/kubeconform/releases/download/v${KUBECONFORM_VERSION}"
  curl -fsSLO "${kubeconform_url}/kubeconform-linux-${arch}.tar.gz"
  curl -fsSLO "${kubeconform_url}/CHECKSUMS"
  grep " kubeconform-linux-${arch}.tar.gz\$" CHECKSUMS | sha256sum -c -
  tar -xzf "kubeconform-linux-${arch}.tar.gz" kubeconform

  helm_docs_file="helm-docs_${HELM_DOCS_VERSION}_Linux_${helm_docs_arch}.tar.gz"
  helm_docs_url="https://github.com/norwoodj/helm-docs/releases/download/v${HELM_DOCS_VERSION}"
  curl -fsSLO "${helm_docs_url}/${helm_docs_file}"
  curl -fsSLO "${helm_docs_url}/checksums.txt"
  grep " ${helm_docs_file}\$" checksums.txt | sha256sum -c -
  tar -xzf "${helm_docs_file}" helm-docs

  install -m 0755 kubeconform helm-docs /usr/local/bin/
  cd /
  rm -rf "${tmp}"
EOF
