import { describe, expect, it } from 'vitest';
import { refreshImages, refreshedSource } from '../src/embeds';

const vault = 'app://2d6350/C:/Vault';
const saved = `${vault}/Attachments/Sample.png?1796721390885`;

describe('refreshedSource', () => {
  it('moves an image of the Screenshot to its current version', () => {
    expect(refreshedSource(`${vault}/Attachments/Sample.png?1796721322409`, saved)).toBe(saved);
  });
  it('leaves an image that already shows the current version', () => {
    expect(refreshedSource(saved, saved)).toBeNull();
  });
  it('leaves images of other files, even ones whose name starts the same', () => {
    expect(refreshedSource(`${vault}/Attachments/Other.png?1796721322409`, saved)).toBeNull();
    expect(refreshedSource(`${vault}/Attachments/Sample.png.png?1796721322409`, saved)).toBeNull();
    expect(refreshedSource(`${vault}/Sample.png?1796721322409`, saved)).toBeNull();
  });
  it('moves an image that was given the address without a modification time', () => {
    expect(refreshedSource(`${vault}/Attachments/Sample.png`, saved)).toBe(saved);
  });
  it('leaves an image without an address', () => {
    expect(refreshedSource(null, saved)).toBeNull();
    expect(refreshedSource('', saved)).toBeNull();
  });
});

// Just enough of an image and a document for refreshImages.
function fakeImage(src: string | null) {
  return {
    src,
    getAttribute(name: string) { return name === 'src' ? this.src : null; },
    setAttribute(name: string, value: string) { if (name === 'src') this.src = value; },
  };
}
function fakeDocument(images: ReturnType<typeof fakeImage>[]): Document {
  return { querySelectorAll: (selector: string) => (selector === 'img' ? images : []) } as unknown as Document;
}

describe('refreshImages', () => {
  it('redraws the embeds of the saved Screenshot in every window, popouts included', () => {
    const main = [fakeImage(`${vault}/Attachments/Sample.png?1`), fakeImage(`${vault}/Attachments/Other.png?1`)];
    const popout = [fakeImage(`${vault}/Attachments/Sample.png?1`), fakeImage(null)];
    expect(refreshImages([fakeDocument(main), fakeDocument(popout)], saved)).toBe(2);
    expect(main.map((image) => image.src)).toEqual([saved, `${vault}/Attachments/Other.png?1`]);
    expect(popout.map((image) => image.src)).toEqual([saved, null]);
  });
});
