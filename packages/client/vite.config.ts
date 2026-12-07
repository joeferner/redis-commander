import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The server the dev server proxies the API to: `npm run dev` in the root starts it on port 8081
const apiTarget = process.env.REDIS_COMMANDER_URL ?? 'http://localhost:8081';

export default defineConfig({
  plugins: [react()],
  server: {
    // IPv4: "localhost" is only ::1 in the dev container, and the port forwarding of VS Code connects to
    // 127.0.0.1 (empty response on ::1 only)
    host: '127.0.0.1',
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
});
