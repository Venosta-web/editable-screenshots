import { describe, expect, it, vi } from 'vitest';
import type { App, Setting, SettingDefinitionItem, SettingGroup } from 'obsidian';
import {
  batchLocations, changedEditImpact, changedSinceReview, currentFrameOrder, deferralForecast, deferralNotice, failedPreviewLabel, fileCheck, framePositions, groupedFiles,
  includedAfterRescan, nextReviewSummary, outstandingFiles, previewBreakdown, reviewReminder, recoveryAdvice, recoveryPaths, rescannedPreviews, reviewScope,
  movedFrames, previewActivity, previewChoice, previewExceptions, repeatableFolders, reportLabels, resultVerification, returningOriginals, reviewCheck, reviewPreviewAdvice, verificationAdvice,
} from '../src/burnInReview';
import { canDeferPreview, PreviewHistory, previewErrorOutcome, previewFailure, previewView, unopenedAfter, type PreviewOutcome } from '../src/pixelationPreview';
import { emptyAnnotations, serializeAnnotations } from '../src/marks';
import { ReviewError } from '../src/store/burnInDetails';
import { isSummaryShortcut, matchingFiles, matchIndex, matchNotice, reviewMatches, ReviewNavigation, reviewScrollDelta, screenshotSearchPaths } from '../src/reviewSearch';
import { shortcutLabel } from '../src/keys';
import { type ClearOriginals, ScreenshotStore } from '../src/store/store';
import { defaultStepStyle } from '../src/stepStyle';
import { FakeRenderer, fakeImage } from './support/fakeRenderer';
import { MemoryStorage } from './support/memoryStorage';
import { stringsFor } from '../src/i18n';
import {
  defaultSettings, folderControls, ownsBatchFocus, PreviewSession, readSettings, revealFile, SettingsTab, type SettingsHost, visibleSettingBelow,
} from '../src/settings';

const moveChoice = vi.hoisted(() => vi.fn<() => boolean | null>());
vi.mock('obsidian', () => ({
  ButtonComponent: class {
    buttonEl = { toggle: vi.fn(), setAttr: vi.fn() };
    setButtonText = vi.fn();
    onClick = vi.fn();
  },
  FuzzySuggestModal: class {},
  Modal: class {
    open() { (this as unknown as { done(answer: boolean | null): void }).done(moveChoice()); }
  },
  Notice: class {},
  PluginSettingTab: class { update = vi.fn(); },
  Platform: { isMacOS: false },
  getLanguage: () => 'en',
}));

const t = stringsFor('en');

function setup() {
  const settings = { ...defaultSettings };
  const indexing = { onChange: vi.fn(), setHere: vi.fn(), setupNeeded: vi.fn(), start: vi.fn() };
  const saveSettings = vi.fn();
  const tab = new SettingsTab({} as App, { settings, indexing, saveSettings } as unknown as SettingsHost);
  return { tab, settings, indexing, saveSettings };
}

// Follow Obsidian's search visibility rules without rendering its desktop controls.
function rows(items: SettingDefinitionItem[]): SettingDefinitionItem[] {
  return items.filter(({ visible }) => typeof visible === 'function' ? visible() : visible !== false)
    .flatMap((item) => 'type' in item && item.type !== 'page' ? rows(item.items ?? []) : [item]);
}

function page(tab: SettingsTab, title: string) {
  const entry = rows(tab.getSettingDefinitions()).find((item) => 'name' in item && item.name === title);
  if (!entry || !('type' in entry) || entry.type !== 'page') throw new Error(`Missing settings page: ${title}`);
  return rows(entry.items ?? []);
}

describe('Changing the Originals folder', () => {
  function migration() {
    const storage = new MemoryStorage();
    const settings = { ...defaultSettings, originalsFolder: 'Private' };
    const open = (saved = settings) => new ScreenshotStore(storage, new FakeRenderer(), () => ({
      ...saved, stepFallback: defaultStepStyle, legacyLineColour: saved.markColour,
    }));
    const store = open();
    const saveSettings = vi.fn();
    const tab = new SettingsTab({} as App, {
      store, settings, saveSettings, indexing: { onChange: vi.fn() },
    } as unknown as SettingsHost);
    const add = (dir: string) => {
      storage.put(dir + '/Private/shot.png', fakeImage(dir));
      storage.put(dir + '/Private/shot.json', serializeAnnotations({
        ...emptyAnnotations(), marks: [{ type: 'pixelate', x: 2, y: 4, w: 12, h: 6 }],
      }));
    };
    moveChoice.mockReset().mockReturnValue(true);
    const apply = () => tab['applyFolder'](t, 'NewLocation', () => {});
    return { storage, settings, store, saveSettings, add, apply, restart: () => open(readSettings(settings)) };
  }

  it('keeps an unsupported Original out of OCR and finished image reads after a partial move and restart', async () => {
    const { storage, settings, store, add, apply, restart } = migration();
    add('A');
    add('B');
    storage.put('A/Private/shot.json', '{"version":999,"marks":[]}');
    await apply();
    const previous = 'A/Private/shot.png';
    expect(await storage.exists(previous)).toBe(true);
    expect(await store.hasOriginal('B/shot.png')).toBe(true);
    expect(settings.originalsFolder).toBe('NewLocation');
    for (const current of [store, restart()]) {
      expect(await current.screenshotToRead(previous)).toBeNull();
      await expect(current.finishedImage(previous)).rejects.toThrow();
      await expect(current.details.read(previous)).rejects.toThrow();
      expect(current.isScreenshot('a/PRIVATE/shot.frames/1.png')).toBe(false);
      expect(current.isScreenshot('A/Private copy/shot.png')).toBe(true);
      expect(current.isScreenshot('Other/Private/shot.png')).toBe(true);
    }
  });

  it.each([true, false, null])('reviews newly synced folders before applying the second decision (%s)', async (answer) => {
    const { storage, settings, store, saveSettings, add, apply } = migration();
    add('A');
    moveChoice.mockImplementationOnce(() => { add('B'); return true; }).mockReturnValueOnce(answer);
    await apply();
    expect(moveChoice).toHaveBeenCalledTimes(2);
    expect(saveSettings).toHaveBeenCalledTimes(answer === null ? 0 : 1);
    expect(settings.originalsFolder).toBe(answer === null ? 'Private' : 'NewLocation');
    expect(settings.previousOriginalsFolders).toEqual(answer === null ? [] : ['A/Private', 'B/Private']);
    for (const dir of ['A', 'B']) {
      expect(await storage.exists(dir + '/Private/shot.png')).toBe(!answer);
      expect(await storage.exists(dir + '/NewLocation/shot.png')).toBe(!!answer);
      expect(store.isScreenshot(dir + '/Private/shot.png')).toBe(false);
    }
    expect((await store.clearOriginals(settings.previousOriginalsFolders)).count).toBe(2);
  });
});

describe('Editable Screenshots settings', () => {
  it('only moves focus at completion if the batch still owns it or focus has fallen back to the document', () => {
    const body = {};
    const documentElement = {};
    const folderSummary = {};
    const ownsFocus = (activeElement: unknown, removedFocusedControl = false) => ownsBatchFocus({
      ownerDocument: { body, documentElement, activeElement },
      contains: (element: unknown) => element === folderSummary,
    } as unknown as HTMLElement, removedFocusedControl);
    for (const target of [null, body, documentElement, folderSummary]) expect(ownsFocus(target)).toBe(true);
    for (const tagName of ['INPUT', 'SELECT', 'BUTTON', 'TEXTAREA']) expect(ownsFocus({ tagName })).toBe(false);
    const pane = { contains: () => true };
    expect(ownsFocus(pane)).toBe(false);
    expect(ownsFocus(pane, true)).toBe(true);
    expect(ownsFocus({ contains: () => false }, true)).toBe(false);
  });

  it('only follows a focused control below the report that was visible before it expanded', () => {
    const child = {};
    const control = {
      contains: (node: unknown) => node === child,
      getBoundingClientRect: () => ({ top: 380, left: 60, width: 120, height: 28 }),
    };
    const doc = { activeElement: control, elementFromPoint: vi.fn<() => object | null>(() => child) };
    const batch = {
      ownerDocument: doc, contains: () => false, getBoundingClientRect: () => ({ bottom: 370 }),
    } as unknown as HTMLElement;
    expect(visibleSettingBelow(batch)).toBe(control);
    expect(doc.elementFromPoint).toHaveBeenCalledWith(120, 394);
    doc.elementFromPoint.mockReturnValue(null);
    expect(visibleSettingBelow(batch)).toBeNull();
    doc.elementFromPoint.mockReturnValue({});
    expect(visibleSettingBelow(batch)).toBeNull();
    doc.elementFromPoint.mockReturnValue(child);
    doc.activeElement = { ...control, getBoundingClientRect: () => ({ top: 32, left: 60, width: 120, height: 28 }) };
    expect(visibleSettingBelow(batch)).toBeNull();
  });

  it('keeps a folder draft editable during a batch and requires an explicit Apply afterwards', () => {
    const saved = '_originals';
    const draft = 'Screenshot originals';
    expect(folderControls(saved, draft, 'batch')).toEqual({
      name: draft, valid: true, canEdit: true, canApply: false, waiting: true,
    });
    expect(folderControls(saved, draft, null)).toMatchObject({ name: draft, canApply: true, waiting: false });
    expect(folderControls(saved, draft, 'folder')).toMatchObject({ canEdit: false, canApply: false });
    for (const value of [null, saved, '', 'not/a/folder']) {
      expect(folderControls(saved, value, null).canApply).toBe(false);
    }
    expect(folderControls(saved, '', 'batch')).toMatchObject({ name: '', valid: false, canApply: false });
    expect(folderControls(saved, null, null).name).toBe(saved);
    for (const language of [t, stringsFor('de')]) {
      expect(language.folderDraft(saved)).toContain(saved);
      expect(language.folderDraft(saved)).toContain(language.settingFolderApply);
    }
  });

  it('distinguishes an approved batch from images whose permanent pixelation could not be verified', () => {
    const de = stringsFor('de');
    expect(t.burnFailed(1)).toBe('Couldn’t verify permanent pixelation for 1 Original');
    expect(t.burnFailed(3)).toContain('3 Originals');
    expect(de.burnFailed(1)).toContain('1 Original');
    expect(de.burnFailed(2)).toContain('2 Originale');
    expect(de.burnFailed(1)).not.toContain('bestätigt');
    expect(de.burnFailed(2)).toContain('überprüfen');
  });

  it('names the path field before the shortcut even if clipboard denial arrives after focus moved', () => {
    for (const [locale, shortcut] of [['en', 'Ctrl+C'], ['de', 'Strg+C']] as const) {
      const language = stringsFor(locale);
      const field = locale === 'en' ? 'Focus the path field' : 'Wechsle ins Pfadfeld';
      for (const key of [shortcutLabel(language, 'KeyC'), '⌘+C']) {
        const message = language.copyPathFailed(key);
        expect(message).toContain(field);
        expect(message.indexOf(field)).toBeLessThan(message.indexOf(key));
      }
      expect(shortcutLabel(language, 'KeyC')).toBe(shortcut);
    }
  });

  it('groups equal remedies in order and keeps retryable files separate from files awaiting a rescan', () => {
    const issues = new Map([
      ['a.json', { reason: 'missingImage', file: 'a.png' }],
      ['new.json', { reason: 'newer' }],
      ['b.json', { reason: 'missingImage', file: 'b.PNG' }],
      ['z.png', { reason: 'changed' }],
      ['a.png', { reason: 'changed' }],
    ] as const);
    for (const language of [t, stringsFor('de')]) {
      expect(groupedFiles([...issues.keys()], issues, language, new Set(['a.png']))).toEqual([
        { advice: language.recovery.missingImage, paths: ['a.json', 'b.json'] },
        { advice: language.recovery.newer, paths: ['new.json'] },
        { advice: language.recovery.changed, paths: ['z.png'] },
        { advice: language.reviewChangedNow, paths: ['a.png'] },
      ]);
      expect(groupedFiles(['z.png', 'a.png'], new Map(), language)).toEqual([
        { advice: '', paths: ['z.png'] }, { advice: '', paths: ['a.png'] },
      ]);
    }
  });

  it('links retries to the exact changed image or record, never another folder, frame or write failure', () => {
    const first = 'A/_originals/Setup.frames/z.png';
    const third = 'A/_originals/Setup.frames/a.png';
    const still = 'B/_originals/Sign in.png';
    const record = 'B/_originals/Sign in.json';
    const changed = changedSinceReview({
      paths: { failed: [first, third, still], skipped: ['C/sequence.json'], burned: [] },
      issues: new Map([
        [first, { reason: 'write' }], [third, { reason: 'changed', file: third }],
        [still, { reason: 'changed', file: record }],
      ]),
      changedEdits: new Map([['C/sequence.json', ['C/a.png', 'C/b.png']]]),
    });
    expect(changed.get(first)).toBeUndefined();
    expect(changed.get('B/_originals/Setup.frames/a.png')).toBeUndefined();
    expect(changed.get(third)).toBe(third);
    expect(changed.get(still)).toBe(record);
    expect(changed.get('C/b.png')).toBe('C/sequence.json');
    expect(changedSinceReview(null).size).toBe(0);
  });

  it('identifies each changed record once with the exact frames in sequence order', () => {
    const record = 'Notes/_originals/Setup.frames/sequence.json';
    const archive = 'Archive/_originals/Setup.frames/sequence.json';
    const issues = new Map([
      ['z.png', { reason: 'changed', file: record }],
      ['b.png', { reason: 'changed', file: archive }],
      ['a.png', { reason: 'changed', file: record }],
      ['c.png', { reason: 'changed', file: 'c.png' }],
    ] as const);
    for (const language of [t, stringsFor('de')]) {
      const groups = groupedFiles([...issues.keys()], issues, language, new Set(['a.png', 'z.png', 'c.png']));
      expect(groups).toEqual([
        { record, advice: language.recordChange(true, true), paths: ['z.png', 'a.png'] },
        { record: archive, advice: language.recordChange(false, false), paths: ['b.png'] },
        { advice: language.reviewChangedNow, paths: ['c.png'] },
      ]);
      const partial = groupedFiles(['z.png', 'a.png'], issues, language, new Set(['a.png']));
      expect(partial).toEqual([{ record, advice: language.recordChange(true, true), paths: ['z.png', 'a.png'] }]);
      expect(language.recordChange(true, false)).toMatch(/rescan|neu ein/i);
      expect(language.recordChange(true, true)).not.toMatch(/rescan|neu ein/i);
    }
  });

  it('directs people to the previews in the current review without asking them to cancel', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(verificationAdvice(new Set(), language)).toBe('');
      const frames = verificationAdvice(new Set(['frames']), language);
      expect(frames).toMatch(/pixelation covers the intended areas|richtigen Stellen verpixelt/);
      expect(language.retryPreview).not.toContain(language.burnSkip);
      expect(language.retryPreview).toContain(frames);
      expect(language.backToReview).not.toBe(language.backToReport);
      expect(verificationAdvice(new Set(['image']), language)).toBe(frames);
      expect(verificationAdvice(new Set(['image', 'frames']), language)).toBe(frames);
    }
  });

  it('counts failed frames once for inclusion and complete sequences once for deferral', () => {
    const frame = 'Guides/_originals/Setup.frames/';
    const still = 'Guides/_originals/Welcome.png';
    const current = { folder: 'Guides/_originals', previous: false, count: 4, screenshots: [
      { name: 'Welcome.png', totalFrames: 0, frames: [] },
      { name: 'Setup.webp', totalFrames: 4, frames: ['a', 'b', 'c'].map((name, i) => ({ number: i + 1, file: 'Setup.frames/' + name + '.png' })) },
    ] };
    const old = { folder: 'Old/_old', previous: true, count: 1, screenshots: [current.screenshots[0]!] };
    const failed = new Set([still, frame + 'b.png', frame + 'c.png', 'Old/_old/Welcome.png', 'Elsewhere/_originals/Welcome.png']);
    const all = previewExceptions([old, current], failed);
    expect(all).toMatchObject({ count: 4, deferCount: 5, frames: 3, stills: 1, previous: 1 });
    expect(all.consent).toEqual([
      { path: 'Old/_old/Welcome.png', previous: true },
      { path: still, previous: false },
      { path: frame + 'b.png', frame: 2, previous: false },
      { path: frame + 'c.png', frame: 3, previous: false },
    ]);
    expect(all.linked).toEqual([{ path: frame + 'a.png', frame: 1, sequence: 'Setup.webp' }]);
    expect([...all.shots]).toEqual([
      [still, { original: still, count: 1 }],
      [frame + 'b.png', { original: 'Guides/_originals/Setup.webp', count: 3 }],
    ]);
    expect(previewExceptions([old], failed)).toMatchObject({ count: 1, deferCount: 1, failed: [] });
    expect(previewExceptions([current], new Set())).toMatchObject({ count: 0, deferCount: 0 });
    expect(previewExceptions([], failed).count).toBe(0);
    for (const language of [t, stringsFor('de')]) {
      expect(language.includeUnseen(4)).toMatch(/4 Original/);
      expect(language.deferredContents(all.stills, all.frames, all.previous)).toMatch(/1 Screenshot.*3 Einzelbilder.*1 Original aus einem früheren|1 screenshot.*3 frames.*1 Original from a previous/);
      expect(language.deferredContents(0, 0, 2)).toMatch(/2 Originals from previous|2 Originale aus früheren/);
      expect(language.deferTogether(all.deferCount, all.remaining)).toMatch(/5 Original.*(nothing|nichts)/);
      expect(language.deferTogether(3, 1)).toMatch(/3 Original.*1 /);
      expect(language.deferTogether(1, 2)).toMatch(/1 Original .*(2 to approve|2 zu bestätigen)/);
      expect(language.linkedFrames).toMatch(/if you defer|wenn du/);
      expect(language.previewSelected(1, 3)).toMatch(/1 of 3 Originals|1 von 3 Originalen/);
      expect(deferralForecast(all, language)).toMatch(/^(If you defer|Wenn du zurückstellst).*3 (frames|Einzelbilder).*1 Original.*(unchanged|unverändert).*1 .*Setup.webp/);
      expect(language.withRemaining(language.deferGroup(all.deferCount), all.remaining)).toMatch(/5 Original.*0 (remain|verbleiben)/);
      expect(language.writeScope(5, 4)).toMatch(/5 Original.*4 (previews unavailable|Vorschauen nicht verfügbar)/);
      expect(language.retryTarget(3)).toMatch(/First of 3 failed|Erste von 3 fehlgeschlagenen/);
    }
  });

  it('distinguishes the sequence remainder from the grouped remainder after a failed frame', () => {
    const folder = 'Guides/_originals';
    const frames = [{ file: 'a.png', number: 1 }, { file: 'b.png', number: 3 }];
    const current = { folder, previous: false, count: 3, screenshots: [
      { name: 'Walkthrough.webp', frames, totalFrames: 4 }, { name: 'Still.png', frames: [], totalFrames: 0 },
    ] };
    const old = { folder: 'Archive/_old', previous: true, count: 1, screenshots: [{ name: 'Still.png', frames: [], totalFrames: 0 }] };
    const failed = new Set([folder + '/a.png']);
    const mixed = previewExceptions([current, old], failed);
    const shot = mixed.shots.get(folder + '/a.png')!;
    expect(mixed).toMatchObject({ count: 2, deferCount: 3, remaining: 1 });
    expect(previewExceptions([current], failed).remaining).toBe(1);
    for (const language of [t, stringsFor('de')]) {
      expect(language.withRemaining(language.deferSequence, 4 - shot.count)).toMatch(/2 (remain|verbleiben)$/);
      expect(language.withRemaining(language.deferGroup(mixed.deferCount), mixed.remaining)).toMatch(/3 Original.*1 (remains|verbleibt)$/);
      expect(deferralForecast(mixed, language)).toContain(language.deferredContents(0, 2, 1));
      expect(deferralForecast(previewExceptions([current], failed), language)).toContain(language.deferTogether(2, 1));
      expect(language.withRemaining(language.deferShot, 0)).toMatch(/0 (remain|verbleiben)$/);
      expect(language.ifDeferred(3)).toContain('3');
    }
  });

  it('keeps linked frames in the alternative and counts only unavailable previews in the current selection', () => {
    const folder = 'Guides/_originals';
    const frames = ['first', 'second', 'last'].map((file, i) => ({ file, number: i + 1 }));
    const current = { folder, previous: false, count: 3, screenshots: [{ name: 'Walkthrough.webp', frames, totalFrames: 3 }] };
    const previous = { folder: 'Archive/_old', previous: true, count: 1, screenshots: [{ name: 'Other.png', frames: [], totalFrames: 0 }] };
    const pending = previewExceptions([current, previous], new Set([folder + '/second']));
    expect(pending).toMatchObject({ count: 2, deferCount: 4, remaining: 0 });
    for (const language of [t, stringsFor('de')]) {
      expect(deferralForecast(pending, language)).toContain(language.linkedDeferral(1, 'Walkthrough.webp', 1));
      expect(language.writeScope(4, pending.count)).toMatch(/4 Original.*2 (previews unavailable|Vorschauen nicht verfügbar)/);
      expect(language.writeScope(1, 1)).toMatch(/1 (preview unavailable|Vorschau nicht verfügbar)/);
      expect(language.writeScope(1, 0)).not.toMatch(/unavailable|nicht verfügbar/);
      expect(language.findIncluded(0, 0)).toMatch(/0 (included matches|enthaltene Treffer)/);
      expect(deferralForecast(previewExceptions([current], new Set()), language)).toBe('');
    }
  });

  it('omits empty activity when all current previews are exceptions and restores progress on retry', () => {
    for (const language of [t, stringsFor('de')]) {
      const outcomes = new Map<string, PreviewOutcome>([['a', 'failed'], ['b', 'failed']]);
      const activity = (total: number, previous = 1) =>
        previewActivity(total, previous, reviewPreviewAdvice(outcomes, 'retry', language), language);
      expect(activity(3)).toBe('');
      expect(activity(2, 0)).toBe('');
      expect(activity(4)).toBe(language.previewSelected(0, 4) + ' · ' + language.leftToPreview(1));
      outcomes.set('b', 'changed');
      expect(activity(3)).toBe('');
      outcomes.set('b', 'clipped');
      expect(activity(3)).toBe(language.previewSelected(1, 3) + ' · ' + language.leftToPreview(0));
      outcomes.set('a', 'opened');
      expect(activity(3)).toBe(language.previewSelected(2, 3) + ' · ' + language.leftToPreview(0));
      expect(activity(2, 0)).toBe(language.previewProgress(2, 2) + ' · ' + language.leftToPreview(0));
    }
  });

  it('distinguishes unopened previews from files with no usable preview', () => {
    for (const language of [t, stringsFor('de')]) {
      const outcomes = new Map<string, PreviewOutcome>();
      const activity = () => previewActivity(20, 17, reviewPreviewAdvice(outcomes, 'initial', language), language);
      expect(activity()).toMatch(/0 (of|von) 20.*3 (left to preview|Vorschauen übrig)/);
      outcomes.set('A', 'failed');
      outcomes.set('B', 'clipped');
      expect(activity()).toMatch(/1 (of|von) 20.*1 (left to preview|Vorschau übrig)/);
      outcomes.set('A', 'opened');
      outcomes.set('C', 'opened');
      expect(activity()).toMatch(/3 (of|von) 20.*0 (left to preview|Vorschauen übrig)/);
    }
  });

  it('keeps the result conditional for both deferral actions and out of consent', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(language.consentEffect).toMatch(/approval starts pixelation|Bestätigung startet die Verpixelung/);
      expect(language.consentEffect).not.toMatch(/unchanged|defer|zurückstell|unverändert/i);
      expect(language.deferredContents(0, 0, 1)).toMatch(/^(If you defer|Wenn du zurückstellst).*1 Original/);
      expect(language.deferTogether(2, 1)).toMatch(/^(If you defer|Wenn du zurückstellst).*2 Original/);
    }
  });

  it('lists every older frame for consent and limits linked frames to the active failed sequence', () => {
    const shot = { name: 'Image.webp', totalFrames: 5, frames: [{ number: 2, file: 'a.png' }, { number: 5, file: 'b.png' }] };
    const old = { folder: 'Vault/_old', previous: true, count: 2, screenshots: [shot] };
    const current = { ...old, folder: 'Vault/_originals', previous: false };
    const failed = new Set(['Vault/_originals/b.png']);
    const result = previewExceptions([old, current], failed);
    expect(result.remaining).toBe(0);
    expect(result.consent.map((file) => [file.path, file.frame])).toEqual([
      ['Vault/_old/a.png', 2], ['Vault/_old/b.png', 5], ['Vault/_originals/b.png', 5],
    ]);
    expect(result.linked).toEqual([{ path: 'Vault/_originals/a.png', frame: 2, sequence: 'Image.webp' }]);
    expect(previewExceptions([old], failed).linked).toEqual([]);
    expect(previewExceptions([current], new Set()).consent).toEqual([]);
  });

  it('keeps unresolved reads through a rescan or a deferred batch, until retry succeeds or the file leaves the scope', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const still = 'Guides/_originals/Welcome.png';
    session.remember(still, 'failed');
    session.remember('gone', 'failed');
    session.rescan({ pendingPaths: [still], frames: new Map() }, '_originals', null);
    expect([...session.unresolved]).toEqual([still]);
    const batch = { deferred: [still], paths: { burned: [], failed: [], skipped: [] } };
    session.clear(batch);
    expect([...session.unresolved]).toEqual([still]);
    session.remember(still, 'opened');
    expect(session.unresolved.size).toBe(0);
  });

  it('requires fresh consent after both the preview and the approved write fail', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const failed = '_originals/A.png';
    const burned = '_originals/B.png';
    session.remember(failed, 'failed');
    session.remember(burned, 'failed');
    session.clear({ paths: { burned: [burned], failed: [failed], skipped: [] } });
    const folders = [{ folder: '_originals', previous: false, count: 1, screenshots: [{ name: 'A.png', frames: [], totalFrames: 0 }] }];
    expect([...session.unresolved]).toEqual([failed]);
    expect(previewExceptions(folders, session.unresolved).consent.map(file => file.path)).toEqual([failed]);
  });

  it('requires explicit consent again for a new failure, even when the number of exceptions stays the same', () => {
    const failures = new Set<string>();
    const folders = [
      { previous: false, folder: '_originals', count: 2, screenshots: ['A.png', 'B.png'].map((name) => ({ name, frames: [], totalFrames: 0 })) },
      { previous: true, folder: '_old', count: 1, screenshots: [{ name: 'C.png', frames: [], totalFrames: 0 }] },
    ];
    const checkbox = { checked: false, addEventListener: vi.fn() };
    const label = { createEl: vi.fn(() => checkbox), createSpan: () => ({ setText: vi.fn() }) };
    const details = { createEl: () => ({ id: 'files', createSpan: vi.fn() }), createDiv: () => ({ empty: vi.fn() }), addEventListener: vi.fn() };
    const effect = { setText: vi.fn() };
    const consentText = vi.fn<(options: { text: string; attr: { id: string } }) => void>();
    const group = { createSpan: consentText, createEl: (tag: string) => tag === 'details' ? details : label, createDiv: () => ({ createDiv: () => effect }),
      toggle: vi.fn(), hide: vi.fn(), empty: vi.fn() };
    const removeClass = vi.fn();
    const container = { createDiv: () => group, removeClass } as unknown as HTMLElement;
    const render = () => previewChoice(container, folders, t, failures, vi.fn(), vi.fn());
    const choice = render();
    const consent = consentText.mock.calls[0]![0];
    expect(consent.text).toBe(t.consentEffect);
    expect(label.createEl).toHaveBeenCalledWith('input', { type: 'checkbox', attr: { 'aria-describedby': consent.attr.id } });
    expect(effect.setText).toHaveBeenLastCalledWith(t.deferredContents(0, 0, 1));
    expect(removeClass).toHaveBeenCalledWith('has-exception-files');
    expect(choice.allows()).toBe(false);
    checkbox.checked = true;
    choice.refresh(false);
    expect(choice.allows()).toBe(true);
    failures.add('_originals/A.png');
    choice.refresh(false);
    expect(effect.setText).toHaveBeenLastCalledWith(t.deferredContents(1, 0, 1));
    expect(choice.allows()).toBe(false);
    checkbox.checked = true;
    failures.clear();
    failures.add('_originals/B.png');
    choice.refresh(false);
    expect(choice.allows()).toBe(false);
    checkbox.checked = true;
    expect(render().allows()).toBe(false);
    folders.pop();
    const current = render();
    expect(current.allows()).toBe(false);
    failures.clear();
    current.refresh(false);
    expect(effect.setText).toHaveBeenLastCalledWith('');
    expect(current.allows()).toBe(true);
  });

  it('blocks the whole stale review through successful retries until a new scan', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const changed = 'A/_originals/Welcome.png';
    const other = 'B/_originals/Welcome.png';
    expect(session.remember(changed, 'changed')).toBe('changed');
    expect(session.requiresRescan).toBe(true);
    expect(session.remember(other, 'opened')).toBe('opened');
    expect(session.remember(changed, 'failed')).toBe('changed');
    expect(session.remember(changed, 'opened')).toBe('changed');
    expect(session.requiresRescan).toBe(true);
    session.rescan({ pendingPaths: [other, changed], frames: new Map() }, '_originals', null);
    expect([...session.paths]).toEqual([changed]);
    expect(session.requiresRescan).toBe(false);
    expect(session.remember(changed, 'opened')).toBe('opened');
  });

  it('keeps scan positions historical until a successful rescan, including unchanged positions', () => {
    const file = 'Guides/_originals/Setup.frames/a.png';
    const frames = (number: number) => new Map([[file, { number, total: 4, name: 'Setup.webp' }]]);
    for (const language of [t, stringsFor('de')]) {
      const session = new PreviewSession({} as App, {} as ScreenshotStore, language);
      const positions = (n: number) => framePositions(file, frames(3), frames(n), reportLabels(language, session.requiresRescan));
      expect(positions(2)?.role).toContain(language.currentPosition);
      session.remember(file, 'changed');
      expect(positions(2)).toEqual({
        role: language.scanPosition + ' · ' + language.reviewFrames([2], 4),
        approval: language.approvedPosition + ' · ' + language.reviewFrames([3], 4),
      });
      expect(positions(3)?.role).toContain(language.scanAndApproval);
      session.remember(file, 'opened');
      expect(positions(2)?.role).not.toContain(language.currentPosition);
      session.rescan({ pendingPaths: [file], frames: frames(4) }, '_originals', null);
      expect(positions(4)?.role).toBe(language.currentPosition + ' · ' + language.reviewFrames([4], 4));
    }
  });

  it('only treats confirmed file or record changes as stale, leaving transient failures retryable', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    for (const reason of ['changed', 'invalid', 'newer', 'unsupported'] as const) {
      expect(previewErrorOutcome(new ReviewError({ reason }))).toBe('changed');
    }
    for (const error of [new ReviewError({ reason: 'access' }), new ReviewError({ reason: 'missingImage' }), new Error('decode')]) {
      expect(previewErrorOutcome(error)).toBe('failed');
      expect(session.remember('A', previewErrorOutcome(error))).toBe('failed');
      expect(session.requiresRescan).toBe(false);
      expect(session.remember('A', 'opened')).toBe('opened');
    }
  });

  it('prioritizes stale files, then temporary failures and clipped images, with localized recovery steps', () => {
    for (const language of [t, stringsFor('de')]) {
      const states = new Map<string, PreviewOutcome>();
      const advice = () => reviewPreviewAdvice(states, 'rescan', language);
      expect(advice()).toEqual({ text: language.rescanPreview, rescan: false, target: undefined, opened: 0, checks: { changed: 0, failed: 0, clipped: 0 } });
      states.set('B', 'failed');
      states.set('C', 'opened');
      states.set('A', 'changed');
      expect(advice()).toEqual({ text: language.reviewStale, rescan: true, target: 'A', opened: 1, checks: { changed: 1, failed: 1, clipped: 0 } });
      states.delete('A');
      expect(advice()).toEqual({ text: language.reviewPreviewFailed, rescan: true, target: 'B', opened: 1, checks: { changed: 0, failed: 1, clipped: 0 } });
      expect(language.reviewStale).not.toContain(language.burnSkip);
      expect(language.reviewStale).toContain(language.checkAgain);
      expect(language.endReview).toMatch(/End review and go to Rescan|Prüfung beenden.*Ordner neu einlesen/);
      expect(language.reviewRescanFallback).toContain(language.burnSkip);
      expect(language.reviewRescanFallback).toContain(language.checkAgain);
      states.set('B', 'clipped');
      expect(advice()).toEqual({ text: language.checkCrop, rescan: false, target: 'B', opened: 2, checks: { changed: 0, failed: 0, clipped: 1 } });
      expect(language.checkCrop).toContain(language.showFullImage);
      states.set('B', 'opened');
      expect(advice()).toEqual({ text: language.verifyPixelation, rescan: false, target: undefined, opened: 2, checks: { changed: 0, failed: 0, clipped: 0 } });
    }
  });

  it('offers the full view only when the saved crop hides some or all of a pixelation', () => {
    const image = { width: 480, height: 240 };
    const crop = { x: 120, y: 60, w: 150, h: 100 };
    const full = { x: 0, y: 0, w: image.width, h: image.height };
    const state = emptyAnnotations();
    state.marks.push({ type: 'pixelate', ...crop });
    expect(previewView(state, image, true)).toEqual({ view: full, showHidden: false, outcome: 'opened' });
    state.crop = crop;
    expect(previewView(state, image, true)).toEqual({ view: crop, showHidden: false, outcome: 'opened' });
    for (const point of [{ x: 119 }, { y: 59 }, { x: 121 }, { y: 61 }, { x: 300 }]) {
      state.marks[0] = { type: 'pixelate', ...crop, ...point };
      expect(previewView(state, image, false)).toEqual({ view: crop, showHidden: false, outcome: 'clipped' });
      expect(previewView(state, image, true)).toEqual({ view: full, showHidden: true, outcome: 'full' });
      expect(state.crop).toEqual(crop);
    }
  });

  it('counts the full image and crop once, and invalidates a full visit after a failed recheck', () => {
    const nav = new ReviewNavigation(true);
    const advice = () => reviewPreviewAdvice(nav.outcomes, 'initial', t);
    nav.recordPreview('still', 'clipped');
    expect(advice()).toMatchObject({ checks: { clipped: 1 }, target: 'still', opened: 1 });
    nav.recordPreview('still', 'full');
    expect(nav.recordPreview('still', 'clipped')).toBe('full');
    expect(advice()).toMatchObject({ checks: { failed: 0, clipped: 0, changed: 0 }, target: undefined, opened: 1 });
    nav.recordPreview('still', 'failed');
    expect(advice()).toMatchObject({ checks: { failed: 1 }, target: 'still', opened: 0 });
    expect(nav.failedRechecks.has('still')).toBe(true);
    expect(nav.recordPreview('still', 'clipped')).toBe('clipped');
    expect(advice().checks.clipped).toBe(1);
    nav.recordPreview('still', 'full');
    nav.recordPreview('still', 'changed');
    expect(advice()).toMatchObject({ opened: 0, text: t.reviewStale });
  });

  it('separates unavailable previous-folder previews from temporary failures, even with other problems', () => {
    for (const language of [t, stringsFor('de')]) {
      const checks = { changed: 0, failed: 1, clipped: 0 };
      expect(previewBreakdown(1, 0, language, checks)).toBe(language.previewUnavailable(1) + ' · ' + language.previewFailures(1));
      expect(previewBreakdown(1, 0, language)).toBe(language.previewUnavailable(1));
      expect(previewBreakdown(0, 0, language, { ...checks, failed: 2 })).toBe(language.previewFailures(2));
      expect(previewBreakdown(0, 0, language, { ...checks, changed: 1, clipped: 2 })).toBe([
        language.previewChanges(1), language.previewFailures(1), language.previewCrops(2),
      ].join(' · '));
      expect(previewBreakdown(0, 0, language)).toBe('');
      expect(language.previewFailures(2)).toMatch(/2 previews failed|2 Vorschauen fehlgeschlagen/);
      expect(language.deferWarning).toMatch(/previous folders|früheren Ordnern/);
    }
  });

  it('combines only matching returning and unavailable sets and keeps failures separate', () => {
    for (const language of [t, stringsFor('de')]) {
      for (const n of [1, 2, 3]) {
        const combined = previewBreakdown(n, n, language, { failed: 1, changed: 0, clipped: 0 });
        expect(combined).toBe([language.returningWithoutPreview(n), language.previewFailures(1)].join(' · '));
        expect(combined).toMatch(/without (a preview|previews)|ohne Vorschau/);
        expect(combined).toContain(language.returningCount(n));
      }
      const subset = previewBreakdown(3, 1, language);
      expect(subset).toContain(language.previewUnavailable(3));
      expect(subset).toContain(language.returningCount(1));
      expect(subset).not.toContain(language.returningWithoutPreview(3));
      expect(previewBreakdown(2, 2, language)).toContain(language.returningWithoutPreview(2));
    }
  });

  it('keeps exclusion resets with the folder count and privacy beside approval, even during recovery', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(deferralNotice(0, language)).toBe('');
      for (const count of [1, 3]) {
        expect(deferralNotice(count, language)).toBe(language.deferredFiles(count) + '. ' + language.cancelResets);
      }
      for (const rescan of [false, true]) {
        const footer = reviewReminder(2, 3, true, rescan, language) + (rescan ? language.reviewRescanFallback : '');
        expect(footer.split(language.burnSkip)).toHaveLength(2);
        expect(footer).not.toContain(language.deferredFiles(3));
        expect(footer).not.toContain(language.cancelResets);
        expect(footer).toContain(language.keepPrivate);
      }
      expect(reviewReminder(0, 0, false, false, language)).toBe('');
      expect(reviewReminder(1, 0, false, false, language)).toContain(language.verifyPrevious);
      expect(reviewReminder(0, 2, true, false, language)).toBe(language.keepPrivate);
      expect(reviewReminder(2, 1, true, true, language)).toBe(language.keepPrivate);
      expect(reviewReminder(2, 1, true, false, language)).toContain(language.deferFromReview);
      expect(reviewReminder(2, 1, true, true, language)).not.toContain(language.deferFromReview);
      expect(reviewReminder(2, 1, true, true, language)).not.toContain(language.burnSkip);
      expect(reviewReminder(0, 1, true, false, language)).not.toContain(language.deferFromReview);
      expect(reviewReminder(1, 0, false, false, language)).not.toContain(language.deferFromReview);
    }
  });

  it('counts unique previews and targets the first remaining failure by path, including duplicate names', () => {
    const first = 'A/_originals/Welcome.png';
    const second = 'B/_originals/Welcome.png';
    const states = new Map<string, PreviewOutcome>([[first, 'failed'], [second, 'failed']]);
    const advice = () => reviewPreviewAdvice(states, 'initial', t);
    expect(advice()).toMatchObject({ target: first, checks: { failed: 2 }, opened: 0 });
    states.set(first, 'opened');
    states.set(first, 'opened');
    expect(advice()).toMatchObject({ target: second, checks: { failed: 1 }, opened: 1 });
    states.set(second, 'opened');
    expect(advice()).toMatchObject({ target: undefined, checks: { failed: 0, clipped: 0, changed: 0 }, opened: 2, text: t.verifyPixelation });
    states.set(first, 'failed');
    expect(advice()).toMatchObject({ target: first, checks: { failed: 1 }, opened: 1 });
    for (const language of [t, stringsFor('de')]) {
      expect(language.previewProgress(1, 7)).toMatch(/1 (of|von) 7/);
      expect(language.previewFailures(2)).toContain('2');
    }
  });

  it('targets each temporary failure directly without sending the reviewer through Go to file', () => {
    for (const language of [t, stringsFor('de')]) {
      const states = new Map<string, PreviewOutcome>([['frame', 'failed'], ['still', 'failed']]);
      for (const path of ['frame', 'still']) {
        const { target, text } = reviewPreviewAdvice(states, 'retry', language);
        expect(target).toBe(path);
        expect(text).toBe(language.reviewPreviewFailed);
        expect(text).not.toContain(language.goToPreview);
        expect(text).not.toContain(language.burnSkip);
        states.set(path, 'opened');
      }
    }
  });

  it('keeps the previous approval distinct from a change that blocks the current review', () => {
    for (const language of [t, stringsFor('de')]) {
      for (const historical of [language.changedSinceApproval, language.recordChangedSinceApproval]) {
        expect(historical).toMatch(/last approval|letzten Bestätigung/);
        expect(historical).not.toMatch(/blocked|gesperrt/);
      }
      expect(language.reviewStale).toMatch(/during this review.*Approval blocked|während dieser Prüfung.*Bestätigung gesperrt/);
    }
  });

  it('labels the count for the current review, including zero and a single available preview', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(language.previewProgress(0, 7)).toMatch(/0 of 7 previews opened in this review|0 von 7 Vorschauen in dieser Prüfung geöffnet/);
      expect(language.previewProgress(1, 1)).toMatch(/1 of 1 preview |1 von 1 Vorschau /);
    }
  });
  it('explains a decrease only when a previously opened file fails, through repeated errors until recovery', () => {
    const navigation = new ReviewNavigation(true);
    navigation.recordPreview('first', 'failed');
    expect(navigation.failedRechecks.size).toBe(0);
    navigation.recordPreview('second', 'opened');
    navigation.recordPreview('third', 'clipped');
    navigation.recordPreview('second', 'failed');
    navigation.recordPreview('second', 'failed');
    navigation.recordPreview('third', 'changed');
    expect([...navigation.failedRechecks]).toEqual(['second', 'third']);
    navigation.recordPreview('second', 'opened');
    expect([...navigation.failedRechecks]).toEqual(['third']);
    expect(reviewPreviewAdvice(navigation.outcomes, 'initial', t)).toMatchObject({ target: 'third', opened: 1 });
    expect(new ReviewNavigation(true).failedRechecks.size).toBe(0);
  });

  it('offers the same folders only for an exact match of previously deferred Originals', () => {
    const still = { name: 'Welcome.png', totalFrames: 0, frames: [] };
    const sequence = { name: 'Setup.webp', totalFrames: 4, frames: [{ file: 'Setup.frames/a.png', number: 4 }] };
    const archive = { previous: true, folder: 'Archive/_old', count: 2, screenshots: [still, sequence] };
    const other = { previous: true, folder: 'Other/_old', count: 1, screenshots: [still] };
    const folders = [archive, other];
    const paths = ['Archive/_old/Welcome.png', 'Archive/_old/Setup.frames/a.png', 'Other/_old/Welcome.png'];
    const excluded = new Set(paths);
    expect(repeatableFolders(folders, excluded)).toEqual([archive.folder, other.folder]);
    expect(repeatableFolders(folders, new Set(paths.slice(0, 2)))).toEqual([archive.folder]);
    expect(repeatableFolders(folders, new Set(paths.slice(1)))).toEqual([]);
    expect(repeatableFolders([archive], excluded)).toEqual([]);
    expect(repeatableFolders([{ ...archive, previous: false }, other], excluded)).toEqual([]);
    expect(repeatableFolders([{ ...archive, screenshots: [sequence, { ...still, name: 'New.png' }] }, other], excluded)).toEqual([]);
    expect(repeatableFolders(folders, new Set())).toEqual([]);
    expect(t.deferAgain(2, 3)).toBe('Defer 2 folders again · 3 Originals');
    expect(t.deferAgain(1, 1)).toBe('Defer 1 folder again · 1 Original');
    expect(stringsFor('de').deferAgain(1, 2)).toBe('1 Ordner erneut zurückstellen · 2 Originale');
  });

  it('keeps partial exclusions as warnings only, even after another rescan', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const paths = ['Archive/_old/A.png', 'Archive/_old/B.png'];
    const scan = { pendingPaths: paths, frames: new Map() };
    session.cancelledExclusions = paths;
    session.rescan(scan, '_originals', null);
    expect([...session.repeatable]).toEqual(paths);
    for (let i = 0; i < 2; i++) {
      session.rescan({ ...scan, pendingPaths: paths.slice(1) }, '_originals', null);
      expect([...session.returning]).toEqual(paths.slice(1));
      expect(session.repeatable.size).toBe(0);
    }
    session.cancelledExclusions = paths;
    session.rescan(scan, '_originals', null);
    session.clear();
    expect(session.repeatable.size).toBe(0);
    expect(session.returning.size).toBe(0);
  });

  it('counts only returning paths present in the current confirmation, including a subset of a sequence', () => {
    const still = { name: 'Welcome.png', totalFrames: 0, frames: [] };
    const sequence = { name: 'Setup.webp', totalFrames: 4, frames: [
      { file: 'Setup.frames/a.png', number: 2 }, { file: 'Setup.frames/b.png', number: 4 },
    ] };
    const previous = { previous: true, folder: 'Archive/_old', count: 3, screenshots: [still, sequence] };
    const older = { previous: true, folder: 'Older/_old', count: 1, screenshots: [still] };
    const active = { previous: false, folder: 'A/_originals', count: 1, screenshots: [still] };
    const returning = new Set(['Archive/_old/Welcome.png', 'Archive/_old/Setup.frames/b.png', 'Older/_old/Welcome.png',
      'Archive/_old/unreadable.png', 'A/_originals/Welcome.png']);
    expect(includedAfterRescan([active, previous, older], returning)).toBe(3);
    expect(includedAfterRescan([active, older], returning)).toBe(1);
    expect(includedAfterRescan([active, previous], returning)).toBe(2);
    expect(includedAfterRescan([active], returning)).toBe(0);
    expect(includedAfterRescan([active, previous, older], returning, 'current')).toBe(1);
    expect(includedAfterRescan([previous, older], returning, 'current')).toBe(0);
    expect(includedAfterRescan([previous], new Set())).toBe(0);
    for (const language of [t, stringsFor('de')]) {
      expect(language.returningCount(1)).toMatch(/^1 (included again|wieder enthalten)$/);
      expect(language.returningCount(3)).toMatch(/^3 (included again|wieder enthalten)$/);
      expect(language.previewUnavailable(1)).toMatch(/1 (in previous folders|aus früheren Ordnern ohne Vorschau)/);
      expect(language.previewUnavailable(2)).toMatch(/2 (in previous folders|aus früheren Ordnern ohne Vorschau)/);
    }
  });

  it('identifies previously excluded Originals still pending in any folder by exact path', () => {
    const still = 'Archive/_old/Welcome.png';
    const frame = 'Older/_old/Walk.frames/b.png';
    const current = 'Guides/_originals/Welcome.png';
    const pendingPaths = [still, 'Older/_old/Welcome.png', frame, current];
    const scan = { pendingPaths, frames: new Map([[frame, { name: 'Walk.webp', number: 2, total: 3 }]]) };
    const excluded = new Set([still, frame, current, 'Older/_old/Walk.frames/gone.png']);
    expect([...returningOriginals(excluded, scan)]).toEqual([still, frame, current]);
    expect(returningOriginals(new Set(), scan).size).toBe(0);
    expect(pendingPaths).toHaveLength(4);
    for (const language of [t, stringsFor('de')]) {
      expect(language.includedAgain(1)).toMatch(/1 Original /);
      expect(language.includedAgain(2)).toMatch(/2 Originals?e? /);
    }
  });

  it('reopens Review directly with matching reminders but no inherited approvals or stale preview reset', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const previous = 'Archive/_old/Welcome.png';
    const current = 'Help/_originals/Setup.frames/b.png';
    const scan = {
      pendingPaths: [current, previous, 'New/_originals/Welcome.png'],
      frames: new Map([[current, { name: 'Setup.webp', number: 4, total: 5 }]]),
    };
    const last = { deferred: [previous, current, 'Help/_originals/Setup.frames/gone.png'] };
    session.matchDeferrals(scan, '_originals', last);
    expect([...session.returning]).toEqual([current, previous]);
    expect(session.repeatable.size).toBe(0);
    session.cancelledExclusions = [];
    session.matchDeferrals(scan, '_originals', last);
    expect([...session.returning]).toEqual([current, previous]);
    session.cancelledExclusions = [previous];
    session.remember(current, 'changed');
    session.matchDeferrals(scan, '_originals', last);
    expect([...session.repeatable]).toEqual([previous]);
    expect(session.requiresRescan).toBe(true);
    session.clear();
    session.matchDeferrals(scan, '_originals', null);
    expect(session.returning.size).toBe(0);
  });

  it('reminds about a deferred current still and moved frame without repeating a mixed or partial selection', () => {
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    const still = 'Guide/_originals/Welcome.png';
    const frame = 'Guide/_originals/Setup.frames/moved.png';
    const previous = 'Archive/_old/Welcome.png';
    const scan = {
      pendingPaths: [still, 'Other/_originals/Welcome.png', frame, 'Guide/_originals/Setup.frames/new.png', previous],
      frames: new Map([[frame, { name: 'Setup.webp', number: 4, total: 5 }]]),
    };
    session.cancelledExclusions = [still, frame, previous];
    for (let i = 0; i < 2; i++) {
      session.rescan(scan, '_originals', null);
      expect([...session.returning]).toEqual([still, frame, previous]);
      expect(session.repeatable.size).toBe(0);
    }
    session.rescan({ ...scan, pendingPaths: [previous] }, '_originals', null);
    expect([...session.returning]).toEqual([previous]);
    expect(session.repeatable.size).toBe(0);
    session.clear();
    expect(session.returning.size).toBe(0);
  });

  it('separates current-file history from unavailable previous folders, even at matching counts', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(language.initialPreview).toMatch(/defer a screenshot or sequence|Screenshot oder eine Sequenz zurück/);
      expect(previewBreakdown(1, 0, language, undefined, 1)).toBe(
        language.returningCount(1) + ' · ' + language.previewUnavailable(1));
      expect(previewBreakdown(1, 1, language, undefined, 2)).toBe(
        language.returningCount(3) + ' · ' + language.previewUnavailable(1));
      expect(previewBreakdown(0, 0, language, undefined, 2)).toBe(language.returningCount(2));
    }
  });

  it('omits repeated changed stills from the directions while retaining current sequence positions', () => {
    const paths = ['A/_originals/Same.png', 'B/_originals/Same.png', 'B/_originals/Walk.frames/a.png'];
    const result = {
      paths: { failed: paths, burned: [], skipped: [] },
      issues: new Map(paths.map((path) => [path, { reason: 'changed' as const, file: path.replace(/\.png$/, '.json') }])),
    };
    const scan = { pendingPaths: paths, frames: new Map([['B/_originals/Walk.frames/a.png', { name: 'Walk.webp', number: 3, total: 5 }]]) };
    const summary = resultVerification(result, scan, '_originals', t);
    expect(summary.steps).toEqual(['Check now · B/Walk.webp · Frame 3 of 5']);
    expect(summary.advice).toBe(t.verifyPixelation);
    expect(resultVerification(result, { ...scan, pendingPaths: paths.slice(0, 1) }, '_originals', t).steps)
      .toEqual(['Check now · A/Same.png']);
  });

  it('warns when the editor cannot verify previous-folder marks, including mixed retries', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(verificationAdvice(new Set(['previous']), language)).toBe(language.verifyPrevious);
      expect(language.verifyPrevious).toMatch(/file manager can’t verify|Dateimanager.*nicht prüfen/);
      expect(language.previousDefer).toContain(language.burnSkip);
      expect(language.deferHelp).toMatch(/included by default.*Uncheck.*defer|standardmäßig enthalten.*Zum Zurückstellen Häkchen entfernen/);
      expect(language.includeFolder('Archive', 2)).toMatch(/Include Archive|Archive einbeziehen/);
      expect(language.restoreFolder('Archive', 2)).toMatch(/Checking .*Archive.*all 2 Originals|Häkchen .*Archive.*alle 2 Originale/);
      expect(language.allDeferred).toMatch(/Check a box|Setze ein Häkchen/);
      expect(language.deferWarning).toMatch(/can’t be previewed|keine Vorschau/);
      expect(language.previousDefer).toMatch(/privat/);
      expect(language.previousStop).toMatch(/unchanged|unverändert/);
      expect(language.previousStop).toMatch(/privat/);
      expect(verificationAdvice(new Set(['previous', 'frames']), language)).toBe(
        language.verifyPixelation + ' ' + language.verifyPrevious,
      );
    }
  });

  it('offers on-demand previews before any changes for current stills and frames only', () => {
    const folder = 'Guides/_originals';
    const shot = { name: 'Setup.v2.WEBP', totalFrames: 5, frames: [
      { number: 2, file: 'Setup.v2.frames/a.png' },
      { number: 3, file: 'Setup.v2.frames/b.png' },
      { number: 5, file: 'Setup.v2.frames/c.png' },
    ] };
    const labels = new Map(shot.frames.map(({ number, file }) =>
      [folder + '/' + file, { number, name: shot.name, total: shot.totalFrames }]));
    for (const language of [t, stringsFor('de')]) {
      const open = vi.fn<(path: string, label: string) => void>();
      const actions = [...labels.keys()].map((path) => reviewCheck(path, { folder, previous: false }, labels, language, open));
      expect(actions.map((a) => a?.action)).toEqual([language.checkFrame(2), language.checkFrame(3), language.checkFrame(5)]);
      expect(actions[0]?.retry).toBe(language.retryFrame(2, 5));
      expect(actions[1]?.retry).toMatch(/Retry frame 3 of 5|Einzelbild 3 von 5 erneut laden/);
      expect(actions[0]?.label).toBe('Guides/Setup.v2.WEBP · ' + language.frameLabel(2, 5));
      expect(reviewCheck(folder + '/Setup.v2.frames/a.png', { folder, previous: true }, labels, language, open)).toBeUndefined();
      expect(reviewCheck('_old/Login.png', { folder: '_old', previous: true }, labels, language, open)).toBeUndefined();
      const still = reviewCheck('_originals/Login.png', { folder: '_originals', previous: false }, labels, language, open);
      expect(still).toMatchObject({ label: 'Login.png', action: language.openPreview, retry: language.retryScreenshot });
      expect(open).not.toHaveBeenCalled();
      actions[2]?.open(vi.fn());
      still?.open(vi.fn());
      expect(open.mock.calls.map(([path]) => path)).toEqual([folder + '/Setup.v2.frames/c.png', '_originals/Login.png']);
    }
  });

  it('advances through the current inventory once, wrapping past viewed files without changing the selection', () => {
    const paths = ['A/Welcome.png', 'Setup.frames/z.png', 'Setup.frames/b.png', 'B/Welcome.png', 'C/Welcome.png'];
    const items = paths.map((path) => ({ path, label: path, returned: vi.fn() }));
    const outcomes = new Map<string, PreviewOutcome>([['Setup.frames/z.png', 'opened'], ['C/Welcome.png', 'clipped']]);
    const sequence = () => unopenedAfter(items, 'Setup.frames/b.png', outcomes);
    expect(sequence()).toEqual([items[3], items[0]]);
    expect(unopenedAfter(items, 'absent', outcomes)).toEqual([]);
    expect(unopenedAfter(items.slice(0, 1), 'A/Welcome.png', outcomes)).toEqual([]);
    outcomes.set('B/Welcome.png', 'failed');
    expect(sequence()).toEqual([items[3], items[0]]);
    outcomes.set('B/Welcome.png', 'changed');
    expect(sequence()).toEqual([items[0]]);
    outcomes.set('A/Welcome.png', 'opened');
    expect(sequence()).toEqual([]);
    expect(items.map((item) => item.path)).toEqual(paths);
    for (const item of items) expect(item.returned).not.toHaveBeenCalled();
  });

  it('reserves only Alt+End for the summary, leaving editing keys and IME input alone', () => {
    const key = {
      key: 'End', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false,
    };
    expect(isSummaryShortcut(key)).toBe(true);
    for (const change of [{ key: 'Enter' }, { key: 'Home' }, { altKey: false }, { ctrlKey: true }, { metaKey: true },
      { shiftKey: true }, { isComposing: true }, { defaultPrevented: true }]) {
      expect(isSummaryShortcut({ ...key, ...change })).toBe(false);
    }
    expect(t.skipToSummary).toBe('Skip to summary');
    expect(stringsFor('de').skipToSummary).toBe('Zur Übersicht');
    expect(stringsFor('de').keyEnd).toBe('Ende');
  });

  it('leads with every included Original even when all available previews have opened', () => {
    const de = stringsFor('de');
    expect(t.previewScope(93)).toBe('93 Originals included');
    expect(de.previewScope(93)).toBe('93 Originale enthalten');
    expect(previewBreakdown(1, 0, t)).toBe('No preview for 1 in previous folders');
    expect(previewBreakdown(1, 0, de)).toBe('1 aus früheren Ordnern ohne Vorschau');
    expect(t.previewScope(1)).toBe('1 Original included');
    expect(de.previewScope(1)).toBe('1 Original enthalten');
  });

  it('keeps full-image checks visible at 100% opened and clears each only after its full image opens', () => {
    const nav = new ReviewNavigation(true);
    nav.recordPreview('A', 'clipped');
    nav.recordPreview('B', 'clipped');
    nav.recordPreview('C', 'opened');
    for (const language of [t, stringsFor('de')]) {
      const advice = reviewPreviewAdvice(nav.outcomes, 'initial', language);
      expect(advice.opened).toBe(3);
      expect(previewBreakdown(0, 0, language, advice.checks)).toMatch(/2 full images to check|2 ganze Bilder zu prüfen/);
      expect(advice.text).toMatch(/hidden by the crop|außerhalb des Ausschnitts/);
    }
    nav.recordPreview('A', 'full');
    const advice = reviewPreviewAdvice(nav.outcomes, 'initial', t);
    expect(advice).toMatchObject({ target: 'B', opened: 3 });
    expect(previewBreakdown(0, 0, t, advice.checks)).toBe('1 full image to check');
    nav.recordPreview('B', 'full');
    expect(previewBreakdown(0, 0, t, reviewPreviewAdvice(nav.outcomes, 'initial', t).checks)).toBe('');
  });

  it('explains only paths present in the next review, without conflating skipped edits and images', () => {
    const failed = Array.from({ length: 7 }, (_, i) => 'Current/' + i + '.png');
    const deferred = ['Old/0.png', 'Old/1.png', 'Old/2.png'];
    const result = { paths: { failed, burned: ['Done.png'], skipped: ['Sidecar.json'] }, deferred };
    expect(nextReviewSummary(result, [...failed, ...deferred], t))
      .toBe('Next review · 7 couldn’t be verified · 3 previously deferred');
    expect(nextReviewSummary(result, [...failed, ...deferred], stringsFor('de')))
      .toBe('Nächste Prüfung · 7 nicht bestätigt · 3 zuvor zurückgestellt');
    expect(nextReviewSummary(result, ['Old/1.png', 'Current/2.png', 'New/1.png'], t))
      .toBe('Next review · 1 couldn’t be verified · 1 previously deferred · 1 other Original');
    expect(nextReviewSummary(result, ['Old/0.png'], t)).toBe('Next review · 1 previously deferred');
    expect(nextReviewSummary(result, failed, t)).toBe('');
    expect(nextReviewSummary(result, [], t)).toBe('');
  });

  it('continues past a failed read without resolving it or bypassing a confirmed change', () => {
    const items = ['A', 'B', 'C'].map((path) => ({ path, label: path, returned: vi.fn() }));
    const history = new PreviewHistory(items[0]!, items.slice(1));
    expect(history.move(1)).toBe(true);
    const outcomes = new Map<string, PreviewOutcome>([['A', 'opened'], ['B', 'failed']]);
    for (const state of [undefined, 'opened', 'changed', 'clipped', 'full'] as const) {
      expect(history.continuation(state)).toBeUndefined();
    }
    expect(history.continuation('failed')).toBe(items[2]);
    history.move(1);
    expect(history.continuation('failed')).toBeUndefined();
    outcomes.set('C', 'opened');
    expect(reviewPreviewAdvice(outcomes, 'initial', t)).toMatchObject({ opened: 2, target: 'B', checks: { failed: 1 } });
    expect(unopenedAfter(items, 'C', outcomes)).toEqual([items[1]]);
    expect(history.previous).toBe(items[1]);
    expect(items[1]!.returned).not.toHaveBeenCalled();
  });

  it('keeps the previous and forward controls inside the current sequence without counting visits twice', () => {
    const items = ['B/Welcome.png', 'Setup.frames/a.png', 'A/Welcome.png'].map((path) => ({ path, label: path, returned: vi.fn() }));
    const history = new PreviewHistory(items[0]!, items.slice(1));
    expect(history.move(-1)).toBe(false);
    expect(history.current).toBe(items[0]);
    expect(history.previous).toBeUndefined();
    expect(history.nextLabel(t)).toBe(t.nextPreview(2));
    expect(history.move(1)).toBe(true);
    expect(history.previous).toBe(items[0]);
    expect(history.next).toBe(items[2]);
    expect(history.nextLabel(t)).toBe(t.nextPreview(1));
    expect(history.move(-1)).toBe(true);
    expect(history.nextLabel(t)).toBe(t.forwardPreview);
    expect(history.move(1)).toBe(true);
    expect(history.nextLabel(t)).toBe(t.nextPreview(1));
    expect(history.move(1)).toBe(true);
    expect(history.move(1)).toBe(false);
    expect(history.current).toBe(items[2]);
    expect(history.next).toBeUndefined();
    expect(history.move(-1)).toBe(true);
    expect(history.nextLabel(t)).toBe(t.forwardPreview);
    expect(history.move(-1)).toBe(true);
    expect(history.current).toBe(items[0]);
    for (const item of items) expect(item.returned).not.toHaveBeenCalled();
  });

  it('labels every route to a read-only preview consistently in both languages', () => {
    for (const language of [t, stringsFor('de')]) {
      const actions = [language.openPreview, language.checkFrame(3), language.previewMatch, language.previousPreview,
        language.forwardPreview, language.nextPreview(2)];
      for (const label of actions) expect(label).toMatch(/preview|vorschau/i);
      expect(language.checkFrame(3)).toContain('3');
      expect(new Set(actions).size).toBe(actions.length);
    }
  });

  it('distinguishes position within the current preview pass from files opened across the review', () => {
    const [first, second, third] = ['C', 'D', 'A'].map((path) => ({ path, label: path, returned: vi.fn() }));
    for (const language of [t, stringsFor('de')]) {
      expect(new PreviewHistory(first!, []).position(language)).toBe('');
      const history = new PreviewHistory(first!, [second!, third!]);
      expect(history.position(language)).toMatch(/Preview 1 of 3 in this pass|Vorschau 1 von 3 in diesem Durchgang/);
      history.move(1);
      history.move(1);
      expect(history.nextLabel(language)).toBe(language.forwardPreview);
      expect(history.position(language)).toMatch(/3 of 3.*Last preview|3 von 3.*Letzte Vorschau/);
      history.move(-1);
      expect(history.position(language)).toMatch(/2 of 3|2 von 3/);
      expect(history.position(language)).not.toMatch(/Last preview|Letzte Vorschau/);
      expect(history.nextLabel(language)).toBe(language.forwardPreview);
      history.move(1);
      expect(history.position(language)).toBe(language.historyPosition(3, 3));
    }
  });

  it('counts only the other unopened previews after a new review or a failed attempt', () => {
    const items = ['first', 'second', 'third'].map((path) => ({ path, label: path, returned: vi.fn() }));
    const states = new Map<string, PreviewOutcome>();
    for (const language of [t, stringsFor('de')]) {
      expect(language.nextPreview(unopenedAfter(items, 'third', states).length)).toMatch(/preview \(2 left\)|Vorschau \(noch 2\)/);
    }
    states.set('second', 'failed');
    states.set('third', 'opened');
    expect(unopenedAfter(items, 'second', states)).toEqual([items[0]]);
    expect(unopenedAfter(items, 'third', new Map())).toEqual(items.slice(0, 2));
  });

  it('uses first review instructions until an image opens or a problem takes priority', () => {
    for (const language of [t, stringsFor('de')]) {
      const outcomes = new Map<string, PreviewOutcome>();
      const advice = () => reviewPreviewAdvice(outcomes, 'initial', language);
      expect(advice()).toMatchObject({ text: language.initialPreview, opened: 0, rescan: false });
      expect(advice().text).not.toMatch(/changed|again|geändert|erneut/);
      expect(reviewPreviewAdvice(outcomes, 'retry', language).text).toBe(language.retryPreview);
      outcomes.set('A', 'opened');
      expect(advice()).toMatchObject({ text: language.verifyPixelation, opened: 1 });
      outcomes.set('A', 'changed');
      expect(advice()).toMatchObject({ text: language.reviewStale, opened: 0, target: 'A', rescan: true });
    }
  });

  it('names the failed screenshot and exact frame beside approval independently of the active Find result', () => {
    const root = { folder: 'Guides/_originals', previous: false };
    const frame = root.folder + '/Setup.v2.frames/a56x.png';
    const still = root.folder + '/Welcome.png';
    const frames = new Map([[frame, { name: 'Setup.v2.webp', number: 3, total: 4 }]]);
    for (const language of [t, stringsFor('de')]) {
      const outcomes = new Map<string, PreviewOutcome>([[frame, 'failed'], [still, 'failed']]);
      const label = () => {
        const { target } = reviewPreviewAdvice(outcomes, 'initial', language);
        const file = target && reviewCheck(target, root, frames, language, vi.fn());
        return file && failedPreviewLabel(file) + ' ' + language.stillIncluded(!!file.position);
      };
      expect(label()).toBe('Guides/Setup.v2.webp · ' + language.frameLabel(3, 4) + ' (a56x.png) ' + language.stillIncluded(true));
      expect(label()).toMatch(/try to pixelate this frame|versucht das Plugin, dieses Einzelbild zu verpixeln/);
      outcomes.set(frame, 'opened');
      expect(label()).toMatch(/^Guides\/Welcome\.png (is still included|bleibt enthalten)\./);
      expect(label()).toMatch(/try to pixelate its Original|versucht das Plugin, das Original zu verpixeln/);
      outcomes.set(still, 'opened');
      expect(label()).toBeUndefined();
    }
  });

  it('allows deferral on access failures and readable images, never while loading or after a confirmed change', () => {
    for (const state of ['opened', 'clipped', 'full', 'failed'] as const) {
      expect(canDeferPreview(state)).toBe(true);
    }
    expect(canDeferPreview(undefined)).toBe(false);
    expect(canDeferPreview('changed')).toBe(false);
    const session = new PreviewSession({} as App, {} as ScreenshotStore, t);
    session.remember('same', 'changed');
    expect(canDeferPreview(session.remember('same', 'failed'))).toBe(false);
    expect(session.requiresRescan).toBe(true);
  });

  it('offers the rescan fallback only after a repeated failure of the same path', () => {
    const navigation = new ReviewNavigation(true);
    navigation.recordPreview('first', 'opened');
    navigation.recordPreview('first', 'failed');
    navigation.recordPreview('second', 'failed');
    expect(navigation.failedRetries.size).toBe(0);
    navigation.recordPreview('first', 'failed');
    navigation.recordPreview('second', 'opened');
    expect([...navigation.failedRetries]).toEqual(['first']);
    navigation.recordPreview('first', 'full');
    navigation.recordPreview('first', 'failed');
    expect(navigation.failedRetries.size).toBe(0);
    navigation.recordPreview('first', 'failed');
    navigation.recordPreview('first', 'changed');
    expect(navigation.failedRetries.size).toBe(0);
  });

  it('keeps the retry instruction independent of the focused row and Find', () => {
    for (const language of [t, stringsFor('de')]) {
      expect(language.ifDeferred(0)).toMatch(/If deferred, 0 remain|Beim Zurückstellen verbleiben 0/);
      expect(language.folderDeferred).toMatch(/Deferred|Zurückgestellt/);
      expect(language.previewIncluded).toMatch(/Original is still included|Original bleibt enthalten/);
      expect(language.previewIncluded).toMatch(/allow pixelation without a preview|Verpixelung ohne Vorschau/);
      expect(language.previewRecheck).toMatch(/count as opened|als geöffnet/);
      expect(language.changedRecheck).toMatch(/Changed files|Geänderte Dateien/);
      for (const action of [language.checkFrame(2), language.openPreview, language.previewMatch]) {
        expect(language.reviewPreviewFailed).not.toContain(action);
      }
    }
  });

  it('gives a specific rescan route for stale previews and keeps actual access or format failures distinct', () => {
    for (const language of [t, stringsFor('de')]) {
      const changed = new ReviewError({ reason: 'changed' });
      for (const inReview of [true, false]) {
        const message = previewFailure(changed, language, inReview);
        expect(message).toContain(language.checkAgain);
        expect(message).not.toContain(language.burnSkip);
        expect(/Approval blocked|Bestätigung gesperrt/.test(message)).toBe(inReview);
        expect(message).not.toMatch(/access|Zugriff/i);
        expect(previewFailure(new ReviewError({ reason: 'newer' }), language, inReview)).toBe(language.recovery.newer);
        expect(previewFailure(new Error('decode'), language, inReview)).toBe(inReview ? language.previewReadRetry : language.previewFailed);
      }
    }
  });

  it('recommends retry first inside confirmation and preserves the report instructions outside it', () => {
    for (const language of [t, stringsFor('de')]) {
      for (const reason of ['access', 'missingImage'] as const) {
        const error = new ReviewError({ reason });
        const message = previewFailure(error, language, true);
        expect(message).toMatch(/retry|erneut/i);
        expect(message).not.toMatch(/rescan|neu einlesen/i);
        expect(previewFailure(error, language, false)).toBe(language.recovery[reason]);
      }
      const retry = language.reviewPreviewFailed;
      expect(retry).not.toContain(language.goToPreview);
      expect(retry).not.toContain(language.checkAgain);
      expect(language.reviewRescanFallback).toContain(language.checkAgain);
    }
  });

  it('pairs each approved frame with the current position of that exact file, current first', () => {
    const first = 'A/_originals/Setup.frames/z.png';
    const third = 'A/_originals/Setup.frames/a.png';
    const label = (number: number, total = 4) => ({ name: 'Setup.webp', number, total });
    const approved = new Map([[first, label(1)], [third, label(3)]]);
    const current = new Map([[third, label(2)], [first, label(4)]]);
    const paths = Object.freeze([first, third]);
    expect(currentFrameOrder(paths, current)).toEqual([third, first]);
    expect(currentFrameOrder(paths, new Map([[third, label(3)]]))).toEqual([third, first]);
    expect(currentFrameOrder(paths, null)).toEqual([first, third]);
    expect(paths).toEqual([first, third]);
    for (const language of [t, stringsFor('de')]) {
      expect(framePositions(first, approved, current, language)).toEqual({
        role: language.currentPosition + ' · ' + language.reviewFrames([4], 4),
        approval: language.approvedPosition + ' · ' + language.reviewFrames([1], 4),
      });
      expect(framePositions(third, approved, current, language)).toEqual({
        role: language.currentPosition + ' · ' + language.reviewFrames([2], 4),
        approval: language.approvedPosition + ' · ' + language.reviewFrames([3], 4),
      });
      expect(framePositions(first, approved, approved, language)).toEqual({
        role: language.samePosition + ' · ' + language.reviewFrames([1], 4),
      });
      expect(framePositions(first, approved, new Map([[first, label(1, 5)]]), language)?.role)
        .toBe(language.currentPosition + ' · ' + language.reviewFrames([1], 5));
      for (const unavailable of [null, new Map([['B/_originals/Setup.frames/z.png', label(1)]])]) {
        expect(framePositions(first, approved, unavailable, language)).toEqual({
          role: language.unknownPosition, approval: language.approvedPosition + ' · ' + language.reviewFrames([1], 4),
        });
      }
      expect(framePositions('no.png', approved, current, language)).toBeUndefined();
    }
  });

  it('finds filenames in inventory order without changing the list or matching only a folder name', () => {
    const paths = ['B/Überblick.png', 'A/ÜBERBLICK.png', 'Überblick.frames/f3.png', 'A/[4].jpg'];
    const files = Object.freeze(paths.map((path) => ({ path })));
    expect(matchingFiles(files, '  U\u0308berBLick  ')).toEqual(files.slice(0, 2));
    expect(matchingFiles(files, 'Überblick.frames/f3')).toEqual([files[2]]);
    expect(matchingFiles(files, '[4]')).toEqual([files[3]]);
    expect(matchingFiles(files, ' ')).toEqual([]);
    expect(matchingFiles(files, 'absent')).toEqual([]);
    expect(files.map(({ path }) => path)).toEqual(paths);
  });

  it('finds a still or sequence once by either path, preserving duplicate names and literal frame paths', () => {
    const still = screenshotSearchPaths('Guides/_originals', 'Welcome.png', false);
    const other = screenshotSearchPaths('Notes/_old', 'Welcome.png', false);
    const sequence = screenshotSearchPaths('Guides/_originals', 'Setup.v2.webp', true);
    const frame = { path: 'Guides/_originals/Setup.v2.frames/a56x.png' };
    const files = Object.freeze([still, other, sequence, frame]);
    for (const prefix of ['Guides/', 'Guides/_originals/']) {
      expect(matchingFiles(files, prefix + 'Welcome.png')).toEqual([still]);
      expect(matchingFiles(files, prefix + 'Setup.v2.WEBP')).toEqual([sequence]);
    }
    expect(matchingFiles(files, 'Guides/')).toEqual([still, sequence, frame]);
    expect(matchingFiles(files, 'Welcome')).toEqual([still, other]);
    expect(matchingFiles(files, 'Notes/Welcome')).toEqual([other]);
    expect(matchingFiles(files, 'Notes/_old/Welcome')).toEqual([other]);
    expect(matchingFiles(files, 'Setup.v2.frames/a56x.png')).toEqual([frame]);
    expect(matchingFiles(files, 'Guides/Setup.v2.frames/a56x.png')).toEqual([]);
    expect(matchingFiles(files, 'Setup.v2.webp')).toEqual([sequence]);
    for (const language of [t, stringsFor('de')]) expect(language.findTip).toMatch(/filename|Dateiname/);
  });

  it('only guides users to changed files in the latest scan and uses the new frame order', () => {
    const folder = 'Guides/_originals';
    const paths = ['a.png', 'b.png', 'c.png'].map((name) => folder + '/Setup.frames/' + name);
    const [first, removed, last] = paths as [string, string, string];
    const previous = 'Old/_old/Screenshot.png';
    const result = {
      paths: { failed: [first, removed, last, previous], burned: [], skipped: [] },
      issues: new Map([...paths, previous].map((path) => [path, { reason: 'changed' as const }])),
    };
    const scan = {
      pendingPaths: [last, first, previous, 'New/_originals/Setup.png'],
      frames: new Map([
        [last, { name: 'Setup.webp', number: 2, total: 4 }],
        [first, { name: 'Setup.webp', number: 4, total: 4 }],
      ]),
    };
    expect(resultVerification(result, scan, '_originals', t)).toEqual({
      steps: ['Check now · Guides/Setup.webp · Frames 2, 4 of 4'],
      advice: t.verifyPixelation + ' ' + t.verifyPrevious,
      previous: true,
    });
    expect(resultVerification(result, scan, '_originals', t, new Set([first, last]))).toEqual({
      steps: [], advice: t.verifyPixelation + ' ' + t.verifyPrevious, previous: true,
    });
    expect(resultVerification(result, null, '_originals', t)).toEqual({ steps: [], advice: '', previous: false });
    expect(resultVerification({ ...result, paths: { failed: [], burned: [], skipped: [] } }, scan, '_originals', t))
      .toEqual({ steps: [], advice: t.verifyPrevious, previous: true });
  });

  it('shows a former position only for an exact approved path that moved in the current inventory', () => {
    const a = 'A/_originals/Setup.frames/a.png';
    const b = 'A/_originals/Setup.frames/b.png';
    const other = 'B/_originals/Setup.frames/a.png';
    const old = 'Archive/_old/Setup.frames/a.png';
    const same = 'A/_originals/Setup.frames/c.png';
    const frame = (number: number) => ({ name: 'Setup.webp', number, total: 4 });
    const result = {
      paths: { failed: [a, same], burned: [], skipped: ['sequence.json'] },
      changedEdits: new Map([['sequence.json', [b]]]),
      frames: new Map([[a, frame(3)], [b, frame(1)], [same, frame(4)], [old, frame(2)]]),
    };
    const current = new Map([[a, frame(2)], [b, frame(3)], [other, frame(1)], [same, frame(4)], [old, frame(1)]]);
    expect([...movedFrames(result, current)]).toEqual([[a, 3], [b, 1]]);
    expect(movedFrames(null, current).size).toBe(0);
    expect(movedFrames(result, new Map([[other, frame(1)]])).size).toBe(0);
    expect(t.previousFrame(3)).toBe('Previously frame 3');
    expect(stringsFor('de').previousFrame(3)).toBe('Zuvor Einzelbild 3');
  });

  it('offers the current file action beside each path and never opens unavailable or previous-folder marks', () => {
    const file = 'A/_originals/Setup.frames/z.png';
    const old = 'A/_old/Setup.frames/z.png';
    const still = 'B/_originals/Welcome.png';
    const ready = new Set([file, old, still]);
    const frame = { name: 'Setup.WEBP', number: 2, total: 4 };
    const frames = new Map([[file, frame], [old, frame]]);
    for (const language of [t, stringsFor('de')]) {
      const open = vi.fn();
      const check = (path: string) => fileCheck(path, ready, frames, '_originals', language, open);
      expect(check(old)).toBeUndefined();
      expect(check('gone.png')).toEqual({ instruction: language.checkAvailability });
      for (const [path, name, label] of [
        [file, language.checkFrame(2), 'A/Setup.WEBP · ' + language.frameLabel(2, 4)],
        [still, language.openPreview, 'B/Welcome.png'],
      ] as const) {
        const action = check(path);
        expect(action).toMatchObject({ action: name, label });
        const returned = vi.fn();
        if (action && 'open' in action) action.open(returned);
        expect(open).toHaveBeenLastCalledWith(path, label, returned);
      }
      expect(open).toHaveBeenCalledTimes(2);
    }
  });

  it('only carries exact current pending paths across rescans, keeping the failed file first', () => {
    const target = 'A/_originals/Setup.frames/a.png';
    const other = 'B/_originals/Setup.frames/a.png';
    const previous = 'A/_old/Setup.frames/a.png';
    const still = 'B/_originals/Welcome.png';
    const frame = { name: 'Setup.webp', number: 4, total: 4 };
    const scan = { pendingPaths: [other, previous, still, target], frames: new Map([[target, frame], [previous, frame], [other, frame]]) };
    const paths = [target, still, previous, target, 'A/_originals/Setup.frames/sequence.json', 'A/_originals/gone.png'];
    const hints = rescannedPreviews(paths, scan, '_originals');
    expect([...hints]).toEqual([target, still]);
    expect([...rescannedPreviews(hints, { ...scan, pendingPaths: [other] }, '_originals')]).toEqual([]);
    expect([...rescannedPreviews(hints, scan, '_new')]).toEqual([]);
    expect(scan.pendingPaths).toEqual([other, previous, still, target]);
  });

  it('reopens a rescanned frame at its fresh position without carrying a previous approval', () => {
    const file = 'A/_originals/Setup.frames/a.png';
    const location = { folder: 'A/_originals', previous: false };
    const frames = new Map([[file, { name: 'Setup.webp', number: 4, total: 5 }]]);
    const open = vi.fn();
    for (const language of [t, stringsFor('de')]) {
      const check = reviewCheck(file, location, frames, language, open);
      expect(check).toMatchObject({ label: 'A/Setup.webp · ' + language.frameLabel(4, 5), action: language.checkFrame(4) });
      expect(reviewCheck(file, { ...location, previous: true }, frames, language, open)).toBeUndefined();
      const returned = vi.fn();
      check?.open(returned);
      expect(open).toHaveBeenLastCalledWith(file, check?.label, returned);
      expect(language.cancelResets).not.toContain(language.burnSkip);
      expect(new Set(Object.values(language.previewState)).size).toBe(5);
    }
  });

  it('includes redaction in both the style menu shortcut and the pointer hint', () => {
    expect(t.shortcutMenu).toMatch(/step marker, highlight, arrow or redaction/);
    expect(stringsFor('de').shortcutMenu).toMatch(/Schrittmarkierung, Hervorhebung, Pfeil oder Schwärzung/);
    expect(t.toolSelectHint).toContain('redaction');
    expect(stringsFor('de').toolSelectHint).toContain('Schwärzung');
  });

  it('keeps the affected sequence together after a rescan without offering unrelated siblings', () => {
    const root = 'A/_originals/Setup.frames/';
    const files = [root + 'a.png', root + 'b.png', root + 'c.png'] as const;
    const [first, , failed] = files;
    const still = 'B/_originals/Login.png';
    const frames = new Map(files.map((file, i) => [file, { name: 'Setup.webp', number: i + 1, total: 3 }]));
    const fresh = { pendingPaths: [...files, still], frames };
    expect([...rescannedPreviews([still, first], fresh, '_originals', failed)]).toEqual([failed, first, still]);
    expect([...rescannedPreviews([still], fresh, '_originals', 'gone.png')]).toEqual([still]);
  });

  it('restores a surviving match by path after the number of results changes', () => {
    const still = (dir: string) => screenshotSearchPaths(dir + '/_old', 'Image.png', false);
    const first = still('A');
    const second = still('B');
    const third = still('C');
    expect(reviewMatches([second, third], [first], 'image', third.path)).toEqual({
      matches: [second, third], position: 1, missing: undefined, held: [first],
    });
    expect(reviewMatches([first, second], [third], 'image', third.path)).toEqual({
      matches: [first, second], position: 0, missing: third, held: [third],
    });
    expect(reviewMatches([first, second], [third], 'C/Image.png')).toEqual({ matches: [], position: -1, missing: third, held: [third] });
    expect(reviewMatches([first], [third], 'missing.png')).toEqual({ matches: [], position: -1, missing: undefined, held: [] });
    expect(reviewMatches([first], [third], '  ')).toEqual({ matches: [], position: -1, missing: undefined, held: [] });
    expect(reviewMatches([], [first, third], 'image', third.path)).toEqual({ matches: [], position: -1, missing: third, held: [first, third] });
  });

  it('jumps to a deferred folder or sequence without toggling it, remembering the exact matching frame', () => {
    const nav = new ReviewNavigation(true);
    const target = { isConnected: true, focus: vi.fn(), scrollIntoView: vi.fn(), click: vi.fn() };
    const frame = { path: 'A/_current/Demo.frames/b.png', restoreKey: 'A/_current/Demo.webp' };
    const old = { path: 'A/_old/Demo.frames/b.png', restoreKey: 'A/_old' };
    for (const hit of [frame, old]) {
      expect(nav.visitDeferred(hit)).toBe(false);
      nav.restoreControls.set(hit.restoreKey, target as unknown as HTMLElement);
      expect(nav.visitDeferred(hit)).toBe(true);
      expect(nav.deferredMatch).toBe(hit.path);
    }
    target.isConnected = false;
    expect(nav.visitDeferred(frame)).toBe(false);
    expect(nav.deferredMatch).toBe(old.path);
    expect(target.focus).toHaveBeenCalledTimes(2);
    expect(target.scrollIntoView).toHaveBeenCalledTimes(2);
    expect(target.click).not.toHaveBeenCalled();
  });

  it('associates the deferred match with the restore control before focus and keeps the original help on blur', () => {
    const nav = new ReviewNavigation(true);
    const described = vi.fn();
    const listen = vi.fn<(event: string, handler: () => void, options: AddEventListenerOptions) => void>();
    const target = { isConnected: true, getAttribute: () => 'folder-help', setAttr: described, addEventListener: listen,
      focus: () => expect(described).toHaveBeenLastCalledWith('aria-describedby', 'match-tip folder-help'), scrollIntoView: vi.fn() };
    nav.restoreControls.set('Archive', target as unknown as HTMLElement);
    nav.visitDeferred({ path: 'Archive/One.png', restoreKey: 'Archive' }, { id: 'match-tip' } as HTMLElement);
    expect(listen).toHaveBeenCalledWith('blur', expect.any(Function), { once: true });
    listen.mock.calls[0]![1]();
    expect(described).toHaveBeenLastCalledWith('aria-describedby', 'folder-help');
    for (const language of [t, stringsFor('de')]) {
      expect(language.restoreFrames(2)).toContain('2 ');
      expect(language.includeWholeFolder('Archive', 12)).toMatch(/12 Original.*Archive/);
    }
  });

  it('distinguishes a missing preferred result from a same-named fallback before restoring focus', () => {
    const nav = new ReviewNavigation(true);
    nav.preferred = 'A/_current/Demo.webp';
    nav.selected = { key: 'A/_old/Demo.webp', path: 'A/Demo.webp', row: {} as HTMLElement };
    expect(nav.deferredMatch).toBe('A/_current/Demo.webp');
    nav.selected = { ...nav.selected, key: nav.preferred };
    expect(nav.deferredMatch).toBeUndefined();
    expect(t.deferredMatches(1)).toBe('1 deferred match');
    expect(stringsFor('de').deferredMatches(2)).toBe('2 zurückgestellte Treffer');
  });

  it('identifies the included previous-folder match separately from the deferred one', () => {
    const current = { ...screenshotSearchPaths('A/_old', 'Setup.webp', true), key: 'A/_old/Setup.webp', previous: true };
    const deferred = { path: 'B/_old/Setup.webp', previous: true };
    for (const language of [t, stringsFor('de')]) {
      expect(matchNotice(current, undefined, language)).toBe(language.findUnavailable + ' · ' + current.key);
      expect(matchNotice(current, deferred, language).split('\n')).toEqual([
        language.findCurrent(current.key) + ' · ' + language.findUnavailable, language.findPreviousDeferred(deferred.path),
      ]);
      expect(matchNotice({ ...current, previous: false }, deferred, language)).not.toContain(language.findUnavailable);
      expect(matchNotice(undefined, deferred, language)).toBe(language.findDeferred(deferred.path));
      expect(matchNotice(undefined, { ...current, previous: false }, language)).toBe(language.findDeferredShot(current.key));
      expect(language.findDeferredShot(current.key)).toContain(language.includeAgain);
    }
  });

  it('names the restore control’s sequence alongside the exact deferred frame in Find', () => {
    const sequence = 'A/_current/Demo.webp';
    const frame = { path: 'A/_current/Demo.frames/f.png', sequence, previous: false };
    const other = { path: 'A/_older/Demo.frames/f.png', previous: true };
    for (const language of [t, stringsFor('de')]) {
      expect(matchNotice(undefined, frame, language)).toBe(language.findDeferredShot(sequence) + '\n' + frame.path);
      expect(matchNotice(other, frame, language)).toContain(language.findPreviousDeferred(sequence + ' · ' + frame.path));
    }
  });

  it('reports the full restoration scope of a single hit even beside a current match', () => {
    const current = { path: 'Other/_originals/Welcome.png', previous: false };
    const archived = { path: 'Archive/_old/Welcome.png', previous: true, restoreKey: 'Archive/_old', restoreCount: 12 };
    const frame = { path: 'A/_current/Demo.frames/b.png', previous: false, restoreKey: 'A/_current/Demo.webp', restoreCount: 2 };
    for (const language of [t, stringsFor('de')]) {
      for (const active of [undefined, current]) {
        const folder = matchNotice(active, archived, language);
        expect(folder).toContain(archived.path);
        expect(folder).toContain(language.restoreFolder(archived.restoreKey, 12));
        expect(folder).toMatch(/12 Original/);
        const sequence = matchNotice(active, frame, language);
        expect(sequence).toContain(frame.path);
        expect(sequence).toContain(language.restoreSequence(frame.restoreKey, 2));
        expect(sequence).toContain('2 ');
      }
    }
  });

  it('distinguishes matches for sequences in different previous folders beside the same screenshot', () => {
    const a = { ...screenshotSearchPaths('A/_old', 'Demo.webp', true), key: 'A/_old/Demo.webp' };
    const b = { ...screenshotSearchPaths('A/_older', 'Demo.webp', true), key: 'A/_older/Demo.webp' };
    expect(reviewMatches([a, b], [], 'A/Demo.webp', b.key).position).toBe(1);
    expect(reviewMatches([a], [b], 'A/Demo.webp', b.key).missing).toBe(b);
    expect(reviewMatches([a], [b], 'A/_older/Demo.webp').missing).toBe(b);
    expect(reviewMatches([a], [b], 'A/_old/Demo.webp').missing).toBeUndefined();
    for (const language of [t, stringsFor('de')]) {
      expect(matchNotice(a, b, language).split('\n')).toEqual([
        language.findCurrent(a.key), language.findPreviousDeferred(b.key),
      ]);
      expect(matchNotice(undefined, b, language)).toBe(language.findDeferred(b.key));
      expect(matchNotice(a, undefined, language)).toBe('');
      expect(matchNotice(undefined, undefined, language)).toBe(language.findTip);
    }
  });

  it('keeps a visible frame anchored and corrects fractional clipping after reflow', () => {
    expect(reviewScrollDelta(85, 125, 128)).toBe(0);
    expect(reviewScrollDelta(90.78125, 129.375, 128)).toBe(6);
    expect(reviewScrollDelta(-0.25, 38, 128)).toBe(-5);
    expect(reviewScrollDelta(12, 129, 128)).toBe(5);
    expect(reviewScrollDelta(0, 130, 128)).toBe(0);
  });

  it('wraps file navigation in either direction and handles one or no matches', () => {
    expect(matchIndex(3, 1, 4)).toBe(0);
    expect(matchIndex(0, -1, 4)).toBe(3);
    expect(matchIndex(0, 1, 1)).toBe(0);
    expect(matchIndex(-1, -1, 0)).toBe(-1);
    for (const language of [t, stringsFor('de')]) {
      expect(language.findCount(0, 0)).toMatch(/no matches|keine Treffer/i);
      expect(language.findScope).toMatch(/collapsed folders stay included|eingeklappte Ordner bleiben enthalten/i);
      expect(language.deferOrCancel).toContain(language.burnSkip);
      expect(language.deferredFiles(2)).toContain(language.reviewCount(2));
    }
  });

  it('uses the optional desktop reveal command with its original receiver and the exact vault path', async () => {
    expect(revealFile({} as App)).toBeUndefined();
    expect(revealFile({ showInFolder: false } as unknown as App)).toBeUndefined();
    const app = { showInFolder: vi.fn() };
    const reveal = revealFile(app as unknown as App);
    const path = 'Guides/_originals/Setup.v2.frames/sequence.json';
    await reveal!(path);
    expect(app.showInFolder.mock.contexts[0]).toBe(app);
    expect(app.showInFolder.mock.calls).toEqual([[path]]);
  });

  it('pairs each known record with its expected image and never invents missing filenames', () => {
    for (const language of [t, stringsFor('de')]) {
      const labels = language.fileRole;
      expect(recoveryPaths('Sign in.json', { reason: 'missingImage', file: 'Sign in.PNG' }, language))
        .toEqual([{ path: 'Sign in.json', role: labels.record }, { path: 'Sign in.PNG', role: labels.expected }]);
      expect(recoveryPaths('Sign in.json', { reason: 'missingImage' }, language))
        .toEqual([{ path: 'Sign in.json', role: labels.record }]);
      expect(recoveryPaths('Sign in.PNG', { reason: 'missingImage', file: 'Sign in.PNG' }, language))
        .toEqual([{ path: 'Sign in.PNG', role: labels.expected }]);
      expect(recoveryPaths('other.json', { reason: 'invalid' }, language))
        .toEqual([{ path: 'other.json', role: labels.unverified }]);
      expect(recoveryPaths('Setup.frames', { reason: 'missingRecord', file: 'Setup.frames/sequence.json' }, language))
        .toEqual([{ path: 'Setup.frames/sequence.json', role: labels.expectedRecord }]);
      expect(recoveryPaths('sequence.json', { reason: 'missingFrames', missing: [{ number: 3, file: 'a.png' }] }, language))
        .toEqual([{ path: 'sequence.json', role: labels.record }, { path: 'a.png', role: labels.expectedFrame(3) }]);
      expect(recoveryPaths('a.png', { reason: 'unconfirmed', file: 'a.json' }, language))
        .toEqual([{ path: 'a.png', role: labels.original }, { path: 'a.json', role: labels.record }]);
    }
  });

  it('counts outstanding images and edits separately, even when the automatic scan rediscovers them', () => {
    const result = { deferred: [], paths: { failed: ['frame.png'], skipped: ['old.json'], burned: ['done.png'] } };
    const scan = { pendingPaths: ['frame.png', 'new.png'], unverifiedPaths: ['old.json', 'new.json'] } as ClearOriginals;
    expect(outstandingFiles(result, scan)).toEqual({ originals: 2, edits: 2, pending: ['new.png'], unverified: ['new.json'] });
    expect(outstandingFiles(result, null)).toMatchObject({ originals: 1, edits: 1 });
    const deferred = { ...result, deferred: ['new.png'] };
    expect(outstandingFiles(deferred, scan)).toMatchObject({ originals: 2, pending: [] });
    expect(outstandingFiles(deferred, null)).toMatchObject({ originals: 2, pending: [] });
    expect(t.stillToCheck(1, 1)).toBe('Still to check · 1 Original and 1 edit');
    expect(t.stillToCheck(0, 1)).toBe('Still to check · 1 edit');
    expect(stringsFor('de').stillToCheck(2, 0)).toBe('Noch zu prüfen · 2 Originale');
  });

  it('only offers immediate review for a file found by a fresh scan', () => {
    for (const language of [t, stringsFor('de')]) {
      for (const reason of ['changed', 'access', 'write'] as const) {
        expect(recoveryAdvice(language, reason, false)).toBe(language.recovery[reason]);
        expect(recoveryAdvice(language, reason, true)).not.toMatch(/rescan|neu ein/i);
      }
      expect(recoveryAdvice(language, 'unconfirmed', true)).toBe(language.recovery.unconfirmed);
    }
    expect(t.burnProgress(2, 4)).toBe('2 of 4 Originals processed');
    expect(stringsFor('de').checkingProgress(1, 1)).toBe('1 von 1 Original geprüft');
  });
  it('explains which approved Originals a changed edit affects separately from pre-approval exclusions', () => {
    const paths = { failed: [], burned: ['done.png'], skipped: ['sequence.json', 'future.json'] };
    const changedEdits = new Map([['sequence.json', ['a.png', 'b.png']]]);
    for (const language of [t, stringsFor('de')]) {
      const impact = changedEditImpact({ paths, changedEdits }, language);
      expect(impact.changed).toEqual(['sequence.json']);
      expect(impact.excluded).toEqual(['future.json']);
      expect(impact.affected).toBe(2);
      expect(impact.explanation).toMatch(/1 changed edit left 2 approved Originals unverified|einer geänderten Bearbeitung bleiben 2 bestätigte Originale ungeprüft/);
      expect(impact.explanation).toContain(language.reviewExcluded(1));
      expect(changedEditImpact({ paths, changedEdits: new Map() }, language).explanation).toBe('');
    }
  });

  it('counts shared paths only once and keeps changed-only explanations free of skip claims', () => {
    const paths = { failed: [], burned: [], skipped: ['one.json', 'two.json'] };
    const changedEdits = new Map([['one.json', ['a.png']], ['two.json', ['a.png', 'b.png']]]);
    const impact = changedEditImpact({ paths, changedEdits }, t);
    expect(impact.affected).toBe(2);
    expect(impact.explanation).toBe('2 changed edits left 2 approved Originals unverified.');
    expect(t.changedImpact(1, 1)).toBe('1 changed edit left 1 approved Original unverified.');
    expect(stringsFor('de').changedImpact(2, 1)).toContain('bleibt 1 bestätigtes Original');
  });

  it('keeps the approved image count separate from edits and names the safe next action in both languages', () => {
    const de = stringsFor('de');
    expect(t.lastBurn(3, 4)).toContain('3 of 4 approved Originals permanently pixelated');
    expect(de.lastBurn(3, 4)).toContain('3 von 4 bestätigten Originalen dauerhaft verpixelt');
    expect(de.lastBurn(1, 1)).toContain('1 bestätigtes Original');
    expect(t.lastBurn(1, 1)).toContain('1 approved Original permanently pixelated');
    expect(t.lastBurn(0, 1)).toContain('0 of 1 approved Original permanently pixelated');
    expect(t.lastBurn(0, 2)).toContain('0 of 2 approved Originals');
    expect(t.lastBurn(3, 4)).not.toContain('skipped');
    expect(t.reviewExcluded(1)).toContain('before confirmation');
    expect(t.reviewChanged(1, 2)).toBe('1 edit changed after confirmation (2 Originals)');
    expect(de.reviewChanged(1, 1)).toContain('(1 Original)');
    expect(t.rescanReport).toContain('replaces this report');
    expect(t.rescanReport).toContain('files stay unchanged');
    expect(de.rescanReport).toContain('ersetzt diesen Bericht');
    expect(de.rescanReport).toContain('Dateien bleiben unverändert');
    expect(t.reviewAll).toContain('collapsed folders');
    expect(de.reviewAll).toContain('eingeklappten Ordnern');
    for (const language of [t, de]) expect(language.reviewUnavailable).toContain(language.checkAgain);
    expect(t.reviewUnavailable).toContain('No Originals were changed');
    expect(t.reviewUnavailable).toContain('private');
    expect(de.reviewUnavailable).toContain('nicht weiter');
  });

  it('retains the approved folders and counts for progress without keeping the screenshot inventory', () => {
    const batch = [
      { folder: 'Guides/_originals', count: 92, previous: false, screenshots: [{ name: 'Private.png' }] },
      { folder: 'Archiv/Älter', count: 1, previous: true, screenshots: [] },
    ];
    const locations = batchLocations(batch, t);
    expect(batchLocations(batch, stringsFor('de')).paths[1]).toBe('Archiv/Älter · Früherer Ordner · 1 Original');
    batch[0]!.folder = 'After approval';
    expect(locations).toEqual({
      summary: '93 Originals in 2 folders, including 1 in a previous folder',
      paths: ['Guides/_originals · 92 Originals', 'Archiv/Älter · Previous folder · 1 Original'],
    });
  });
  it('summarizes every target folder above the review, even when a previous folder is far below the fold', () => {
    const current = { folder: 'Guides/_originals', count: 92, previous: false, screenshots: [] };
    const archive = { folder: 'Archive/_earlier', count: 1, previous: true, screenshots: [] };
    const older = { ...archive, folder: 'Older/_earlier', count: 2 };
    expect(reviewScope([current, archive], t)).toBe('93 Originals in 2 folders, including 1 in a previous folder');
    expect(reviewScope([archive], t)).toBe('1 Original in 1 previous folder');
    expect(reviewScope([archive], stringsFor('de'))).toBe('1 Original in einem früheren Ordner');
    expect(reviewScope([archive, older], t)).toBe('3 Originals in 2 previous folders');
    expect(reviewScope([current], t)).toBe('92 Originals in 1 folder');
    expect(reviewScope([current, archive, older], stringsFor('de')))
      .toBe('95 Originale in 3 Ordnern, davon 3 in 2 früheren Ordnern');
  });

  it('names the irreversible batch and exact frame positions in both interface languages', () => {
    const de = stringsFor('de');
    expect(t.burnConfirm(1)).toBe('Permanently pixelate 1 Original');
    expect(de.burnConfirm(2)).toBe('2 Originale dauerhaft verpixeln');
    expect(t.reviewFrames([2], 4)).toBe('Frame 2 of 4');
    expect(de.reviewFrames([1, 3], 4)).toBe('Einzelbilder 1, 3 von 4');
    expect(t.reviewSkipped(1)).toBe('1 unverified edit will be skipped');
    expect(de.reviewSkipped(3)).toBe('3 ungeprüfte Bearbeitungen werden übersprungen');
    expect(t.burnBody(false)).not.toContain('frame');
    expect(t.burnBody(true, true)).toContain('“Not now” keeps Secure on for future saves');
    expect(de.burnBody(false, true)).toContain('„Nicht jetzt“');
    expect(t.burnBody(true)).not.toContain('Not now');
    expect(t.reviewTargets(1)).toBe('Review 1 Original');
    expect(de.reviewTargets(3)).toBe('3 Originale prüfen');
    expect(t.recovery.newer).toContain('Update Editable Screenshots');
    expect(de.recovery.access).toContain('Berechtigungen');
    expect(t.recovery.invalid).not.toContain('Update');
    expect(new Set(Object.values(de.recovery)).size).toBe(Object.keys(t.recovery).length);
  });

  it('round-trips remembered vault folders without duplicates or invalid paths across upgrades', () => {
    expect(readSettings({ originalsFolder: 'old' }).previousOriginalsFolders).toEqual([]);
    const settings = readSettings({
      originalsFolder: 'current',
      previousOriginalsFolders: ['Guides/_originals', 'Guides/_originals', '.earlier', '..', '../out', '/tmp', '', 3, 'a//b', 'a/./b', 'a\\b'],
    });
    expect(settings.previousOriginalsFolders).toEqual(['Guides/_originals', '.earlier']);
    expect(readSettings(JSON.parse(JSON.stringify(settings)))).toEqual(settings);
  });

  it('leads with paste and editing, keeps the three mark styles searchable and links two native pages', () => {
    const { tab } = setup();
    expect(rows(tab.getSettingDefinitions()).map((item) => 'name' in item && item.name)).toEqual([
      t.settingOpenOnPaste, t.settingRename, t.settingEditButton, t.defaultInstructionFormat, t.templates, t.settingFolder, t.settingPixelation,
      t.settingsSteps, t.settingsLine.highlight, t.settingsLine.arrow, t.settingsImageText, t.settingsShortcuts,
    ]);
    const shortcuts = page(tab, t.settingsShortcuts);
    expect(shortcuts).toContainEqual(expect.objectContaining({ name: t.shortcutUndo }));
    expect(shortcuts).toContainEqual(expect.objectContaining({ name: t.toolText, desc: t.defaultShortcut('Ctrl+T') + ' ' + t.shortcutNeedsRecognition }));
  });

  it('groups keyboard help by focus and keeps the individual filmstrip commands searchable', () => {
    const { tab } = setup();
    const shortcuts = rows(tab.getSettingDefinitions()).find((item) => 'name' in item && item.name === t.settingsShortcuts);
    if (!shortcuts || !('type' in shortcuts) || shortcuts.type !== 'page') throw new Error('Missing keyboard help');
    const groups = shortcuts.items ?? [];
    expect(groups.map((group) => 'heading' in group && group.heading))
      .toEqual([t.tools, t.shortcutImage, t.shortcutFilmstrip, t.shortcutHistory]);
    const filmstrip = groups[2]!;
    if (!('items' in filmstrip)) throw new Error('Missing filmstrip shortcuts');
    expect(rows(filmstrip.items ?? []).map((item) => 'name' in item && item.name))
      .toEqual([t.shortcutFrameMove, t.shortcutFrameMenu, t.shortcutFrameDelete]);
    const entries = page(tab, t.settingsShortcuts);
    expect(entries).toContainEqual(expect.objectContaining({ name: t.shortcutResize, desc: t.shortcutStepSize }));
    expect(entries).toContainEqual(expect.objectContaining({ name: t.shortcutDelete, desc: t.shortcutDeleteFocus }));
    expect(entries).toContainEqual(expect.objectContaining({ name: t.shortcutFrameDelete, desc: t.shortcutLastFrame }));
    for (const language of [t, stringsFor('de')]) {
      expect(language.shortcutStepSize).toMatch(/style menu|Stilmenü/);
      expect(language.markPlaced('Step', true)).toMatch(/style menu|Stilmenü/);
      expect(language.markSelected('Step', 1, 2, true)).not.toContain('Alt+');
      expect(language.markSelected('Highlight', 2, 2, false)).toContain('Alt+');
      expect(language.shortcutDeleteFocus).toMatch(/thumbnail|Vorschaubild/);
    }
  });

  it('routes hidden setup searches to recognition and leaves existing image text under user control', async () => {
    const { tab } = setup();
    const off = page(tab, t.settingsImageText);
    const recognition = off.find((item) => 'name' in item && item.name === t.settingImageText);
    expect(recognition && 'aliases' in recognition && recognition.aliases)
      .toEqual(expect.arrayContaining([t.settingIndexedFolders, t.settingImageTextLanguage]));
    expect(off.map((item) => 'name' in item && item.name)).toEqual([
      t.settingImageText, t.settingIndexNow, t.settingShowImageTextInReadingView, t.settingRemoveImageText,
    ]);
    await tab.setControlValue('imageText', true);
    expect(page(tab, t.settingsImageText)).toContainEqual(expect.objectContaining({ name: t.settingIndexedFolders }));
    expect(page(tab, t.settingsShortcuts)).toContainEqual(expect.objectContaining({ name: t.toolText, desc: t.defaultShortcut('Ctrl+T') }));
  });

  it('removes the previous offline summary on a reused row and ignores a late readiness result', async () => {
    const { tab, indexing, settings } = setup();
    settings.imageText = true;
    const entry = page(tab, t.settingsImageText).find((item) => 'name' in item && item.name === t.settingLanguageData);
    if (!entry || !('render' in entry) || !entry.render) throw new Error('Missing language data setting');
    const pending = Promise.resolve({ engine: 'tesseract', ready: [], selected: ['English'], missing: [] });
    Object.assign(indexing, { languageData: () => pending });
    const files = { empty: vi.fn() };
    const status = { createDiv: () => ({ setText: vi.fn() }) };
    const info = { createDiv: vi.fn().mockReturnValueOnce(status).mockReturnValueOnce(files), remove: vi.fn() };
    const row = { setName: vi.fn().mockReturnThis(), setDesc: vi.fn().mockReturnThis(), setClass: vi.fn(),
      settingEl: { createDiv: () => info } };
    const cleanup = entry.render(row as unknown as Setting, {} as SettingGroup);
    cleanup?.();
    expect(info.remove).toHaveBeenCalledOnce();
    await pending;
    expect(files.empty).not.toHaveBeenCalled();
  });

  it('keeps device choices local and only offers the area-only preview when setup is complete', async () => {
    const { tab, indexing, saveSettings } = setup();
    await tab.setControlValue('indexHere', false);
    expect(indexing.setHere).toHaveBeenCalledWith(false);
    expect(saveSettings).not.toHaveBeenCalled();
    indexing.setupNeeded.mockReturnValue(t.noIndexedFolders);
    await tab.setControlValue('textAreasOnly', true);
    expect(indexing.start).not.toHaveBeenCalled();
    indexing.setupNeeded.mockReturnValue(null);
    await tab.setControlValue('textAreasOnly', false);
    expect(indexing.start).toHaveBeenCalledOnce();
  });
});
