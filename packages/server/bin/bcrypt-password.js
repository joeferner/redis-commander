#!/usr/bin/env node

// Launcher kept at this path for installations that start it directly (systemd, pm2, Docker).
// The code is lib/bcryptPassword.ts, built by build-server.js (npm run build) into build/lib/.
import '../build/lib/bcryptPassword.js';
