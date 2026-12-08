// Vercel serverless entry. All /api/* requests are rewritten here (vercel.json)
// with the original sub-path in the `__path` query parameter.
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { handle } from '../server/api.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const { __path, ...rest } = req.query;
  const query: Record<string, string | undefined> = {};
  for (const [k, val] of Object.entries(rest)) query[k] = Array.isArray(val) ? val[0] : val;
  const headers: Record<string, string | undefined> = {};
  for (const [k, val] of Object.entries(req.headers)) headers[k] = Array.isArray(val) ? val.join(', ') : val;
  // @vercel/node parses JSON lazily and throws on a malformed body.
  let body: unknown;
  try {
    body = req.body;
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(400).json({ error: 'Request body is not valid JSON' });
    return;
  }
  const forwarded = headers['x-forwarded-for']?.split(',')[0]?.trim();
  const result = await handle({
    method: req.method ?? 'GET',
    path: '/' + String(Array.isArray(__path) ? __path[0] : (__path ?? '')),
    query,
    headers,
    body,
    ip: forwarded ?? req.socket?.remoteAddress,
  });
  res.setHeader('Cache-Control', 'no-store');
  res.status(result.status).json(result.body);
}
