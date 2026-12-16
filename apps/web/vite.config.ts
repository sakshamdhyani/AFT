import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The SPA is served under /admin; the admin API is proxied to the api service in development.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  build: {
    // One admin bundle; the app is used on desktop over fast links.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        // Charts are large and change rarely: keep them in their own cached chunk.
        manualChunks: (id) =>
          /node_modules[\\/](recharts|d3-|victory-vendor|decimal\.js)/.test(id) ? 'charts' : undefined,
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/admin/api': {
        target: 'http://127.0.0.1:4000',
      },
    },
  },
});
