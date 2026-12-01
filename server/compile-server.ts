import { timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { compileSketch } from './arduino';

// COMPILE_PORT for local development; PORT is set by the host (Render) in production.
const PORT = Number(process.env.COMPILE_PORT ?? process.env.PORT ?? 8787);
/** Only this computer can reach it unless COMPILE_HOST says otherwise (the Docker image sets 0.0.0.0). */
const HOST = process.env.COMPILE_HOST ?? '127.0.0.1';
const MAX_BODY = 256 * 1024;
/**
 * Shared secret with the playground site. When set (production), only requests carrying it in
 * the x-explora-key header compile: the site adds it after checking the user is logged in.
 */
const KEY = process.env.COMPILER_KEY ?? '';

export function keyMatches(req: Pick<IncomingMessage, 'headers'>, key = KEY): boolean {
  if (!key) return true; // local development: no key configured
  const got = Buffer.from(String(req.headers['x-explora-key'] ?? ''));
  const want = Buffer.from(key);
  return got.length === want.length && timingSafeEqual(got, want);
}

const server = createServer((req, res) => {
  // Only the playground site calls this (server to server), so browsers get no CORS access.
  if (req.url === '/api/health') return void res.writeHead(200).end('ok');
  if (req.url !== '/api/compile' || req.method !== 'POST') return void res.writeHead(404).end();
  if (!keyMatches(req)) {
    return void res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, log: 'Not allowed' }));
  }

  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > MAX_BODY) req.destroy();
  });
  req.on('end', async () => {
    try {
      const { code } = JSON.parse(body) as { code?: string };
      if (typeof code !== 'string') throw new Error('missing code');
      const result = await compileSketch(code);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
    } catch (e) {
      res.writeHead(400, { 'content-type': 'application/json' })
        .end(JSON.stringify({ ok: false, log: String(e) }));
    }
  });
});

if (!process.env.VITEST) {
  server.listen(PORT, HOST, () => console.log(`compile server on http://${HOST}:${PORT}${KEY ? ' (key required)' : ''}`));
}
