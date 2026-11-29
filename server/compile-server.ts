import { createServer } from 'node:http';
import { compileSketch } from './arduino';

// COMPILE_PORT for local development; PORT is set by the host (Render) in production.
const PORT = Number(process.env.COMPILE_PORT ?? process.env.PORT ?? 8787);
const MAX_BODY = 256 * 1024;

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') return void res.writeHead(204).end();
  if (req.url === '/api/health') return void res.writeHead(200).end('ok');
  if (req.url !== '/api/compile' || req.method !== 'POST') return void res.writeHead(404).end();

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

server.listen(PORT, () => console.log(`compile server on http://localhost:${PORT}`));
