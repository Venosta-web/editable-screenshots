// Exercise the installed plugin in the benchmark's disposable profile, never an existing vault.
import assert from 'node:assert/strict';

export async function checkSidebar(page, manifest) {
  await page.bringToFront();
  await page.evaluate(() => {
    // Headless Electron doesn't deliver the initial window focus event needed for Obsidian modals.
    window.dispatchEvent(new Event('focus'));
    const plugin = app.plugins.plugins['editable-screenshots'];
    const storage = plugin.storage;
    window.changes = [];
    for (const event of ['create', 'modify', 'rename', 'delete']) {
      app.vault.on(event, file => changes.push([event, file.path]));
    }
    window.sidebar = () => app.workspace.getLeavesOfType('editable-screenshots-browser')[0].view;
    window.reads = { readScreenshot: [], readBinary: [], exists: [], read: [] };
    window.previews = [];
    for (const key of Object.keys(reads)) {
      const read = storage[key].bind(storage);
      storage[key] = path => {
        reads[key].push(path);
        // Before opening the editor, only Fingerprint checks read images during a scan.
        if (key === 'readScreenshot' && !sidebar().controller) previews.push(path);
        return read(path);
      };
    }
    app.commands.executeCommandById('editable-screenshots:browse-screenshots');
  });
  const view = page.locator('.editable-screenshots-browser');
  const scope = view.getByLabel('Look in');
  const filter = view.getByLabel('Filter screenshots');
  const search = view.locator('input[type=search]');
  const rows = view.locator('.es-browser-row');
  const status = view.getByRole('status');
  const refresh = view.getByRole('button', { name: 'Refresh screenshots' });
  await rows.first().waitFor();
  assert.equal(await rows.count(), 10);
  assert.match(await rows.first().innerText(), /3 here · 301 embeds in 150 notes/);
  await page.waitForFunction(() => {
    const list = sidebar().contentEl.querySelector('.es-browser-results').getBoundingClientRect();
    return [...sidebar().contentEl.querySelectorAll('.es-browser-preview')].every(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return (top < list.bottom && bottom > list.top) === !!el.querySelector('canvas');
    });
  });
  const visible = await view.locator('canvas').count();
  assert.ok(visible > 0 && visible < 10);
  assert.equal(await page.evaluate(() => previews.length), visible);

  await scope.selectOption('vault');
  await view.getByRole('button', { name: 'Cancel' }).click();
  await refresh.waitFor();
  assert.match(await status.innerText(), /cancelled/);
  assert.equal(await rows.count(), 0);
  await refresh.click();
  await rows.first().waitFor();
  const actual = await page.evaluate(() => Object.fromEntries(sidebar().items.map(item =>
    [item.path, [item.total, item.notes, item.status]])));
  assert.equal(Object.keys(actual).length, Object.keys(manifest.expected).length);
  for (const [path, expected] of Object.entries(manifest.expected)) {
    const [uses, notes, status] = actual[path];
    assert.deepEqual([uses, notes, status === 'missing'], [expected.uses, expected.notes, expected.missingOriginal], path);
    assert.notEqual(status, 'unknown', path);
  }
  assert.equal(Object.values(actual).filter(([, , status]) => status === 'unedited').length, 1050);
  assert.equal(await page.evaluate(() => reads.readBinary.length), 0);
  const next = view.getByRole('button', { name: 'Next', exact: true });
  for (const [value, matches] of Object.entries({
    missing: item => item.missingOriginal, outside: item => item.outside, unused: item => !item.uses,
    shared: item => item.notes > 1, pending: item => item.pending, reversible: item => item.reversible,
    older: item => item.old, unchecked: () => false,
  })) {
    await filter.selectOption(value);
    if (value === 'older') await view.locator('input[type=date]').fill(manifest.olderThan);
    const found = [];
    for (;;) {
      found.push(...await view.locator('.es-browser-preview').evaluateAll(nodes => nodes.map(node => node.dataset.path)));
      if (!await next.isVisible() || await next.isDisabled()) break;
      await next.click();
    }
    const expected = Object.keys(manifest.expected).filter(path => matches(manifest.expected[path]));
    assert.deepEqual(found.sort(), expected.sort(), value + ' filter');
  }
  assert.equal(await page.evaluate(() => sidebar().items.some(item => item.outdated)), false);
  await filter.selectOption('missing');
  await search.fill('shot-0300');
  await view.locator('canvas').waitFor();
  assert.match(await rows.innerText(), /Missing Original/);
  const totals = () => page.evaluate(() => Object.values(reads).map(paths => paths.length));
  const before = await totals();
  await refresh.click();
  await view.locator('canvas').waitFor();
  assert.deepEqual(await totals(), before, 'Warm refresh should reuse status and thumbnail data');
  await filter.selectOption('all');
  await search.fill('shot-0001');
  await scope.selectOption('folder');
  await rows.first().waitFor();
  assert.match(await rows.innerText(), /241 here · 301 embeds in 150 notes/);
  await scope.selectOption('note');
  await rows.locator('.es-browser-open').click();
  const target = page.getByText('Guides/procedure-0001.md · Line 4, column 1', { exact: true });
  await target.click();
  await page.waitForFunction(() => app.workspace.getLeavesOfType('markdown')[0].view.editor.getCursor().line === 3);
  await search.fill('shot-0003');
  await rows.locator('button.clickable-icon').click();
  await page.locator('.suggestion-item').last().click();
  await page.locator('.editable-screenshots-stage canvas').waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => changes), [], 'Unexpected vault events');
}
