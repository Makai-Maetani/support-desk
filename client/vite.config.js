import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the API runs on :4000. Proxying means the browser sees one origin, so there is no CORS to debug.
export default defineConfig({
  plugins: [react()],
  test: { environment: 'jsdom', globals: true, setupFiles: ['./test/setup.js'], testTimeout: 20000 },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:4000',
      '/socket.io': { target: 'http://localhost:4000', ws: true },
      '/widget.js': 'http://localhost:4000',
      '/widget-demo.html': 'http://localhost:4000',
    },
  },
});
