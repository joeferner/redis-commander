import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The server the dev server proxies the API to: `npm run dev` in the root starts it on port 8081
const apiTarget = process.env.REDIS_COMMANDER_URL ?? 'http://localhost:8081';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
});
