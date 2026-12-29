import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `npm run dev` uses the API and realtime of a running stack.
const gateway = process.env.GATEWAY ?? 'http://localhost:8090';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy: { '/api': gateway, '/ws': { target: gateway, ws: true } } },
});
