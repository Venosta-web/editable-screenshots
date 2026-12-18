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
    older: item => item.old, unchecked: () => false, outdated: () => false, versions: () => false, reviewVersions: () => false,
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
  await rows.getByRole('button', { name: /^Edit screenshot/ }).click();
  await page.locator('.suggestion-item').last().click();
  await page.locator('.editable-screenshots-stage canvas').waitFor();
  const editor = page.locator('.editable-screenshots-modal');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => changes), [], 'Unexpected vault events');
}

// Only run after the read-only sidebar checks. This part deliberately creates two private files.
export async function checkDetails(page) {
  const view = page.locator('.editable-screenshots-browser');
  const filter = view.getByLabel('Filter screenshots');
  const open = view.getByRole('button', { name: /Review and versions .*shot-0003/ });
  const modal = page.locator('.editable-screenshots-details');
  const action = name => modal.getByRole('button', { name, exact: true });
  const close = async () => {
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
  };
  await open.click();
  await modal.getByLabel('Last reviewed').fill('2025-03-16');
  await modal.getByLabel('Mark as outdated').check();
  await action('Save review').click();
  await page.getByText('Review saved.', { exact: true }).waitFor({ timeout: 5000 });
  await modal.getByLabel('Version name').fill('Before migration');
  await action('Save named version').click();
  await action('Preview').waitFor();
  await close();
  await filter.selectOption('outdated');
  await view.getByText('Reviewed 2025-03-16').waitFor();
  await view.getByText('1 named version').waitFor();
  await page.evaluate(() => {
    app.workspace.setActiveLeaf(app.workspace.getLeavesOfType('markdown')[0], { focus: true });
    app.commands.executeCommandById('editable-screenshots:export-documentation');
  });
  const review = page.locator('.editable-screenshots-export');
  await review.getByRole('button', { name: 'Review before export' }).click();
  const outdated = review.locator('details').filter({ hasText: 'Marked outdated' });
  await outdated.getByText('Reviewed 2025-03-16').waitFor();
  assert.match(await outdated.innerText(), /Captures\/shot-0003.png/);
  assert.doesNotMatch(await review.innerText(), /Before migration/);
  await page.keyboard.press('Escape');
  await review.waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const plugin = app.plugins.plugins['editable-screenshots'];
    await plugin.store.details.flagEarlier('Captures/shot-0003.png');
    sidebar().detailsChanged('Captures/shot-0003.png');
  });
  await filter.selectOption('reviewVersions');
  await open.click();
  assert.equal(await modal.getByLabel('Last reviewed').inputValue(), '2025-03-16');
  assert.equal(await modal.getByLabel('Mark as outdated').isChecked(), true);
  await action('Preview').click();
  await action('Mark checked').waitFor();
  assert.equal(await action('Mark checked').isDisabled(), true);
  assert.equal(await action('Create separate image').count(), 0);
  await modal.getByRole('checkbox', { name: /I checked this version/ }).check();
  await action('Mark checked').click();
  await action('Mark checked').waitFor({ state: 'hidden' });
  await action('Preview').click();
  await action('Create separate image').waitFor();
  await action('Clear date').click();
  await modal.getByLabel('Mark as outdated').uncheck();
  await action('Save review').click();
  await action('Create separate image').waitFor({ state: 'hidden' });
  await close();
  await filter.selectOption('versions');
  await open.click();
  assert.equal(await modal.getByLabel('Last reviewed').inputValue(), '');
  assert.equal(await modal.getByLabel('Mark as outdated').isChecked(), false);
  await close();
}

// Use the checked version from checkDetails and another still, then edit the inserted PNG.
export async function checkComparison(page) {
  page.setDefaultTimeout(7500);
  const command = await page.evaluate(() => {
    const leaf = app.workspace.getLeavesOfType('markdown')[0];
    app.workspace.setActiveLeaf(leaf, { focus: true });
    leaf.view.editor.setCursor({ line: 1, ch: 0 });
    return app.commands.executeCommandById('editable-screenshots:create-screenshot-comparison');
  });
  assert.ok(command);
  const picker = page.locator('.es-comparison-sources');
  for (const [i, name] of ['shot-0003.png', 'shot-0002.png'].entries()) {
    const group = picker.getByRole('group', { name: 'View ' + (i + 1) });
    await group.getByRole('button', { name: 'Choose image…' }).click();
    await page.locator('.prompt-input').fill(name);
    await page.locator('.suggestion-item').first().click();
    if (!i) await group.getByLabel('Named versions').selectOption({ label: 'Before migration' });
    await group.locator('img').waitFor();
  }
  await page.getByRole('button', { name: 'Edit comparison', exact: true }).click();
  const editor = page.locator('.editable-screenshots-modal');
  const caption = editor.locator('.es-comparison-caption input');
  const layout = editor.getByLabel('Comparison layout');
  await caption.fill('Old configuration');
  await layout.selectOption('vertical');
  assert.equal(await editor.getByRole('button', { name: 'Add frame' }).count(), 0);
  const other = editor.getByRole('button', { name: 'View 2', exact: true });
  await other.click();
  assert.equal(await caption.inputValue(), 'After');
  await caption.fill('New configuration');
  await editor.getByRole('button', { name: 'Preview comparison' }).click();
  const preview = page.locator('.es-comparison-preview');
  await preview.locator('canvas').waitFor();
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  const save = editor.getByRole('button', { name: /^Save \(/ });
  await save.click();
  await editor.waitFor({ state: 'hidden' });
  const path = await page.evaluate(() => {
    const leaf = app.workspace.getLeavesOfType('markdown')[0];
    const plugin = app.plugins.plugins['editable-screenshots'];
    const shot = plugin.embeds.atCursor(leaf.view.file.path, leaf.view.editor.getValue(), { line: 1, ch: 1 });
    if (!shot) return '';
    plugin.editScreenshot(app.vault.getFileByPath(shot.path));
    return shot.path;
  });
  assert.match(path, /\.png$/);
  assert.equal(await caption.inputValue(), 'Old configuration');
  assert.equal(await layout.inputValue(), 'vertical');
  await other.click();
  assert.equal(await caption.inputValue(), 'New configuration');
  await caption.fill('Updated configuration');
  await save.click();
  await editor.waitFor({ state: 'hidden' });
  const result = await page.evaluate(async path => {
    const store = app.plugins.plugins['editable-screenshots'].store;
    const loaded = await store.load(path);
    for (const frame of loaded.frames) frame.image.close();
    return loaded.comparison;
  }, path);
  assert.deepEqual(result, { captions: ['Old configuration', 'Updated configuration'], layout: 'vertical' });
}
