// Vite build for the visual stand. The project root is the repository root, so the UI can import
// the simulation core (src/*.ts) and the official run outputs (runs/, figures/index.json) directly.
// `npm run ui` builds into dist/ and serves it at http://localhost:8123/ui/.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: '.',
  base: '/',
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: { input: 'ui/index.html' },
    chunkSizeWarningLimit: 2000,
  },
  server: { port: 8123, open: false },
  preview: { port: 8123, strictPort: true },
});
