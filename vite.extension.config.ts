import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'extension'),
    emptyOutDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'src/extension/sidepanel.tsx'),
      output: {
        entryFileNames: 'sidepanel.js',
        assetFileNames: (assetInfo) =>
          assetInfo.name?.endsWith('.css') ? 'sidepanel.css' : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
