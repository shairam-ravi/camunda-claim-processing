import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The backend runs on 8081 (Camunda uses 8080). The dev server proxies /api to it, so the
// browser talks to one origin and no CORS setup is needed.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8081' }, // the backend listens on 127.0.0.1 only (DEC-5)
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'], // e2e/ belongs to Playwright
    // Process CSS, so the style tests can read it (by default Vitest swaps CSS for an empty string).
    css: true,
  },
});
