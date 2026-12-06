#!/usr/bin/env node

// Launcher kept at this path for installations that start it directly (systemd, pm2, Docker).
// The code is lib/healthcheck.js, compiled by tsc (npm run build) to build/lib/.
import '../build/lib/healthcheck.js';
