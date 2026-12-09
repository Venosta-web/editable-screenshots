import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  // Build output, Node build scripts and the OCR benchmark (scripts/, ocr-benchmark/) are not plugin code.
  globalIgnores(['node_modules', 'main.js', 'esbuild.config.mjs', 'version-bump.mjs', 'language-data.mjs', 'tesseract-core-fix.mjs', 'tesseract-core-fix.d.mts', 'scripts', 'ocr-benchmark']),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs'],
        },
      },
    },
  },
]);
