import esbuild from 'esbuild';
import process from 'node:process';
import { builtinModules, createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';

const production = process.argv[2] === 'production';

// `import text from 'inline:<package file>'` bundles that file as a string. The OCR worker and its WASM core load
// this way, because a community plugin must not download code after it is installed (ADR 0006).
const require = createRequire(import.meta.url);
const inlineText = {
  name: 'inline-text',
  setup(build) {
    build.onResolve({ filter: /^inline:/ }, (args) => ({
      path: require.resolve(args.path.slice('inline:'.length)),
      namespace: 'inline-text',
    }));
    build.onLoad({ filter: /.*/, namespace: 'inline-text' }, async (args) => ({
      contents: await readFile(args.path, 'utf8'),
      loader: 'text',
    }));
  },
};

const context = await esbuild.context({
  entryPoints: ['src/main.ts'],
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
  process.exit(0);
} else {
  await context.watch();
}
