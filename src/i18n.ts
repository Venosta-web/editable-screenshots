// Interface text follows Obsidian's language: German for `de`, English otherwise.
import { getLanguage } from 'obsidian';

const en = {
  editScreenshot: 'Edit screenshot',
  editorTitle: (name: string) => `Edit screenshot · ${name}`,
  tools: 'Tools',
  toolSelect: 'Select',
  toolSelectHint: 'Click a mark and drag it to move it. Delete removes the selected mark.',
  toolHighlight: 'Highlight',
  toolHighlightHint: 'Drag a rectangle around the area that matters.',
  toolStep: 'Step marker',
  toolStepHint: (next: number) => `Each click places the next number, ${next} comes next. Drag an existing number to move it.`,
  toolArrow: 'Arrow',
  toolArrowHint: 'Drag from the start to the tip to point at a small target.',
  toolPixelate: 'Pixelate',
  toolPixelateHint: 'Drag over private data such as host names, IP addresses or names.',
  pixelateSecureHint: 'Secure: saving burns it into the Original as well, which can’t be undone.',
  pixelateReversibleHint: 'Reversible: the Original keeps the clear pixels, so never share the folder of Originals.',
  burnedAreaStays: 'The area this pixelation covered stays coarse: it is burned into the Original.',
  toolCrop: 'Crop',
  toolCropHint: 'Drag the area that should stay in the image.',
  undo: 'Undo',
  cancel: 'Cancel',
  save: 'Save',
  loading: 'Loading image …',
  saving: 'Saving …',
  saveFailedStatus: 'Saving failed. Try again.',
  saveFailed: 'The screenshot could not be saved.',
  openFailed: 'The image could not be opened.',
  pasteFailed: 'The screenshot could not be pasted.',
  unsavedBadge: 'Unsaved changes',
  unsavedTitle: 'Save changes?',
  unsavedBody: (name: string) => `Your changes to “${name}” aren’t saved yet.`,
  unsavedDiscard: 'Discard changes',
  unsavedKeep: 'Keep editing',
  hiddenMarks: (count: number) => count === 1
    ? '1 mark lies outside the crop. It is kept and comes back when the crop includes it again.'
    : `${count} marks lie outside the crop. They are kept and come back when the crop includes them again.`,
  moveOriginalFailed: (name: string) => `The Original of “${name}” could not be moved along.`,
  imageLabel: (name: string) => `Screenshot ${name}`,
  selectKeysHint: 'Tab selects a mark, arrow keys move it.',
  placeKeysHint: 'Space places one.',
  markSelected: (mark: string, index: number, count: number) =>
    `${mark} ${index} of ${count} selected. Arrow keys move it, Alt+arrow keys resize it, Delete removes it.`,
  markPlaced: (mark: string) => `${mark} placed and selected. Arrow keys move it, Alt+arrow keys resize it.`,
  renderFailed: 'The image could not be created.',

  settingsOriginals: 'Originals',
  settingFolder: 'Folder for Originals',
  settingFolderDesc: 'Name of the folder beside each edited image that keeps the unmarked Original and its marks. '
    + 'Folders starting with a dot are hidden in Obsidian but are not synced by Obsidian Sync.',
  settingFolderWarning: 'With Reversible pixelation, the Original still shows what pixelation hides in the embedded image, so never share or publish this folder.',
  settingFolderApply: 'Apply',
  settingFolderInvalid: 'Use a single folder name without / \\ : * ? " < > | # ^ [ ].',
  settingFolderSame: 'This is already the folder for Originals.',
  moveTitle: 'Move existing Originals?',
  moveBody: (count: number, from: string, to: string) => `${count} ${count === 1 ? 'folder' : 'folders'} named “${from}” hold Originals. `
    + `Move ${count === 1 ? 'it' : 'them'} to “${to}”? Without moving, the marks of screenshots already edited can no longer be changed.`,
  moveConfirm: 'Move',
  moveSkip: 'Don’t move',
  moveDone: (count: number) => `Moved ${count} ${count === 1 ? 'Original' : 'Originals'}.`,
  moveConflicts: (count: number) => `${count} ${count === 1 ? 'file' : 'files'} already existed in the new folder and stayed where they were.`,
  moveFailed: 'Some Originals could not be moved. See the developer console.',
  settingPixelation: 'Pixelation',
  settingPixelationDesc: '“Secure” burns pixelation into the Original as well, so the hidden data is kept nowhere. A pixelation can still be moved, '
    + 'but the area it covered stays coarse. “Reversible” keeps the clear pixels in the Original, so pixelation can be removed without a trace.',
  pixelationSecure: 'Secure',
  pixelationReversible: 'Reversible',
  burnTitle: 'Burn in existing pixelation?',
  burnBody: (count: number) => `${count} ${count === 1 ? 'Original still shows' : 'Originals still show'} the data ${count === 1 ? 'its' : 'their'} pixelation hides. `
    + 'Burn the pixelation in? This cannot be undone.',
  burnConfirm: 'Burn in',
  burnSkip: 'Not now',
  burnDone: (count: number) => `Burned pixelation into ${count} ${count === 1 ? 'Original' : 'Originals'}.`,
  burnFailed: 'Some Originals could not be changed. See the developer console.',
  outsideTitle: 'Changed outside the editor',
  outsideBody: (name: string) => `“${name}” was changed by another program after it was last saved here. `
    + 'Keep the changes to mark up the image as it is now; its old marks are dropped. '
    + 'Or restore it from its Original with its marks; the changes are discarded.',
  outsideKeep: 'Keep the changes',
  outsideRestore: 'Restore from the Original',

  settingsNotes: 'In notes',
  settingEditButton: 'Show edit button on hover',
  settingEditButtonDesc: 'Show a pen on an embedded screenshot under the pointer. Click it to open the editor.',

  settingsPaste: 'Pasting',
  settingOpenOnPaste: 'Open editor after pasting an image',
  settingOpenOnPasteDesc: 'Pasting a single image into a note saves it as an attachment and opens the editor right away.',
  settingRename: 'Name images after note and heading',
  settingRenameDesc: 'Pasted images are named “<Note title> – <Heading>” after the nearest heading above them, instead of “Pasted image …”.',

  settingsColours: 'Colours',
  settingMarkColour: 'Highlights and arrows',
  settingStepColour: 'Step markers',
  settingStepInkColour: 'Step marker numbers and outline',
  settingColourDesc: 'Applies to images saved from now on.',
  reset: 'Restore default',

  settingsShortcuts: 'Shortcuts in the editor',
  shortcutSelect: 'Back to Select, or close the editor',
  shortcutUndo: 'Undo the last change',
  shortcutDelete: 'Delete the selected mark',
  shortcutSave: 'Save and close',
  shortcutCycle: 'Select the next or previous mark',
  shortcutMove: 'Move the selected mark (Shift: further)',
  shortcutResize: 'Resize the selected mark, or move an arrow’s tip',
  shortcutPlace: 'Place a mark with the current tool',

  keyCtrl: 'Ctrl',
  keyShift: 'Shift',
  keyDelete: 'Delete',
  keyBackspace: 'Backspace',
  keyEnter: 'Enter',
  keyEscape: 'Esc',
  keyTab: 'Tab',
  keyArrows: 'Arrow keys',
  keyAlt: 'Alt',
  keySpace: 'Space',
};

export type Strings = typeof en;

const de: Strings = {
  editScreenshot: 'Screenshot bearbeiten',
  editorTitle: (name) => `Screenshot bearbeiten · ${name}`,
  tools: 'Werkzeuge',
  toolSelect: 'Auswählen',
  toolSelectHint: 'Markierung anklicken und ziehen, um sie zu verschieben. Entf löscht die gewählte Markierung.',
  toolHighlight: 'Hervorhebung',
  toolHighlightHint: 'Ein Rechteck um den Bereich ziehen, auf den es ankommt.',
  toolStep: 'Schrittmarkierung',
  toolStepHint: (next) => `Jeder Klick setzt die nächste Nummer, als Nächstes die ${next}. Eine vorhandene Nummer lässt sich ziehen.`,
  toolArrow: 'Pfeil',
  toolArrowHint: 'Vom Anfang zur Spitze ziehen, um auf ein kleines Ziel zu zeigen.',
  toolPixelate: 'Verpixeln',
  toolPixelateHint: 'Den Bereich mit vertraulichen Daten aufziehen, z. B. Hostnamen, IP-Adressen oder Namen.',
  pixelateSecureHint: 'Sicher: Beim Speichern wird auch das Original verpixelt; das lässt sich nicht rückgängig machen.',
  pixelateReversibleHint: 'Umkehrbar: Das Original behält die klaren Pixel. Gib den Ordner mit den Originalen deshalb nie weiter.',
  burnedAreaStays: 'Die zuvor verdeckte Fläche bleibt grob, denn diese Verpixelung ist ins Original eingebrannt.',
  toolCrop: 'Zuschneiden',
  toolCropHint: 'Den Ausschnitt aufziehen, der im Bild bleiben soll.',
  undo: 'Rückgängig',
  cancel: 'Abbrechen',
  save: 'Speichern',
  loading: 'Bild wird geladen …',
  saving: 'Wird gespeichert …',
  saveFailedStatus: 'Speichern ist fehlgeschlagen. Versuche es erneut.',
  saveFailed: 'Der Screenshot konnte nicht gespeichert werden.',
  openFailed: 'Das Bild konnte nicht geöffnet werden.',
  pasteFailed: 'Der Screenshot konnte nicht eingefügt werden.',
  unsavedBadge: 'Nicht gespeichert',
  unsavedTitle: 'Änderungen speichern?',
  unsavedBody: (name) => `Deine Änderungen an „${name}“ sind noch nicht gespeichert.`,
  unsavedDiscard: 'Änderungen verwerfen',
  unsavedKeep: 'Weiter bearbeiten',
  hiddenMarks: (count) => count === 1
    ? '1 Markierung liegt außerhalb des Ausschnitts. Sie bleibt erhalten und erscheint wieder, wenn der Ausschnitt sie einschließt.'
    : `${count} Markierungen liegen außerhalb des Ausschnitts. Sie bleiben erhalten und erscheinen wieder, wenn der Ausschnitt sie einschließt.`,
  moveOriginalFailed: (name) => `Das Original von „${name}“ konnte nicht mitverschoben werden.`,
  imageLabel: (name) => `Screenshot ${name}`,
  selectKeysHint: 'Tab wählt eine Markierung, die Pfeiltasten verschieben sie.',
  placeKeysHint: 'Leertaste setzt eine.',
  markSelected: (mark, index, count) =>
    `${mark} ${index} von ${count} gewählt. Pfeiltasten verschieben sie, Alt+Pfeiltasten ändern die Größe, Entf löscht sie.`,
  markPlaced: (mark) => `${mark} gesetzt und gewählt. Pfeiltasten verschieben sie, Alt+Pfeiltasten ändern die Größe.`,
  renderFailed: 'Das Bild konnte nicht erzeugt werden.',

  settingsOriginals: 'Originale',
  settingFolder: 'Ordner für Originale',
  settingFolderDesc: 'Name des Ordners neben jedem bearbeiteten Bild, der das unmarkierte Original und seine Markierungen enthält. '
    + 'Ordner mit einem Punkt am Anfang sind in Obsidian versteckt, werden aber von Obsidian Sync nicht abgeglichen.',
  settingFolderWarning: 'Beim umkehrbaren Verpixeln zeigt das Original weiterhin, was im eingebetteten Bild verpixelt ist. Gib diesen Ordner deshalb nie weiter und veröffentliche ihn nicht.',
  settingFolderApply: 'Übernehmen',
  settingFolderInvalid: 'Nur ein einzelner Ordnername ohne / \\ : * ? " < > | # ^ [ ].',
  settingFolderSame: 'Das ist bereits der Ordner für Originale.',
  moveTitle: 'Vorhandene Originale verschieben?',
  moveBody: (count, from, to) => `${count} Ordner namens „${from}“ ${count === 1 ? 'enthält' : 'enthalten'} Originale. `
    + `In „${to}“ verschieben? Ohne Verschieben lassen sich die Markierungen bereits bearbeiteter Screenshots nicht mehr ändern.`,
  moveConfirm: 'Verschieben',
  moveSkip: 'Nicht verschieben',
  moveDone: (count) => `${count} ${count === 1 ? 'Original' : 'Originale'} verschoben.`,
  moveConflicts: (count) => count === 1
    ? '1 Datei lag bereits im neuen Ordner. Das alte Original blieb, wo es war.'
    : `${count} Dateien lagen bereits im neuen Ordner. Die alten Originale blieben, wo sie waren.`,
  moveFailed: 'Einige Originale konnten nicht verschoben werden. Details stehen in der Entwicklerkonsole.',
  settingPixelation: 'Verpixeln',
  settingPixelationDesc: '„Sicher“ verpixelt auch das Original, sodass die verdeckten Daten nirgends erhalten bleiben. Eine Verpixelung lässt sich weiter verschieben, '
    + 'die zuvor verdeckte Fläche bleibt aber grob. „Umkehrbar“ behält die klaren Pixel im Original, sodass sich eine Verpixelung spurlos entfernen lässt.',
  pixelationSecure: 'Sicher',
  pixelationReversible: 'Umkehrbar',
  burnTitle: 'Vorhandene Verpixelungen einbrennen?',
  burnBody: (count) => `${count} ${count === 1 ? 'Original zeigt' : 'Originale zeigen'} noch, was ${count === 1 ? 'seine' : 'ihre'} Verpixelung verdeckt. `
    + 'Die Verpixelung einbrennen? Das lässt sich nicht rückgängig machen.',
  burnConfirm: 'Einbrennen',
  burnSkip: 'Nicht jetzt',
  burnDone: (count) => `Verpixelung in ${count} ${count === 1 ? 'Original' : 'Originale'} eingebrannt.`,
  burnFailed: 'Einige Originale konnten nicht geändert werden. Details stehen in der Entwicklerkonsole.',
  outsideTitle: 'Außerhalb des Editors geändert',
  outsideBody: (name) => `„${name}“ wurde seit dem letzten Speichern hier von einem anderen Programm geändert. `
    + 'Behältst du die Änderungen, bearbeitest du das Bild im jetzigen Zustand weiter; die alten Markierungen entfallen. '
    + 'Stellst du es aus dem Original wieder her, bleiben seine Markierungen erhalten; die Änderungen gehen verloren.',
  outsideKeep: 'Änderungen behalten',
  outsideRestore: 'Aus dem Original wiederherstellen',

  settingsNotes: 'In Notizen',
  settingEditButton: 'Bearbeiten-Schaltfläche beim Darüberfahren zeigen',
  settingEditButtonDesc: 'Zeigt einen Stift auf einem eingebetteten Screenshot unter dem Mauszeiger. Ein Klick darauf öffnet den Editor.',

  settingsPaste: 'Einfügen',
  settingOpenOnPaste: 'Editor nach dem Einfügen eines Bildes öffnen',
  settingOpenOnPasteDesc: 'Ein einzelnes eingefügtes Bild wird als Anhang gespeichert, und der Editor öffnet sich sofort.',
  settingRename: 'Bilder nach Notiz und Überschrift benennen',
  settingRenameDesc: 'Eingefügte Bilder heißen „<Notiztitel> – <Überschrift>“ nach der nächsten Überschrift darüber statt „Pasted image …“.',

  settingsColours: 'Farben',
  settingMarkColour: 'Hervorhebungen und Pfeile',
  settingStepColour: 'Schrittmarkierungen',
  settingStepInkColour: 'Nummer und Rand der Schrittmarkierungen',
  settingColourDesc: 'Gilt für Bilder, die ab jetzt gespeichert werden.',
  reset: 'Standard wiederherstellen',

  settingsShortcuts: 'Tastenkürzel im Editor',
  shortcutSelect: 'Zum Auswahlwerkzeug zurückkehren oder Editor schließen',
  shortcutUndo: 'Letzte Änderung rückgängig machen',
  shortcutDelete: 'Markierung löschen',
  shortcutSave: 'Speichern und schließen',
  shortcutCycle: 'Nächste oder vorige Markierung wählen',
  shortcutMove: 'Gewählte Markierung verschieben (Umschalt: weiter)',
  shortcutResize: 'Größe der gewählten Markierung ändern oder Pfeilspitze verschieben',
  shortcutPlace: 'Markierung mit dem aktuellen Werkzeug setzen',

  keyCtrl: 'Strg',
  keyShift: 'Umschalt',
  keyDelete: 'Entf',
  keyBackspace: 'Rücktaste',
  keyEnter: 'Eingabe',
  keyEscape: 'Esc',
  keyTab: 'Tab',
  keyArrows: 'Pfeiltasten',
  keyAlt: 'Alt',
  keySpace: 'Leertaste',
};

export function stringsFor(language: string): Strings {
  return language.toLowerCase().startsWith('de') ? de : en;
}

export function strings(): Strings {
  return stringsFor(getLanguage());
}
