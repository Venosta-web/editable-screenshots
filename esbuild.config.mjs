import esbuild from 'esbuild';
import process from 'node:process';
import { builtinModules, createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { bundledTesseractFiles, fixedCore, nodeRequires } from './tesseract-core-fix.mjs';

const production = process.argv[2] === 'production';

// `import text from 'inline:<asset>'` bundles that file as a string. The OCR worker and its WASM core load
// this way, because a community plugin must not download code after it is installed (ADR 0006). The core loses its
// Node branches on the way in, so main.js never mentions `require("fs")` (ADR 0009).
const require = createRequire(import.meta.url);
const inlineText = {
  name: 'inline-text',
  setup(build) {
    build.onResolve({ filter: /^inline:/ }, (args) => {
      const asset = args.path.slice('inline:'.length);
      return { path: require.resolve(bundledTesseractFiles[asset]), namespace: 'inline-text' };
    });
    build.onLoad({ filter: /.*/, namespace: 'inline-text' }, async (args) => {
      const text = await readFile(args.path, 'utf8');
      return { contents: /tesseract-core[^/\\]*\.js$/.test(args.path) ? fixedCore(text) : text, loader: 'text' };
    });
  },
};

// The plugin release ships main.js by itself, so keep the ZIP library's BSD notice in the bundle.
const zipLicense = await readFile(join(dirname(require.resolve('@zip.js/zip.js/package.json')), 'LICENSE'), 'utf8');
const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
  banner: { js: `/*! @zip.js/zip.js\n${zipLicense} */` },
  plugins: [inlineText],
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
  format: 'cjs',
  target: 'es2020',
  logLevel: 'info',
  sourcemap: production ? false : 'inline',
  treeShaking: true,
  outfile: 'main.js',
  minify: production,
});

if (production) {
  await context.rebuild();
  // child_process starts Windows OCR (ADR 0011); any other Node module, such as fs, must not reach main.js (ADR 0009).
  const required = nodeRequires(await readFile('main.js', 'utf8')).filter((name) => name !== 'child_process');
  if (required.length) {
    console.error(`main.js requires ${required.join(', ')}; the plugin may require only obsidian and child_process (ADRs 0009, 0011).`);
    process.exit(1);
  }
  process.exit(0);
} else {
  await context.watch();
}
