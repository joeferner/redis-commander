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
