import { FuzzySuggestModal, Menu, type App, type TFile } from 'obsidian';
import { screenshotTypes } from './files';
import type { Strings } from './i18n';
import type { ReplacementFile } from './replacement';

type Choice = 'clipboard' | ReplacementFile;

/** Choosing a file only hands the editor a reader. Cancelling either picker makes no selection. */
export class ReplacementPicker {
  private readonly menu = new Menu();
  private vaultPicker?: VaultImagePicker;

  constructor(private readonly app: App, private readonly t: Strings, private readonly images: () => TFile[],
    private readonly choose: (choice: Choice) => void) {}

  show(button: HTMLButtonElement): void {
    const { menu, t } = this;
    menu.addItem((item) => item.setTitle(t.fromClipboard).setIcon('clipboard-paste').onClick(() => this.choose('clipboard')));
    menu.addItem((item) => item.setTitle(t.fromFile).setIcon('file-image').onClick(() => {
      const accept = [...screenshotTypes.keys()].map((extension) => '.' + extension).join(',');
      const input = button.ownerDocument.createEl('input', { type: 'file', attr: { accept } });
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (file) this.choose(file);
      }, { once: true });
      input.click();
    }));
    menu.addItem((item) => item.setTitle(t.fromVault).setIcon('vault').onClick(() => {
      this.vaultPicker = new VaultImagePicker(this.app, t, this.images(), this.choose);
      this.vaultPicker.open();
    }));
    const { left, bottom } = button.getBoundingClientRect();
    menu.showAtPosition({ x: left, y: bottom }, button.ownerDocument);
  }

  close(): void {
    this.menu.hide();
    this.vaultPicker?.close();
  }
}

/** Search paths, including folders, without opening every image or reading any Originals. */
export class VaultImagePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, t: Strings, private readonly files: TFile[], private readonly choose: (file: ReplacementFile) => void) {
    super(app);
    this.setPlaceholder(t.chooseVaultImage);
    this.emptyStateText = t.noVaultImage;
  }

  override getItems(): TFile[] {
    return this.files;
  }

  override getItemText(file: TFile): string {
    return file.path;
  }

  override onChooseItem(file: TFile): void {
    const { vault } = this.app;
    const { name, path } = file;
    this.choose({
      name, vaultPath: path,
      arrayBuffer: async () => {
        if (vault.getFileByPath(path) !== file) throw new Error('The selected image is no longer available');
        return vault.readBinary(file);
      },
    });
  }
}
