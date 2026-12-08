import react from '@vitejs/plugin-react';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Serves the same API handler as production during `npm run dev`. */
function devApi(): Plugin {
  return {
    name: 'tripsplit-dev-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        const { handle } = await server.ssrLoadModule('/server/api.ts');
        if (!process.env.DATABASE_URL) {
          const db = await server.ssrLoadModule('/server/db.ts');
          const lite = await server.ssrLoadModule('/server/pglite.ts');
          if (!globalThis.__tripsplitDevDb) globalThis.__tripsplitDevDb = await lite.pgliteDb();
          db.setDb(globalThis.__tripsplitDevDb);
        }
        const url = new URL(req.url ?? '/', 'http://localhost');
        const raw = await readBody(req);
        let body: unknown;
        try {
          body = raw ? JSON.parse(raw) : undefined;
        } catch {
          body = raw;
        }
        const result = await handle({
          method: req.method ?? 'GET',
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          headers: req.headers as Record<string, string | undefined>,
          body,
          ip: req.socket.remoteAddress,
        });
        res.statusCode = result.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(result.body));
      });
    },
  };
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c: Buffer) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

declare global {
  var __tripsplitDevDb: unknown;
}

export default defineConfig({
  plugins: [react(), devApi()],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: { include: ['server/**', 'shared/**'], exclude: ['server/pglite.ts'], reporter: ['text-summary', 'text'] },
  },
});
