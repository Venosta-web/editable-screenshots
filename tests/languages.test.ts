import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { fixedWorkerScript } from '../src/ocr/workerFix';
import { bundledTesseractFiles, fixedCore, nodeRequires } from '../tesseract-core-fix.mjs';
import { languageFiles } from '../src/ocr/languageFiles';
import { isSecondLanguage, languageForHash, languageForInterface, languagesToRead, ocrLanguages } from '../src/ocr/languages';

const require = createRequire(import.meta.url);

describe('languagesToRead', () => {
  it('reads the interface language first, then English, by default', () => {
    expect(languagesToRead('auto', 'de')).toEqual(['deu', 'eng']);
    expect(languagesToRead('auto', 'pt-BR')).toEqual(['por', 'eng']);
  });
  it('reads English alone for English or an interface language without data', () => {
    expect(languagesToRead('auto', 'en')).toEqual(['eng']);
    expect(languagesToRead('auto', 'ja')).toEqual(['eng']);
    expect(languagesToRead('none', 'de')).toEqual(['eng']);
  });
  it('reads a chosen language whatever the interface', () => {
    expect(languagesToRead('fra', 'de')).toEqual(['fra', 'eng']);
  });
  it('accepts only known second languages', () => {
    expect(isSecondLanguage('deu')).toBe(true);
    expect(isSecondLanguage('eng')).toBe(false);
    expect(isSecondLanguage('xyz')).toBe(false);
    expect(languageForInterface('zh')).toBeNull();
  });
});

describe('Language data files', () => {
  it('pins every offered language', () => {
    expect(Object.keys(languageFiles).sort()).toEqual(ocrLanguages.map(({ code }) => code).sort());
  });
  it('pins the hashes of the installed packages, which the release attaches', () => {
    for (const [code, file] of Object.entries(languageFiles)) {
      const bytes = readFileSync(require.resolve(`@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`));
      expect({ code, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }).toEqual({ code, ...file });
    }
  });
  it('recognises an imported file by its hash', () => {
    expect(languageForHash(languageFiles.deu?.sha256 ?? '')).toBe('deu');
    expect(languageForHash('0'.repeat(64))).toBeNull();
  });
});

describe('fixedWorkerScript', () => {
  it('still fits the bundled Tesseract worker', () => {
    const script = readFileSync(require.resolve(bundledTesseractFiles['tesseract-worker']), 'utf8');
    expect(fixedWorkerScript(script)).not.toBe(script);
  });
  it('refuses a worker it was not written for', () => {
    expect(() => fixedWorkerScript('unrelated')).toThrow();
  });
});

describe('fixedCore', () => {
  const core = readFileSync(require.resolve(bundledTesseractFiles['tesseract-core']), 'utf8');
  it('removes every Node module use from the bundled Tesseract core', () => {
    const fixed = fixedCore(core);
    expect(nodeRequires(core)).toEqual(['fs', 'crypto']);
    expect(nodeRequires(fixed)).toEqual([]);
    expect(fixed).not.toMatch(/\bfs\.|randomFillSync|process\.stdin/);
  });
  it('leaves a core that still parses', () => {
    // Compiles without running it.
    expect(() => new Script(fixedCore(core))).not.toThrow();
  });
  it('refuses a core it was not written for', () => {
    expect(() => fixedCore('unrelated')).toThrow();
  });
});

describe('nodeRequires', () => {
  it('lists required modules other than obsidian', () => {
    expect(nodeRequires('require("obsidian");require(\'fs\');x=\\"require(\\"crypto\\")\\"')).toEqual(['fs', 'crypto']);
  });
});
