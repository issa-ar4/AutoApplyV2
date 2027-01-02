import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist', emptyOutDir: true },
  // `npm run dev` serves the UI with hot reload; API calls go to the server from `npm start`.
  server: { proxy: { '/api': 'http://localhost:4317' } },
});
