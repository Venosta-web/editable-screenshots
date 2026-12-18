// Run one bundled script in a disposable, offline browser page. It posts its result to /result.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const browser = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((candidate) => candidate && existsSync(candidate));
if (!browser) throw new Error('Set CHROME_PATH to a local Chromium browser');

export async function runBrowser(entryPoint) {
  const { outputFiles } = await build({ entryPoints: [entryPoint], bundle: true, write: false });
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = createServer((request, response) => {
    if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><body><script src="/check.js"></script>');
    } else if (request.url === '/check.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(outputFiles[0].contents);
    } else if (request.url === '/result' && request.method === 'POST') {
      let report = '';
      request.on('data', (chunk) => { report += chunk; });
      request.on('end', () => {
        response.end();
        resolve(report);
      });
    } else response.writeHead(404).end();
  });
  const dir = await mkdtemp(path.join(tmpdir(), 'canvas-check-'));
  let child;
  const timeout = setTimeout(() => reject(new Error('Timed out waiting for pixel checks')), 30000);
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    child = spawn(browser, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-background-networking',
      '--user-data-dir=' + dir, 'http://127.0.0.1:' + server.address().port,
    ], { stdio: 'ignore' });
    child.on('error', reject);
    child.on('exit', () => reject(new Error('Browser stopped before completing the pixel checks')));
    return await promise;
  } finally {
    clearTimeout(timeout);
    server.close();
    if (child?.kill()) await once(child, 'close');
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
