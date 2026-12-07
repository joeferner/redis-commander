import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The server the dev server proxies the API to: `npm run dev` in the root starts it on port 8081
const apiTarget = process.env.REDIS_COMMANDER_URL ?? 'http://localhost:8081';

export default defineConfig({
  // relative asset urls: the server serves the build below its url prefix ({urlPrefix}/ui/)
  base: './',
  plugins: [react()],
  server: {
    // IPv4: "localhost" is only ::1 in the dev container, and the port forwarding of VS Code connects to
    // 127.0.0.1 (empty response on ::1 only)
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
        // The server rejects writes of other sites: with Sec-Fetch-Site, else by comparing Origin and Host. The proxy
        // changes the Host to the server, so a request of the page of this dev server gets the server as Origin too.
        // Requests of other sites keep their Origin and stay rejected.
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, req) => {
            const origin = req.headers.origin;
            if (origin && URL.canParse(origin) && new URL(origin).host === req.headers.host) {
              proxyReq.setHeader('origin', new URL(apiTarget).origin);
            }
          });
        },
      },
    },
  },
});
