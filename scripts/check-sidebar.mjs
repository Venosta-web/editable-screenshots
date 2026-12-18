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
    if (value === 'reversible' || value === 'outside') {
      assert.equal(await rows.first().locator('.es-browser-next').innerText(), 'Edit');
    }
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
  const inspect = rows.getByText('Open in note', { exact: true });
  await inspect.click();
  await page.locator('.suggestion-item').first().waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.suggestion-item').first().waitFor({ state: 'hidden' });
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
  const open = view.getByRole('button', { name: /Review (and versions|earlier versions) .*shot-0003/ });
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
  assert.equal(await open.innerText(), 'Review');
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
  const image = modal.locator('.es-version-image');
  assert.ok(await image.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  await action('Show version at actual size').click();
  assert.ok(await image.evaluate(el => el.scrollWidth > el.clientWidth));
  await action('Mark as sensitive').click();
  await modal.getByText('Contains sensitive information', { exact: true }).waitFor();
  await close();
  await open.click();
  await modal.getByText(/Reuse is blocked/).waitFor();
  await action('Preview').click();
  await action('Mark checked').waitFor();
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
  const source = editor.locator('.es-comparison-source-name');
  assert.equal(await source.innerText(), 'Captures/shot-0003.png · Before migration');
  await caption.fill('Old configuration');
  for (const width of [740, 760, 800, 1024]) {
    await page.setViewportSize({ width, height: 600 });
    assert.ok(await caption.evaluate(input => {
      const { right, top, height } = input.getBoundingClientRect();
      return document.elementFromPoint(right - 5, top + height / 2) === input;
    }), 'The layout selector covers the caption at ' + width + 'px');
  }
  await page.setViewportSize({ width: 760, height: 600 });
  await editor.locator('.modal-title').filter({ hasText: 'Edit comparison' }).waitFor();
  await layout.selectOption('vertical');
  assert.equal(await editor.getByRole('button', { name: 'Add frame' }).count(), 0);
  const other = editor.getByRole('button', { name: /^View 2( · |$)/ });
  assert.equal(await other.getAttribute('aria-label'), 'View 2 · Captures/shot-0002.png');
  await other.click();
  assert.equal(await source.innerText(), 'Captures/shot-0002.png');
  assert.equal(await caption.inputValue(), 'After');
  await caption.fill('New configuration');
  await editor.locator('.editable-screenshots-editor-bar').getByRole('button', { name: 'Preview comparison' }).click();
  const preview = page.locator('.es-comparison-preview');
  await preview.locator('canvas').waitFor();
  await page.keyboard.press('Escape');
  await preview.waitFor({ state: 'hidden' });
  const save = editor.getByRole('button', { name: /^Save \(/ });
  await save.click();
  await editor.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 800 });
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
  assert.equal(await source.count(), 0, 'Reopened comparisons are independent of their source paths');
  assert.equal(await other.getAttribute('aria-label'), 'View 2');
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

async function runAtEmbed(page, command, path, last = false) {
  await page.evaluate(({ command, path, last }) => {
    const leaf = app.workspace.getLeavesOfType('markdown')[0];
    app.workspace.setActiveLeaf(leaf, { focus: true });
    const ed = leaf.view.editor;
    ed.focus();
    const lines = ed.getValue().split('\n');
    const matches = line => line.includes(path);
    const line = last ? lines.findLastIndex(matches) : lines.findIndex(matches);
    if (line === -1) throw new Error(path);
    ed.setCursor({ line, ch: 5 });
    if (!app.commands.executeCommandById('editable-screenshots:' + command)) throw new Error(command);
  }, { command, path, last });
}

// Compact editor checks use the last of three embeds in this note, among 301 in the vault.
export async function checkCompactEditor(page) {
  const editor = page.locator('.editable-screenshots-modal');
  const open = command => runAtEmbed(page, command, 'Captures/shot-0001.png', true);
  const exposed = control => control.evaluate(el => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return [top + 2, top + height - 2].every(y => el.contains(document.elementFromPoint(left + width / 2, y)));
  });
  await page.setViewportSize({ width: 800, height: 600 });
  await open('write-screenshot-instructions');
  const panel = editor.locator('.editable-screenshots-instructions');
  const body = panel.locator('.editable-screenshots-instruction-body');
  const caption = panel.getByRole('textbox', { name: 'Caption', exact: true });
  const draft = 'Check the gateway\n'.repeat(12);
  await caption.fill(draft);
  const stage = editor.locator('.editable-screenshots-stage');
  await stage.focus();
  await page.keyboard.press('Control+Shift+b');
  await page.keyboard.press('Space');
  await editor.getByRole('button', { name: 'Replace screenshot' }).click();
  await page.getByText('From vault…', { exact: true }).click();
  await page.locator('.prompt-input').fill('shot-0002.png');
  await page.locator('.suggestion-item').first().click();
  await page.getByRole('button', { name: 'Apply alignment' }).click();
  await editor.locator('.editable-screenshots-replacement label').waitFor();
  assert.ok((await body.boundingBox()).height >= 96, 'Replacement controls squeezed the draft');
  const position = await body.evaluate(el => {
    el.scrollTop = 64;
    return el.scrollTop;
  });
  assert.ok(position > 0);
  const height = (await stage.boundingBox()).height;
  const showUsage = editor.getByRole('button', { name: /Show usage.*301 embeds/ });
  assert.ok(await exposed(showUsage), 'Usage is below the fold');
  await showUsage.click();
  const current = editor.locator('.editable-screenshots-usage [aria-current]');
  await current.waitFor();
  assert.ok(await exposed(current), 'Selected occurrence is out of view');
  assert.equal(await editor.locator('.es-usage-list li').count(), 301);
  assert.match(await editor.locator('.es-usage-list li').first().innerText(), /Selected/);
  assert.equal(await panel.isVisible(), false);
  const writing = editor.locator('.es-instructions-toggle');
  assert.equal(await writing.getAttribute('aria-pressed'), 'false');
  assert.ok(await exposed(editor.locator('button[aria-keyshortcuts="Control+S"]')), 'Usage pushed Save out of view');
  assert.ok((await stage.boundingBox()).height >= height, 'Usage shrank the work area');
  await page.keyboard.press('Escape');
  await caption.waitFor();
  assert.equal(await writing.getAttribute('aria-pressed'), 'true');
  assert.ok(await showUsage.evaluate(button => button === document.activeElement));
  assert.equal(await caption.inputValue(), draft);
  assert.equal(await body.evaluate(el => el.scrollTop), position);
  await editor.locator('.editable-screenshots-replacement input').check();
  assert.ok(await exposed(showUsage), 'Confirming the replacement hid the usage button');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });

  await page.setViewportSize({ width: 960, height: 640 });
  await open('extract-screenshot-text');
  const format = editor.locator('.editable-screenshots-extract .editable-screenshots-actions select');
  await format.waitFor();
  assert.ok(await exposed(format), 'Insert options are clipped');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await editor.waitFor({ state: 'hidden' });

  await open('use-documentation-template');
  const modal = page.locator('.editable-screenshots-documentation');
  const insert = modal.locator('.editable-screenshots-actions .mod-cta');
  await insert.waitFor();
  for (const [width, height] of [[1280, 800], [1024, 768], [620, 560]]) {
    await page.setViewportSize({ width, height });
    assert.ok(await exposed(insert), 'Template actions are clipped at ' + width + 'px');
  }
  await modal.getByRole('button', { name: 'Cancel' }).click();
  await modal.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 800 });
}

// Let Chromium resolve the theme's color spaces and composite translucent fills over the dialog.
function draftButtonContrast(button) {
  const context = document.createElement('canvas').getContext('2d');
  const luminance = color => {
    context.fillStyle = color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(context.getImageData(0, 0, 1, 1).data, channel => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const style = getComputedStyle(button);
  luminance(getComputedStyle(button.closest('.modal')).backgroundColor);
  const background = luminance(style.backgroundColor);
  const text = luminance(style.color);
  return (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05);
}

async function checkDraftContrast(page, dialog) {
  const setDark = dark => page.evaluate(enabled => {
    document.body.classList.toggle('theme-light', !enabled);
    document.body.classList.toggle('theme-dark', enabled);
  }, dark);
  const wasDark = await page.evaluate(() => document.body.classList.contains('theme-dark'));
  const buttons = [dialog.locator('button.mod-destructive'), dialog.locator('button.mod-cta')];
  await buttons[0].waitFor();
  try {
    for (const dark of [false, true]) {
      await setDark(dark);
      for (const button of buttons) {
        for (const hover of [false, true]) {
          if (hover) await button.hover();
          else await page.mouse.move(0, 0);
          await button.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
          const ratio = await button.evaluate(draftButtonContrast);
          assert.ok(ratio >= 4.5,
            `${await button.innerText()} in ${dark ? 'dark' : 'light'} mode${hover ? ' on hover' : ''} has ${ratio.toFixed(2)}:1 contrast`);
        }
      }
    }
  } finally {
    await setDark(wasDark);
  }
}

// The test deliberately redacts a shared image and inserts text in the disposable guide.
export async function checkEditorSafety(page) {
  const editor = page.locator('.editable-screenshots-modal');
  const dialog = page.locator('.es-unsaved');
  const ready = editor.locator('button[aria-keyshortcuts="Control+S"]:enabled');
  const button = name => page.getByRole('button', { name, exact: true });
  const noteText = () => page.evaluate(() => app.workspace.getLeavesOfType('markdown')[0].view.editor.getValue());
  const open = async command => {
    await runAtEmbed(page, command, 'Captures/shot-0003.png');
    await ready.waitFor();
  };
  const draft = 'Check VLAN 7 · München';
  await open('write-screenshot-caption');
  const toolbar = editor.locator('.editable-screenshots-editor-bar');
  const writing = toolbar.getByRole('button', { name: /^Instructions/ });
  const labels = toolbar.locator('.editable-screenshots-pins .editable-screenshots-button-label:visible');
  await labels.first().waitFor();
  assert.equal(await labels.count(), 6);
  assert.equal(await writing.getAttribute('aria-keyshortcuts'), 'Control+Shift+I');
  assert.equal(await writing.getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 1440, height: 900 });
  await writing.locator('kbd').waitFor();
  assert.equal(await writing.locator('kbd').innerText(), 'Ctrl+Shift+I');
  await writing.click();
  assert.equal(await writing.getAttribute('aria-pressed'), 'false');
  await page.setViewportSize({ width: 800, height: 600 });
  await labels.first().waitFor({ state: 'hidden' });
  await writing.click();
  assert.equal(await writing.getAttribute('aria-pressed'), 'true');
  await page.setViewportSize({ width: 1280, height: 800 });
  await labels.first().waitFor();
  const field = editor.getByRole('textbox', { name: 'Caption', exact: true });
  await field.fill(draft);
  await editor.getByText('Unsaved changes').waitFor();
  await editor.getByRole('button', { name: /^Save…/ }).click();
  await checkDraftContrast(page, dialog);
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  assert.equal(await field.inputValue(), draft);
  assert.ok(!(await noteText()).includes(draft));
  await field.press('Control+s');
  await dialog.getByRole('button', { name: 'Save and insert caption' }).click();
  await editor.waitFor({ state: 'hidden' });
  assert.equal((await noteText()).split(draft).length, 2);

  await page.evaluate(() => {
    app.plugins.plugins['editable-screenshots'].editScreenshot(app.vault.getFileByPath('Captures/shot-0003.png'));
  });
  const stage = editor.locator('.editable-screenshots-stage');
  await ready.waitFor();
  await stage.focus();
  await page.keyboard.press('Control+Shift+b');
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  const warning = editor.locator('.es-redaction-warning').getByText(/2 embeds in 1 note/);
  await warning.waitFor();
  await page.keyboard.press('Control+z');
  await warning.waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+Shift+z');
  await warning.waitFor();
  await page.keyboard.press('Control+s');
  await button('Redact everywhere').click();
  await editor.waitFor({ state: 'hidden' });
  await button('Review earlier versions').click();
  const details = page.locator('.editable-screenshots-details');
  await details.getByText('Versions to review').waitFor();
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });

  // Saving an ordinary mark on the redacted image should not repeat the privacy warning.
  await open('edit-screenshot');
  await stage.focus();
  await page.keyboard.press('Control+i');
  await page.keyboard.press('Space');
  await page.keyboard.press('Control+s');
  await button('Everywhere').waitFor();
  assert.equal(await page.locator('.es-redaction-warning:visible').count(), 0);
  await button('Everywhere').click();
  await editor.waitFor({ state: 'hidden' });
}

// Run last. Change an unresolved embed in the disposable guide without opening a folder picker.
export async function checkExportReturn(page) {
  const review = page.locator('.editable-screenshots-export');
  const run = () => page.evaluate(() => {
    const leaf = app.workspace.getLeavesOfType('markdown')[0];
    app.workspace.setActiveLeaf(leaf, { focus: true });
    return app.commands.executeCommandById('editable-screenshots:export-documentation-for-print');
  });
  await page.evaluate(() => {
    const ed = app.workspace.getLeavesOfType('markdown')[0].view.editor;
    ed.replaceRange('![[Captures/shot-0030.webp]]\n', { line: 1, ch: 0 });
  });
  const format = review.getByLabel('Export format');
  const layout = review.getByLabel('Screenshot sequences');
  assert.ok(await run());
  await format.selectOption('zip');
  await layout.selectOption('sheet');
  await review.getByRole('button', { name: 'Review before export' }).click();
  const missing = review.locator('.editable-screenshots-review-item').filter({ hasText: 'Missing/lost-0001.png' });
  const link = missing.getByRole('button');
  await link.waitFor();
  const destination = review.getByRole('button', { name: 'Choose destination…' });
  assert.ok(await destination.evaluate(el => {
    const { left, bottom, width } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, bottom - 2));
  }), 'Export actions are clipped');
  await link.click();
  await review.waitFor({ state: 'hidden' });
  const line = await page.evaluate(() => {
    const ed = app.workspace.getLeavesOfType('markdown')[0].view.editor;
    const { line } = ed.getCursor();
    const text = ed.getLine(line);
    if (text.includes('Missing/lost-0001.png')) {
      ed.replaceRange('![[Missing/rechecked.png]]', { line, ch: 0 }, { line, ch: text.length });
    }
    return text;
  });
  assert.match(line, /Missing\/lost-0001\.png/);
  assert.ok(await run());
  const report = review.locator('.editable-screenshots-export-review');
  await report.getByText('Missing/rechecked.png', { exact: true }).waitFor();
  assert.equal(await missing.count(), 0);
  assert.match(await report.innerText(), /ZIP archive · One contact sheet per sequence/);
  await review.getByRole('button', { name: 'Back to options' }).click();
  assert.equal(await format.inputValue(), 'zip');
  assert.equal(await layout.inputValue(), 'sheet');
  await review.getByRole('button', { name: 'Cancel' }).click();
  await review.waitFor({ state: 'hidden' });
  assert.ok(await run());
  await format.waitFor();
  assert.equal(await format.inputValue(), 'folder');
  assert.equal(await layout.inputValue(), 'stills');
  await page.keyboard.press('Escape');
}
