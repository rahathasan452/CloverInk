import { App, Modal, Setting } from 'obsidian';
import { SaveMode } from '../types';

export interface SaveDialogChoice {
  mode: SaveMode;
  updateNoteLink: boolean;
}

export class SaveDialogModal extends Modal {
  private selectedMode: SaveMode;
  private updateNoteLink: boolean;
  private hasSourceNote: boolean;
  private hasBackupOriginal: boolean;
  private onChoose: (choice: SaveDialogChoice) => void;
  private onRestoreOriginal?: () => void;

  constructor(
    app: App,
    defaultMode: SaveMode,
    hasSourceNote: boolean,
    onChoose: (choice: SaveDialogChoice) => void,
    hasBackupOriginal = false,
    onRestoreOriginal?: () => void
  ) {
    super(app);
    this.selectedMode = defaultMode;
    this.hasSourceNote = hasSourceNote;
    this.updateNoteLink = hasSourceNote;
    this.hasBackupOriginal = hasBackupOriginal;
    this.onChoose = onChoose;
    this.onRestoreOriginal = onRestoreOriginal;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('cloverink-save-modal');

    contentEl.createEl('h3', { text: 'Save annotated image' });

    const options: {
      mode: SaveMode;
      title: string;
      desc: string;
      badge: string;
      warning?: boolean;
    }[] = [
      {
        mode: 'annotated-copy',
        title: 'Save annotated copy',
        badge: 'Non-destructive',
        desc: 'Keeps the original image untouched and creates or updates an annotated .png copy with editable strokes.',
      },
      {
        mode: 'smart-overwrite',
        title: 'Smart overwrite original',
        badge: 'Editable backup',
        desc: 'Backs up the clean original into .cloverink/originals/ and embeds editable strokes into the image.',
      },
      {
        mode: 'permanent-overwrite',
        title: 'Permanent bake',
        badge: 'Destructive',
        desc: 'Flattens pixels directly onto the file and removes editable stroke data and backups. Ideal for permanent redaction.',
        warning: true,
      },
    ];

    const listEl = contentEl.createDiv({ cls: 'cloverink-save-options' });

    const renderOptions = () => {
      listEl.empty();
      for (const opt of options) {
        const card = listEl.createDiv({
          cls: `cloverink-save-card ${this.selectedMode === opt.mode ? 'is-selected' : ''} ${opt.warning ? 'is-warning' : ''}`,
        });
        const header = card.createDiv({ cls: 'cloverink-save-card-header' });
        header.createSpan({ text: opt.title, cls: 'cloverink-save-card-title' });
        header.createSpan({
          text: opt.badge,
          cls: `cloverink-save-badge ${opt.warning ? 'is-danger' : ''}`,
        });
        card.createEl('p', { text: opt.desc, cls: 'cloverink-save-card-desc' });

        card.addEventListener('click', () => {
          this.selectedMode = opt.mode;
          renderOptions();
        });
      }
    };

    renderOptions();

    if (this.hasSourceNote) {
      new Setting(contentEl)
        .setName('Update embed link in active note')
        .setDesc('For annotated copy, replace the original image link in your note with the annotated copy.')
        .addToggle((toggle) =>
          toggle.setValue(this.updateNoteLink).onChange((val) => {
            this.updateNoteLink = val;
          })
        );
    }

    const footer = contentEl.createDiv({ cls: 'cloverink-save-footer' });

    if (this.hasBackupOriginal && this.onRestoreOriginal) {
      const restoreBtn = footer.createEl('button', {
        text: 'Restore original image',
        cls: 'cloverink-restore-btn',
      });
      restoreBtn.addEventListener('click', () => {
        this.close();
        this.onRestoreOriginal?.();
      });
    }

    const cancelBtn = footer.createEl('button', { text: 'Cancel' });
    cancelBtn.addEventListener('click', () => this.close());

    const confirmBtn = footer.createEl('button', {
      text: 'Save',
      cls: 'mod-cta',
    });
    confirmBtn.addEventListener('click', () => {
      this.close();
      this.onChoose({
        mode: this.selectedMode,
        updateNoteLink: this.updateNoteLink,
      });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
