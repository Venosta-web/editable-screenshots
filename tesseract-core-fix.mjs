// Strips the Node branches out of the bundled Tesseract.js core before esbuild inlines it (ADR 0009).
//
// Emscripten builds the core to run in Node as well as in a browser: where `process` exists and isn't Electron's
// renderer, it reads files with `require("fs")` and random bytes with `require("crypto")`. The plugin runs the core in
// a Web Worker, which has no `process`, so those branches never run. They are text in main.js all the same, and
// Obsidian's review reports them as direct filesystem access. This removes them, so main.js holds no Node module use.

// Both the plugin build and the offline benchmark load these exact assets.
export const bundledTesseractFiles = {
  'tesseract-core': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract-worker': 'tesseract.js/dist/worker.min.js',
};

const patches = [
  // The Node check itself: the core never runs in Node.
  ['ca="object"==typeof process&&process.versions?.node&&"renderer"!=process.type', 'ca=!1'],
  // Reading the WASM and other files with fs.
  [/if\(ca\)\{var fs=require\("fs"\);.*?\}else if\(aa\|\|ba\)\{/s, 'if(aa||ba){'],
  // Random bytes from Node's crypto; the browser's crypto.getRandomValues below it stays.
  ['if(ca){var a=require("crypto");return b=>a.randomFillSync(b)}', ''],
  // Reading standard input with fs; Tesseract never asks for input.
  ['if(ca){var b=Buffer.alloc(256),c=0,d=process.stdin.fd;try{c=fs.readSync(d,b,0,256)}catch(f){if(f.toString().includes("EOF"))c=0;else throw f;}0<c&&(a=b.slice(0,c).toString("utf-8"))}else"undefined"', '"undefined"'],
];

/**
 * The Tesseract.js core without its Node branches. Throws when a patch no longer fits the core exactly once, so an
 * upgrade of tesseract.js-core can't silently bring `require("fs")` back.
 * @param {string} core
 * @returns {string}
 */
export function fixedCore(core) {
  let fixed = core;
  for (const [from, to] of patches) {
    const count = typeof from === 'string'
      ? fixed.split(from).length - 1
      : (fixed.match(new RegExp(from.source, `${from.flags}g`)) ?? []).length;
    if (count !== 1) {
      throw new Error(`tesseract-core-fix: expected one match of ${String(from).slice(0, 60)}…, found ${count}; review the patch`);
    }
    fixed = fixed.replace(from, () => to);
  }
  return fixed;
}

/**
 * The Node modules a built main.js requires, other than `obsidian`. The plugin must require none (ADR 0009).
 * @param {string} bundle
 * @returns {string[]}
 */
export function nodeRequires(bundle) {
  const names = [...bundle.matchAll(/require\(\s*\\?["'`]([^"'`\\]+)\\?["'`]\s*\)/g)].map((match) => match[1]);
  return [...new Set(names)].filter((name) => name !== 'obsidian');
}
