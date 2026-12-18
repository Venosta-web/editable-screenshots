// Loaded only in the disposable benchmark renderer. Until the sidebar exists, compose a read-only
// scan from the same usage, editing-record and Fingerprint queries available to the editor.
import { exportSource } from '../src/imageText';

const now = () => performance.now();
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const plugin = app.plugins.plugins['editable-screenshots'];
const { store, storage, notes, embeds } = plugin;

async function scan(olderThan, signal, progress) {
  const pending = new Set(), missing = [];
  for (const note of notes.markdownNotes()) {
    signal.throwIfAborted();
    const source = exportSource((await notes.read(note)).split(/\r?\n/));
    for (const { pendingPath } of source.sections) if (pendingPath) pending.add(pendingPath);
    for (const { link } of source.embeds) if (!notes.resolve(link, note)) missing.push(link);
  }
  const files = app.vault.getFiles().filter(file => store.isScreenshot(file.path));
  files.sort((a, b) => a.path.localeCompare(b.path));
  const results = {};
  let thumbnails = 0;
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted();
    const { path } = file;
    const usage = embeds.usage(path);
    const frames = await store.sequenceInventory(path);
    const inspection = await store.inspectForExport(path, frames?.missing);
    if (inspection.unchecked || inspection.missing) throw new Error('Unreadable fixture ' + path);
    const saved = await store.savedFingerprint(path);
    results[path] = {
      uses: usage.total, notes: usage.notes.length,
      missingOriginal: !!(inspection.missingOriginal || frames?.missing.length),
      outside: !!saved?.fingerprint && saved.fingerprint !== await store.screenshotFingerprint(path),
      reversible: !!inspection.reversible, pending: pending.has(path), old: file.stat.mtime < olderThan,
    };
    // One fixed viewport, no thumbnail cache. Count actual reads and release each decoded thumbnail.
    if (index < 12) {
      signal.throwIfAborted();
      const bytes = await storage.readScreenshot(path);
      thumbnails++;
      const image = await createImageBitmap(new Blob([bytes]), { resizeWidth: 128, resizeHeight: 72 });
      image.close();
    }
    progress(index + 1);
  }
  return { results, missing: missing.sort(), thumbnails };
}

async function openEditor(path) {
  const started = now();
  plugin.editScreenshot(app.vault.getFileByPath(path));
  // The actual editor sets the canvas dimensions on its first paint.
  while (plugin.editor?.modalEl.querySelector('.editable-screenshots-stage canvas')?.width !== 3840) {
    if (now() - started > 15000) throw new Error('4K editor did not paint');
    await frame();
  }
  return now() - started;
}

async function reviewNote() {
  const started = now();
  if (!app.commands.executeCommandById('editable-screenshots:review-screenshots-in-note')) {
    throw new Error('Review command unavailable');
  }
  const review = plugin.guide;
  while (!review.modalEl.querySelector('.editable-screenshots-stage img')?.naturalWidth) {
    if (now() - started > 15000) throw new Error('Guide preview did not load');
    await frame();
  }
  const elapsed = now() - started;
  review.close();
  if (plugin.guide) throw new Error('Review did not close');
  return elapsed;
}

// Schedule the real keyboard drawing path. Include queue delay and the animation callback that
// paints the change. Undo before taking another sample, without saving anything to the vault.
async function drawWhile(running) {
  const stage = plugin.editor.modalEl.querySelector('.editable-screenshots-stage');
  const key = (key, code, ctrlKey = false) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, code, ctrlKey });
    if (stage.dispatchEvent(event)) throw new Error('Editor ignored ' + code);
  };
  const samples = [];
  key('r', 'KeyR', true);
  await frame();
  while (running()) {
    const due = now() + 16;
    await wait(16);
    if (!running()) break;
    key(' ', 'Space');
    await frame();
    samples.push(now() - due);
    if (!plugin.editor.view.session.canUndo) throw new Error('Highlight was not drawn');
    key('z', 'KeyZ', true);
    await frame();
  }
  if (!samples.length || plugin.editor.view.session.canUndo) throw new Error('No complete drawing cycle');
  return samples;
}

async function cancelScan(olderThan) {
  const controller = new AbortController();
  let requested, stoppedAt = 0;
  try {
    await scan(olderThan, controller.signal, count => {
      stoppedAt = count;
      if (count === 100) {
        requested = now();
        setTimeout(() => controller.abort(), 0);
      }
    });
    throw new Error('Scan did not stop');
  } catch (error) {
    if (error !== controller.signal.reason) throw error;
    return { stopMs: now() - requested, stoppedAt };
  }
}

window.measureVault = async ({ editor, olderThan }) => {
  if (plugin.settings.imageText) throw new Error('OCR must be off during collection measurements');
  const writes = [];
  const listeners = ['create', 'delete', 'modify', 'rename'].map(event =>
    app.vault.on(event, file => writes.push([event, file.path])));
  const counts = {};
  const restore = [];
  for (const method of ['exists', 'read', 'readBinary', 'readScreenshot']) {
    const original = storage[method];
    counts[method] = 0;
    storage[method] = function (...args) {
      counts[method]++;
      return original.apply(this, args);
    };
    restore.push(() => { storage[method] = original; });
  }
  try {
    const editorMs = await openEditor(editor);
    const start = now();
    let running = true;
    const work = scan(olderThan, new AbortController().signal, () => {}).finally(() => { running = false; });
    const [report, samples] = await Promise.all([work.then(result => ({ ...result, scanMs: now() - start })),
      drawWhile(() => running)]);
    const reads = { ...counts };
    plugin.editor.close();
    if (plugin.editor) throw new Error('Editor failed to close without saving');
    const reviewMs = await reviewNote();
    const cancelled = await cancelScan(olderThan);
    if (writes.length) throw new Error('Unexpected vault writes: ' + JSON.stringify(writes));
    return { ...report, ...cancelled, editorMs, reviewMs, samples, reads, writes: writes.length };
  } finally {
    listeners.forEach(ref => app.vault.offref(ref));
    restore.forEach(reset => reset());
  }
};
