import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.join(projectRoot, 'public');
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.tsv', 'text/tab-separated-values; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.wif', 'text/plain; charset=utf-8'],
  ['.woff2', 'font/woff2']
]);

function send(response, statusCode, contentType, body) {
  response.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self' data:; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
  });
  response.end(body);
}

const server = createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    send(response, 405, 'text/plain; charset=utf-8', 'Method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
  } catch {
    send(response, 400, 'text/plain; charset=utf-8', 'Invalid URL');
    return;
  }

  const normalizedPath = pathname === '/'
    ? 'index.html'
    : path.normalize(pathname.replaceAll('/', path.sep)).replace(/^[/\\]+/, '');
  const filePath = path.resolve(publicRoot, normalizedPath);
  const relativePath = path.relative(publicRoot, filePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    send(response, 404, 'text/plain; charset=utf-8', 'Not found');
    return;
  }

  try {
    const file = await readFile(filePath);
    const contentType = contentTypes.get(path.extname(filePath)) ?? 'application/octet-stream';
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': file.byteLength,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self' data:; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    });
    response.end(request.method === 'HEAD' ? undefined : file);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') {
      send(response, 404, 'text/plain; charset=utf-8', 'Not found');
      return;
    }
    send(response, 500, 'text/plain; charset=utf-8', 'Unable to read requested file');
  }
});

const port = Number.parseInt(process.env.PORT ?? '4173', 10);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('PORT must be an integer from 0 to 65535');
}

server.listen(port, '127.0.0.1', () => {
  const address = server.address();
  console.log(`Commonshade is ready at http://127.0.0.1:${address.port}`);
  console.log('Local-only server. Press Ctrl+C to stop.');
});
