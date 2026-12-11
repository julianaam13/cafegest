import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Em desenvolvimento (npm run dev) os pedidos /api vão para o backend (local, ou o do Docker no modo dev).
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    watch: { usePolling: !!process.env.CHOKIDAR_USEPOLLING }, // necessário para ver alterações em volumes Docker no Windows
    proxy: { '/api': process.env.API_PROXY || 'http://localhost:3000' },
  },
});
