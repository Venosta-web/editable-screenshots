// Loaded only in the disposable benchmark renderer. Exercise the installed sidebar, including
// the view's scan, cache, real visibility observer and Cancel button.
const now = () => performance.now();
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const plugin = app.plugins.plugins['editable-screenshots'];
const { store, storage, notes } = plugin;
const sidebar = () => app.workspace.getLeavesOfType('editable-screenshots-browser')[0]?.view;

async function waitFor(test, message) {
  const started = now();
  while (!test()) {
    if (now() - started > 15000) throw new Error(message);
    await frame();
  }
}

async function visiblePreviews(view) {
  // Wait for layout and IntersectionObserver delivery, including the last serial decode.
  await frame();
  await waitFor(() => {
    const list = view.list.getBoundingClientRect();
    const previews = [...view.list.querySelectorAll('.es-browser-preview')];
    const visible = previews.filter(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return top < list.bottom && bottom > list.top;
    });
    return visible.length > 0 && visible.every(el => el.querySelector('canvas'));
  }, 'Visible thumbnails did not load');
}

window.prepareSidebar = async () => {
  const leaf = app.workspace.getLeavesOfType('markdown')[0];
  app.commands.executeCommandById('editable-screenshots:browse-screenshots');
  await waitFor(() => sidebar()?.items?.length, 'Sidebar did not open');
  const view = sidebar();
  await visiblePreviews(view);
  app.workspace.setActiveLeaf(leaf, { focus: true });
  // Exclude the initial current-note view. Start the first whole-vault measurement with empty caches.
  view.resetCollection();
  view.thumbnails.clear();
};

// Capture the actual command's promise so stop time includes the outstanding adapter operations.
async function startScan(view) {
  let work;
  const scan = view.scan;
  view.scan = function () { return work = scan.call(this); };
  try {
    const scope = view.contentEl.querySelector('select');
    if (scope.value !== 'vault') {
      scope.value = 'vault';
      scope.dispatchEvent(new Event('change'));
    } else view.refresh.click();
    if (!work) throw new Error('Sidebar did not start a scan');
    await work;
  } finally {
    view.scan = scan;
  }
}

function findings(view, olderThan) {
  const results = {};
  for (const item of view.items) {
    if (item.unchecked || item.outdated) throw new Error('Unexpected status for ' + item.path);
    results[item.path] = {
      uses: item.total, notes: item.notes, missingOriginal: item.status === 'missing',
      outside: item.outside, reversible: item.reversible, pending: item.pending, old: item.modified < olderThan,
    };
  }
  // Missing attachments have no sidebar row. Check the fixture separately, outside scan timing.
  const missing = notes.markdownNotes().flatMap(note => notes.embedsIn(note)
    .filter(({ link }) => !notes.resolve(link, note)).map(({ link }) => link));
  return { results, missing: missing.sort() };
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
  while (running()) {
    // Warm scans may only last a few frames. Queue the first draw immediately.
    const delay = samples.length ? 16 : 0;
    const due = now() + delay;
    await wait(delay);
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

async function cancelScan(view) {
  let requested, stoppedAt = 0;
  // Use a fresh index for the stop test so it always interrupts real I/O. Preserve the completed
  // pass's index for the next measurement, including invalidation of the one changed file.
  const completed = view.collection;
  view.resetCollection();
  const inspect = store.inspectForCollection;
  store.inspectForCollection = async function (...args) {
    const result = await inspect.apply(this, args);
    if (++stoppedAt === 100) {
      requested = now();
      setTimeout(() => view.cancel.click(), 0);
    }
    return result;
  };
  try {
    await startScan(view);
    if (!requested || !view.cancelled || view.items.length) throw new Error('Sidebar did not stop');
    return { stopMs: now() - requested, stoppedAt };
  } finally {
    store.inspectForCollection = inspect;
    view.collection = completed;
  }
}

window.measureVault = async ({ editor, olderThan }) => {
  if (plugin.settings.imageText) throw new Error('OCR must be off during collection measurements');
  const view = sidebar();
  const writes = [];
  const listeners = ['create', 'delete', 'modify', 'rename'].map(event =>
    app.vault.on(event, file => writes.push([event, file.path])));
  const counts = {};
  const restore = [];
  function count(object, method, name = method) {
    const original = object[method];
    counts[name] = 0;
    object[method] = function (...args) {
      counts[name]++;
      return original.apply(this, args);
    };
    restore.push(() => { object[method] = original; });
  }
  for (const method of ['exists', 'read', 'readBinary', 'readScreenshot']) count(storage, method);
  count(store, 'inspectForCollection');
  count(notes, 'read', 'notes');
  count(view.host, 'read', 'thumbnails');
  try {
    const editorMs = await openEditor(editor);
    const start = now();
    const work = startScan(view).then(() => now() - start);
    const [scanMs, samples] = await Promise.all([work, drawWhile(() => !!view.controller)]);
    await visiblePreviews(view);
    const { thumbnails, ...reads } = counts;
    const report = findings(view, olderThan);
    plugin.editor.close();
    if (plugin.editor) throw new Error('Editor failed to close without saving');
    const reviewMs = await reviewNote();
    const cancelled = await cancelScan(view);
    if (writes.length) throw new Error('Unexpected vault writes: ' + JSON.stringify(writes));
    return { ...report, ...cancelled, editorMs, reviewMs, scanMs, samples, reads, thumbnails, writes: writes.length };
  } finally {
    listeners.forEach(ref => app.vault.offref(ref));
    restore.forEach(reset => reset());
  }
};
