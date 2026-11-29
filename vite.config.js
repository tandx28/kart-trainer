import { defineConfig } from 'vite';

// Strict Content-Security-Policy for production builds (dev server needs inline HMR code).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  // PeerJS matchmaking broker (WebRTC signalling only; race data goes peer to peer).
  "connect-src 'self' https://0.peerjs.com wss://0.peerjs.com",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const cspPlugin = {
  name: 'csp-meta',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
  },
};

export default defineConfig({
  base: './',
  plugins: [cspPlugin],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: (id) => (id.includes('node_modules/three') ? 'three' : undefined) } },
  },
  // Building three tracks' lap-time-optimised lines takes a few seconds on CI runners.
  test: { environment: 'node', testTimeout: 60000 },
});
