// Isolate each engine so a worker crash still leaves a report for the other engine.
import { parentPort, workerData } from 'node:worker_threads';
import { benchmarkEngine, decode } from './ocr-benchmark-engine.mjs';
import { measure, selectiveScale } from './ocr-comparison.ts';

const { windows, cases, images, prepare } = workerData;
const pixelsOf = file => decode(Buffer.from(images.get(file)), file);
const engine = await benchmarkEngine({ windows, prepare: workerData.selective ? selectiveScale : prepare });
parentPort.postMessage(await measure(engine, cases, pixelsOf, windows));
