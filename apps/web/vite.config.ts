import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:4100', changeOrigin: false },
      // MeshCentral läuft über die Weiterleitung des Backends (Remote-Fenster, WebSockets, Installer)
      '^/mesh(/|$)': { target: 'http://127.0.0.1:4100', changeOrigin: false, ws: true },
      '^/[^/?]+[.]ashx': { target: 'http://127.0.0.1:4100', changeOrigin: false, ws: true },
      '^/(meshagents|meshsettings|agentinvite|logout)([?]|$)': { target: 'http://127.0.0.1:4100', changeOrigin: false },
      '^/(scripts|styles|images|sounds|novnc|mstsc|userfiles)/': { target: 'http://127.0.0.1:4100', changeOrigin: false },
    },
  },
});
