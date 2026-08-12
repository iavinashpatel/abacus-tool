import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Standard Vite config for a Tauri 2 frontend — fixed dev port that the
// Rust shell expects, and build settings tuned for the WebView2 runtime
// Tauri embeds on Windows. See https://v2.tauri.app/start/frontend/vite/
export default defineConfig(async () => ({
  plugins: [react()],

  // Tauri expects a fixed port, fail if that port is not available
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    // WebView2 (what Tauri embeds on Windows) is Chromium-based and modern,
    // so we don't need to downlevel further than this.
    target: 'chrome105',
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
}));
