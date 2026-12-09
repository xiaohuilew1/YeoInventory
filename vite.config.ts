import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// the React app lives in client/, and every /api call is passed on to the Express server
export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:4000' } },
});
