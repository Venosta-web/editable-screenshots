import { describe, expect, it } from 'vitest';
import {
  fileNamePart, framesPaths, imageType, isInOriginalsFolder, originalPathsForFrames, sequencePathFor, sequenceRecordIn, isSequenceRecord, screenshotForFrames, isScreenshotPath, originalForMarks, originalPaths, pastedImageBaseName, pastedImageName,
  screenshotBaseName, screenshotForOriginal, validFolderName,
} from '../src/files';

describe('pastedImageBaseName', () => {
  it('stamps the local time the way Obsidian names a pasted image', () => {
    expect(pastedImageBaseName(new Date(2026, 0, 5, 7, 3, 9))).toBe('Pasted image 20260105070309');
  });
  it('is recognised as a pasted image name', () => {
    expect(pastedImageName.test(pastedImageBaseName(new Date()))).toBe(true);
  });
});

describe('originalPaths', () => {
  it('puts the Original and its marks in a folder beside the image', () => {
    expect(originalPaths('Attachments/Login – Step 1.png', '_originals')).toEqual({
      folder: 'Attachments/_originals',
      image: 'Attachments/_originals/Login – Step 1.png',
      marks: 'Attachments/_originals/Login – Step 1.json',
    });
  });
  it('keeps the layout of the Troubleshooting Atlas editor', () => {
    expect(originalPaths('Anhänge/Bild.v2.jpeg', '.original').marks).toBe('Anhänge/.original/Bild.v2.json');
  });
  it('works for an image at the vault root', () => {
    expect(originalPaths('shot.png', '_originals').image).toBe('_originals/shot.png');
  });
});

describe('file checks', () => {
  it('recognises Originals and screenshots', () => {
    expect(isInOriginalsFolder('a/_originals/x.png', '_originals')).toBe(true);
    expect(isInOriginalsFolder('a/x.png', '_originals')).toBe(false);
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

describe('pairing an Original with its marks and Screenshot', () => {
  const folder = 'Notes/Anhänge/_originals';

  it('finds the Original beside a marks JSON, whatever its image extension', () => {
    const files = [`${folder}/Login – Step.json`, `${folder}/Login – Step.webp`, `${folder}/Other.png`, `${folder}/Login – Step.txt`];
    expect(originalForMarks(`${folder}/Login – Step.json`, files)).toBe(`${folder}/Login – Step.webp`);
    expect(originalForMarks(`${folder}/Missing.json`, files)).toBeNull();
  });

  it('places the Screenshot beside the folder of Originals', () => {
    expect(screenshotForOriginal(`${folder}/Login.png`)).toBe('Notes/Anhänge/Login.png');
    expect(screenshotForOriginal('_originals/Login.png')).toBe('Login.png');
  });

  it('round-trips with originalPaths', () => {
    const paths = originalPaths('Notes/Shot 1.png', '_originals');
    expect(screenshotForOriginal(paths.image)).toBe('Notes/Shot 1.png');
    expect(originalForMarks(paths.marks, [paths.marks, paths.image])).toBe(paths.image);
  });
});

describe('framesPaths', () => {
  it('puts a Screenshot sequence’s Frames in a folder of their own inside the folder of Originals', () => {
    expect(framesPaths(originalPaths('Attachments/Setup – Step 1.webp', '_originals'))).toEqual({
      folder: 'Attachments/_originals/Setup – Step 1.frames',
      record: 'Attachments/_originals/Setup – Step 1.frames/sequence.json',
    });
    expect(framesPaths(originalPaths('shot.webp', '_originals'))?.folder).toBe('_originals/shot.frames');
    expect(framesPaths(originalPaths('shot.WEBP', '_originals'))?.folder).toBe('_originals/shot.frames');
  });
  it('gives no Frames to an image that can\'t be a Screenshot sequence, such as a PNG beside one of the same name', () => {
    expect(framesPaths(originalPaths('Attachments/Setup.png', '_originals'))).toBeNull();
    expect(framesPaths(originalPaths('Attachments/Setup.jpg', '_originals'))).toBeNull();
  });
  it('counts a Frame’s Original as an Original, and nothing deeper or elsewhere', () => {
    expect(isInOriginalsFolder('a/_originals/shot.frames/k3f9.png', '_originals')).toBe(true);
    expect(isInOriginalsFolder('a/shot.frames/k3f9.png', '_originals')).toBe(false);
    expect(isInOriginalsFolder('_originals/notes/x.png', '_originals')).toBe(false);
  });
});

describe('screenshotForFrames', () => {
  it('finds the Screenshot sequence a sequence.json belongs to', () => {
    const record = framesPaths(originalPaths('Attachments/Setup.webp', '_originals'))?.record ?? '';
    expect(isSequenceRecord(record)).toBe(true);
    expect(screenshotForFrames(record)).toBe('Attachments/Setup.webp');
    expect(screenshotForFrames(framesPaths(originalPaths('Setup.webp', '_originals'))?.record ?? '')).toBe('Setup.webp');
  });
  it('does not mistake a marks JSON for one', () => {
    expect(isSequenceRecord('Attachments/_originals/sequence.json')).toBe(false);
    expect(isSequenceRecord('Attachments/_originals/Setup.json')).toBe(false);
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

describe('originalPathsForFrames', () => {
  it('finds the Original paths of the sequence a sequence.json belongs to', () => {
    const originals = originalPaths('Attachments/Setup.webp', '_marks');
    const record = framesPaths(originals)?.record ?? '';
    expect(record).toBe(sequenceRecordIn('Attachments/_marks/Setup.frames'));
    expect(originalPathsForFrames(record)).toEqual(originals);
  });
});

describe('sequencePathFor', () => {
  it('gives the Screenshot its name with .webp, numbered when that is taken', async () => {
    const taken = new Set(['Attachments/Setup.webp', 'Attachments/Setup 1.webp']);
    const exists = async (path: string) => taken.has(path);
    expect(await sequencePathFor('Attachments', 'Setup', exists)).toBe('Attachments/Setup 2.webp');
    expect(await sequencePathFor('', 'Setup', exists)).toBe('Setup.webp');
  });
});
