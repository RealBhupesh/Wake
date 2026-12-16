// Preview build used only to render the signed-in screens for visual verification.
// It aliases the real AuthProvider to a stub. Never used for deployment.
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^\.\.\/auth\/AuthProvider$/, replacement: resolve(__dirname, 'dev-preview/AuthStub.tsx') },
      { find: /^\.\/auth\/AuthProvider$/, replacement: resolve(__dirname, 'dev-preview/AuthStub.tsx') },
      { find: /^\.\.\/api\/client$/, replacement: resolve(__dirname, 'dev-preview/ApiStub.ts') },
      { find: /^\.\/api\/client$/, replacement: resolve(__dirname, 'dev-preview/ApiStub.ts') },
    ],
  },
  build: { outDir: 'dist-preview', sourcemap: false, target: 'es2020' },
});
