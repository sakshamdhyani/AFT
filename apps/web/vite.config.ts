import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The SPA is served under /admin; the admin API is proxied to the api service in development.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/admin/api': {
        target: 'http://127.0.0.1:4000',
        rewrite: (p) => p.replace(/^\/admin\/api/, ''),
      },
    },
  },
});
