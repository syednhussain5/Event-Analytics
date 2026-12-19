import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, API calls go to the Express backend through this proxy.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': process.env.VITE_API_TARGET || 'http://localhost:5000' },
  },
});
