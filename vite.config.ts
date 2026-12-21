import { defineConfig, type Plugin } from 'vite';

/**
 * In Vite 6, even with `server.hmr = false`, the default `/@vite/client` script
 * still attempts a WebSocket connection and registers a `location.reload()` handler
 * on disconnect / `full-reload`. Serving a minimal CSS-only client shim removes
 * all WebSocket auto-reloads behind reverse proxies while keeping dev CSS working.
 */
function noAutoReloadClient(): Plugin {
  const shim = `const sheets = new Map();
export function updateStyle(id, content) {
  let el = sheets.get(id);
  if (!el) {
    el = document.createElement('style');
    el.type = 'text/css';
    el.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(el);
    sheets.set(id, el);
  }
  el.textContent = content;
}
export function removeStyle(id) {
  const el = sheets.get(id);
  if (el) {
    el.remove();
    sheets.delete(id);
  }
}
export function injectQuery(url) { return url; }
export function createHotContext() {
  const noop = () => {};
  return { data: {}, accept: noop, acceptExports: noop, dispose: noop, prune: noop, decline: noop, invalidate: noop, on: noop, off: noop, send: noop };
}
export class ErrorOverlay extends HTMLElement {}
`;
  return {
    name: 'no-auto-reload-client',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === '/@vite/client' || req.url?.startsWith('/@vite/client?')) {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(shim);
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [noAutoReloadClient()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: true,
    cors: true,
    // Disable HMR WebSocket auto-reload so transient reverse-proxy WS drops
    // or tab backgrounding never randomly reload an active driving session.
    hmr: false,
    watch: {
      ignored: ['**/dist/**', '**/.git/**', '**/node_modules/**'],
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: 'index.html',
        trolley: 'trolley.html',
      },
    },
  },
});
