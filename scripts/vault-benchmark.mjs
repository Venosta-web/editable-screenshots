// Linux desktop benchmark. Only launch a fresh, disconnected Obsidian process on a generated vault.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, cpus, release, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const { values } = parseArgs({ options: { 'fixture-only': { type: 'boolean' }, sidebar: { type: 'boolean' } } });
const sha = data => createHash('sha256').update(data).digest('hex');
const out = resolve('vault-benchmark');
const fixture = join(out, 'fixture.mjs');
await build({
  entryPoints: ['scripts/vault-fixture.ts'], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: fixture,
});
const { generate } = await import(pathToFileURL(fixture));
if (values['fixture-only']) {
  const root = mkdtempSync(join(out, 'sample-'));
  generate(root);
  console.log('Generated collection, expected.json and replacement.png in', root);
} else {
  const executable = process.env.OBSIDIAN_PATH;
  if (process.platform !== 'linux' || !executable || !existsSync(executable)) {
    throw new Error('Set OBSIDIAN_PATH to the installed Linux Obsidian executable. See CONTRIBUTING.md.');
  }
  const root = mkdtempSync(join(tmpdir(), 'screenshot-benchmark-'));
  try {
    await benchmark(root, executable);
  } finally {
    rmSync(root, { force: true, recursive: true, maxRetries: 3 });
  }
}

function snapshot(vault) {
  const hashes = {};
  let bytes = 0;
  for (const path of readdirSync(vault, { recursive: true, withFileTypes: true })) {
    if (!path.isFile()) continue;
    const file = join(path.parentPath, path.name);
    const name = file.slice(vault.length + 1);
    if (name.startsWith('.obsidian/')) continue;
    const data = readFileSync(file);
    hashes[name] = sha(data);
    bytes += data.length;
  }
  return { hashes, bytes };
}

function configure(root, vault) {
  const config = join(root, 'config', 'obsidian');
  const plugins = join(vault, '.obsidian');
  const id = 'editable-screenshots';
  mkdirSync(config, { recursive: true });
  mkdirSync(join(plugins, 'plugins', id), { recursive: true });
  const json = (file, value) => writeFileSync(file, JSON.stringify(value));
  json(join(config, 'obsidian.json'), {
    vaults: { '1090000000000000': { path: vault, ts: Date.now(), open: true } }, disableUpdate: true,
  });
  json(join(plugins, 'community-plugins.json'), [id]);
  json(join(plugins, 'core-plugins.json'), {});
  for (const name of ['main.js', 'styles.css', 'manifest.json']) copyFileSync(name, join(plugins, 'plugins', id, name));
  return config;
}

async function connect(child) {
  // Use only the ephemeral loopback endpoint announced by the process we just spawned.
  const endpoint = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Obsidian startup timed out')), 30000).unref();
    child.once('error', reject);
    child.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error('Obsidian exited during startup: ' + code));
    });
    child.stderr.on('data', data => {
      const url = /DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-z0-9-]+)/.exec(String(data));
      if (url) {
        clearTimeout(timeout);
        resolve(url[1]);
      }
    });
  });
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent('page');
  page.on('pageerror', error => console.error(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('Editable Screenshots')) console.error(message.text());
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  return page;
}

async function ready(page, vault) {
  await page.waitForFunction(path => window.app?.vault?.adapter.getBasePath() === path, vault);
  await page.waitForFunction(() => !!app.plugins?.plugins?.['editable-screenshots'] ||
    document.body.innerText.includes('Trust author and enable plugins'));
  const enable = page.getByText('Trust author and enable plugins', { exact: true });
  if (await enable.count()) await enable.click();
  await page.waitForFunction(() => {
    const notes = app.vault.getMarkdownFiles();
    return app.plugins?.plugins?.['editable-screenshots']?.store && app.workspace.layoutReady && notes.length === 150 &&
      notes.every(file => app.metadataCache.getFileCache(file)?.embeds?.length);
  });
  await page.waitForFunction(() => !document.querySelector('.modal'));
  await page.evaluate(async () => {
    const leaf = app.workspace.getLeaf();
    await leaf.openFile(app.vault.getFileByPath('Guides/procedure-0001.md'));
    await leaf.setViewState({ type: 'markdown', state: { file: 'Guides/procedure-0001.md', mode: 'source', source: true } });
  });
  await page.waitForSelector('.markdown-source-view .cm-content');
  // Match the same one-second settling period on every cold run.
  await page.waitForTimeout(1000);
  const { outputFiles } = await build({ entryPoints: ['scripts/vault-probe.mjs'], bundle: true, write: false });
  await page.evaluate(outputFiles[0].text);
  return page.evaluate(() => ({ pid: process.pid, userAgent: navigator.userAgent }));
}

function memory(pid) {
  const status = readFileSync(`/proc/${pid}/status`, 'utf8');
  return {
    rss: Number(/^VmRSS:\s*(\d+)/m.exec(status)[1]) / 1024,
    highWater: Number(/^VmHWM:\s*(\d+)/m.exec(status)[1]) / 1024,
  };
}

async function measure(page, pid, manifest, phase) {
  let peakMiB = memory(pid).rss;
  const timer = setInterval(() => {
    try {
      peakMiB = Math.max(peakMiB, memory(pid).rss);
    } catch {
      // A closed renderer will also reject the evaluation. Let the runner clean up the profile.
      clearInterval(timer);
    }
  }, 20);
  let report;
  try {
    report = await page.evaluate(args => window.measureVault(args),
      { editor: manifest.editor, olderThan: Date.parse(manifest.olderThan) });
  } finally {
    clearInterval(timer);
  }
  const { results, missing, samples, ...metrics } = report;
  assert.equal(metrics.reads.inspectForCollection, phase === 'cold' ? 1500 : phase === 'changed' ? 1 : 0,
    phase + ' image checks');
  if (phase === 'cold') assert.ok(metrics.thumbnails > 0 && metrics.thumbnails < 40);
  else assert.equal(metrics.thumbnails, phase === 'changed' ? 1 : 0, phase + ' thumbnail reads');
  assert.deepEqual(missing, manifest.missing);
  assert.equal(Object.keys(results).length, Object.keys(manifest.expected).length);
  for (const [path, expected] of Object.entries(manifest.expected)) {
    assert.deepEqual(results[path], expected, `${phase} usage or finding mismatch for ${path}`);
  }
  const rows = Object.values(results);
  const usage = {
    screenshots: rows.length, embeds: rows.reduce((sum, row) => sum + row.uses, 0),
    repeated: rows.filter(row => row.uses > 1).length,
    editorEmbeds: results[manifest.editor].uses, editorNotes: results[manifest.editor].notes,
  };
  const findings = {
    missing: missing.length, shared: rows.filter(row => row.notes > 1).length, unused: rows.filter(row => !row.uses).length,
    ...Object.fromEntries(['outside', 'missingOriginal', 'reversible', 'old', 'pending'].map(key =>
      [key, rows.filter(row => row[key]).length])),
  };
  const sorted = samples.toSorted((a, b) => a - b);
  const percentile = fraction => sorted[Math.ceil(sorted.length * fraction) - 1];
  return { phase, ...metrics, usage, findings, peakMiB, p50: percentile(.5), p95: percentile(.95), max: sorted.at(-1), samples };
}

async function benchmark(root, executable) {
  const manifest = generate(root);
  const vault = join(root, 'Vault');
  const config = configure(root, vault);
  const before = snapshot(vault);
  const child = spawn(executable, [
    '--user-data-dir=' + config, '--no-first-run', '--disable-updater', '--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--ozone-platform=headless', '--disable-gpu', '--remote-debugging-port=0',
  ], {
    env: { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), LANG: 'en_US.UTF-8' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const timeout = setTimeout(() => child.kill('SIGKILL'), 180000);
  try {
    const page = await connect(child);
    const { pid, userAgent } = await ready(page, vault);
    if (values.sidebar) {
      const { checkSidebar, checkDetails, checkComparison, checkCompactEditor, checkEditorSafety, checkExportReturn } = await import('./check-sidebar.mjs');
      await checkSidebar(page, manifest);
      assert.deepEqual(snapshot(vault).hashes, before.hashes, 'Unexpected vault changes');
      console.log('Sidebar checks passed. Vault contents unchanged.');
      await checkDetails(page);
      const after = snapshot(vault).hashes;
      const added = Object.keys(after).filter(path => !(path in before.hashes));
      const prefix = 'Captures/_originals/shot-0003.png.versions/';
      assert.equal(added.length, 2);
      assert.ok(added.includes(prefix + 'details.json'));
      assert.ok(added.some(path => path.startsWith(prefix) && path.endsWith('.bin') &&
        after[path] === before.hashes['Captures/shot-0003.png']));
      const versions = Object.fromEntries(added.map(path => [path, after[path]]));
      for (const path of added) delete after[path];
      assert.deepEqual(after, before.hashes, 'Unexpected changes after review');
      console.log('Review and version checks passed. Only the requested records were created.');
      await checkComparison(page);
      const saved = snapshot(vault).hashes;
      for (const [name, hash] of Object.entries(before.hashes)) {
        if (name.startsWith('Captures/')) assert.equal(saved[name], hash, name);
      }
      for (const path of added) assert.equal(saved[path], versions[path]);
      console.log('Comparison created, embedded, reopened and edited independently.');
      await checkCompactEditor(page);
      console.log('Compact editor checks passed.');
      await checkEditorSafety(page);
      console.log('Draft protection, permanent redaction and review checks passed.');
      await checkExportReturn(page);
      console.log('Export review resumed with updated findings.');
      return;
    }
    const machine = {
      cpu: cpus()[0].model, parallelism: availableParallelism(), linux: release(), memoryGiB: totalmem() / 2 ** 30,
      node: process.version, userAgent, pluginSha256: sha(readFileSync('main.js')),
    };
    await page.evaluate(() => window.prepareSidebar());
    const runs = [];
    for (const phase of ['cold', 'warm', 'changed']) {
      if (phase === 'changed') {
        const path = manifest.change;
        const prior = await page.evaluate(path => app.vault.getFileByPath(path).stat.mtime, path);
        const replacement = join(root, 'replacement.png');
        copyFileSync(replacement, join(vault, path));
        await page.waitForFunction(({ path, prior }) => {
          const file = app.vault.getFileByPath(path);
          return file && file.stat.mtime !== prior;
        }, { path, prior });
        before.hashes[path] = sha(readFileSync(replacement));
        manifest.expected[path].outside = true;
      }
      const run = await measure(page, pid, manifest, phase);
      runs.push(run);
      const { samples, ...summary } = run;
      console.log({ ...summary, interactions: samples.length });
      const after = snapshot(vault);
      const changed = Object.keys({ ...before.hashes, ...after.hashes }).filter(path => before.hashes[path] !== after.hashes[path]);
      assert.deepEqual(changed, [], 'Unexpected vault changes');
    }
    const report = {
      machine, fixture: manifest.version, bytes: before.bytes, changed: manifest.change,
      rendererPeakMiB: Math.max(memory(pid).highWater, ...runs.map(run => run.peakMiB)), runs,
    };
    const file = join(out, `report-${Date.now()}.json`);
    writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log('All usage, finding and write checks passed. Report:', file);
  } finally {
    clearTimeout(timeout);
    if (child.kill()) {
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      await once(child, 'close');
      clearTimeout(kill);
    }
  }
}
