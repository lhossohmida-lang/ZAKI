import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Phone app (Android, Capacitor). Shares pure code with the PC app from ../shared.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { fs: { allow: ['..'] } },
  build: { outDir: 'dist', target: 'es2020', chunkSizeWarningLimit: 1500 },
});
