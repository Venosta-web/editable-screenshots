// Adapt Node's worker messaging to the browser worker bundled into the plugin.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInThisContext } from 'node:vm';
import { parentPort } from 'node:worker_threads';
import { bundledTesseractFiles, fixedCore } from '../tesseract-core-fix.mjs';
import { fixedWorkerScript } from '../src/ocr/workerFix.ts';

const require = createRequire(import.meta.url);
const [core, worker] = await Promise.all([
  readFile(require.resolve(bundledTesseractFiles['tesseract-core']), 'utf8'),
  readFile(require.resolve(bundledTesseractFiles['tesseract-worker']), 'utf8'),
]);

globalThis.self = globalThis;
globalThis.location = { href: import.meta.url };
globalThis.WorkerGlobalScope = class WorkerGlobalScope {};
globalThis.addEventListener = (event, listener) => parentPort.on(event, (data) => listener({ data }));
globalThis.postMessage = (data) => parentPort.postMessage(data);
globalThis.fetch = () => { throw new Error('The OCR benchmark requires local Language data'); };

runInThisContext(`${fixedCore(core)}\n${fixedWorkerScript(worker)}`);
