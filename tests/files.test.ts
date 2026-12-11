import { describe, expect, it } from 'vitest';
import {
  fileNamePart, imageType, isScreenshotPath, pastedImageBaseName, pastedImageName, screenshotBaseName, validFolderName,
} from '../src/files';

describe('pastedImageBaseName', () => {
  it('stamps the local time the way Obsidian names a pasted image', () => {
    expect(pastedImageBaseName(new Date(2026, 0, 5, 7, 3, 9))).toBe('Pasted image 20260105070309');
  });
  it('is recognised as a pasted image name', () => {
    expect(pastedImageName.test(pastedImageBaseName(new Date()))).toBe(true);
  });
});

describe('file checks', () => {
  it('recognises screenshots and pasted images', () => {
    expect(isScreenshotPath('a/x.PNG')).toBe(true);
    expect(isScreenshotPath('a/x.gif')).toBe(false);
    expect(pastedImageName.test('Pasted image 20261207161700')).toBe(true);
    expect(pastedImageName.test('Pasted image 20261207161700 1')).toBe(true);
  });
  it('accepts one plain folder name', () => {
    expect(validFolderName('_originals')).toBe(true);
    expect(validFolderName('.original')).toBe(true);
    expect(validFolderName('a/b')).toBe(false);
    expect(validFolderName(' x')).toBe(false);
    expect(validFolderName('..')).toBe(false);
    expect(validFolderName('')).toBe(false);
  });
});

describe('screenshotBaseName', () => {
  const note = [
    '---',
    '# a YAML comment',
    'type: procedure',
    '---',
    '# Reset a password',
    'Intro',
    '## Requirements',
    '### Open the admin centre',
    '1. Sign in',
    '```powershell',
    '# Connect first',
    'Connect-ExchangeOnline',
    '```',
    '![[shot.png]]',
  ].join('\n');

  it('uses the nearest heading above the image', () => {
    expect(screenshotBaseName('Reset a password', note, 13)).toBe('Reset a password – Open the admin centre');
    expect(screenshotBaseName('Reset a password', note, 6)).toBe('Reset a password – Requirements');
  });
  it('ignores comments in code blocks and frontmatter', () => {
    expect(screenshotBaseName('X', '---\n# c\n---\ntext\n![[a.png]]', 4)).toBe('X');
  });
  it('does not repeat a heading that is the note title', () => {
    expect(screenshotBaseName('Reset a password', note, 5)).toBe('Reset a password');
  });
  it('strips characters a file name cannot hold', () => {
    expect(fileNamePart('**Step:** 1/2 [beta]')).toBe('Step 12 beta');
    expect(screenshotBaseName('', '', 0)).toBe('Screenshot');
  });
});

describe('imageType', () => {
  it('reads the MIME type from the extension, whatever its case, and takes PNG for anything else', () => {
    expect(imageType('a/k3f9.jpg')).toBe('image/jpeg');
    expect(imageType('Shot.JPEG')).toBe('image/jpeg');
    expect(imageType('x.WebP')).toBe('image/webp');
    expect(imageType('notes.txt')).toBe('image/png');
  });
});

