import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

if (process.env.GITHUB_PAGES === '1' && !process.env.VITE_API_URL) {
  process.env.VITE_API_URL = 'http://localhost:5000';
}

export default defineConfig({
  base: process.env.GITHUB_PAGES === '1' ? '/LA_DreamTravel/' : '/',
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
});
