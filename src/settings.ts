import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type CloverInkPlugin from './main';
import { OpenMode, PaperTemplate, SaveLocationMode, SaveMode } from './types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class CloverInkSettingTab extends PluginSettingTab {
  plugin: CloverInkPlugin;

  constructor(app: App, plugin: CloverInkPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName('Editor').setHeading();

    new Setting(containerEl)
      .setName('Default editor mode')
      .setDesc('Choose whether CloverInk opens in a workspace tab or an overlay popup modal.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('tab', 'Workspace tab (fullscreen on mobile)')
          .addOption('modal', 'Overlay modal popup')
          .setValue(this.plugin.settings.defaultOpenMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultOpenMode = value as OpenMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Toolbar position')
      .setDesc('Place the editor toolbar at the top or bottom (bottom is easier to reach on tablets and phones).')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('top', 'Top')
          .addOption('bottom', 'Bottom')
          .setValue(this.plugin.settings.toolbarPosition)
          .onChange(async (value) => {
            this.plugin.settings.toolbarPosition = value as 'top' | 'bottom';
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Show annotate button on images')
      .setDesc('Show floating draw and expand buttons on images in reading view and live preview.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showImageHoverButton)
          .onChange(async (value) => {
            this.plugin.settings.showImageHoverButton = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName('Stylus and canvas').setHeading();

    new Setting(containerEl)
      .setName('Default stylus-only palm rejection')
      .setDesc('When enabled, only stylus or mouse draws while fingers pan and pinch-zoom.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultPenOnlyMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultPenOnlyMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Draw and hold smart shape snap')
      .setDesc('Hold the pen still at the end of a stroke to snap rough lines, arrows, rectangles, or circles into clean shapes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.drawAndHoldSnap)
          .onChange(async (value) => {
            this.plugin.settings.drawAndHoldSnap = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto-expand handwritten canvas')
      .setDesc('Automatically grow handwritten note pages when writing near the right or bottom edge.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoExpandCanvas)
          .onChange(async (value) => {
            this.plugin.settings.autoExpandCanvas = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Default paper template')
      .setDesc('Background guide pattern used when creating new handwritten notes.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('dot-grid', 'Dot grid')
          .addOption('lined', 'Lined')
          .addOption('grid', 'Square grid')
          .addOption('cornell', 'Cornell notes')
          .addOption('blank', 'Blank')
          .setValue(this.plugin.settings.defaultPaperTemplate)
          .onChange(async (value) => {
            this.plugin.settings.defaultPaperTemplate = value as PaperTemplate;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Export paper template in saved SVG')
      .setDesc('Include background template lines inside exported handwritten SVG notes by default.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultExportTemplate)
          .onChange(async (value) => {
            this.plugin.settings.defaultExportTemplate = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto dark and light mode ink adaptation')
      .setDesc('Adapt handwritten note ink polarity when Obsidian switches between light and dark themes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultAdaptToTheme)
          .onChange(async (value) => {
            this.plugin.settings.defaultAdaptToTheme = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Stroke simplification tolerance')
      .setDesc('Higher values reduce file size for sync; 0 keeps every raw pointer point (default: 0.4 px).')
      .addSlider((slider) =>
        slider
          .setLimits(0, 1.5, 0.1)
          .setValue(this.plugin.settings.simplificationTolerance)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.simplificationTolerance = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName('Storage and backups').setHeading();

    new Setting(containerEl)
      .setName('Default image save mode')
      .setDesc('How annotated images are saved by default when pressing Save.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('annotated-copy', 'Annotated copy (non-destructive, keeps original)')
          .addOption('smart-overwrite', 'Smart overwrite (backs up original, keeps strokes editable)')
          .addOption('permanent-overwrite', 'Permanent bake (destructive, no editable backup)')
          .setValue(this.plugin.settings.defaultSaveMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultSaveMode = value as SaveMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Annotated copy suffix')
      .setDesc('Appended to filenames when saving a non-destructive annotated copy.')
      .addText((text) =>
        text
          .setPlaceholder('-annotated')
          .setValue(this.plugin.settings.annotatedCopySuffix)
          .onChange(async (value) => {
            this.plugin.settings.annotatedCopySuffix = value.trim() || '-annotated';
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Save location for new notes and copies')
      .setDesc('Where new handwritten notes and annotated image copies are created.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('obsidian-default', 'Obsidian default attachment folder')
          .addOption('same-folder', 'Same folder as active note or source image')
          .addOption('custom', 'Custom vault folder')
          .setValue(this.plugin.settings.saveLocationMode)
          .onChange(async (value) => {
            this.plugin.settings.saveLocationMode = value as SaveLocationMode;
            await this.plugin.saveSettings();
            this.display();
          })
      );

    if (this.plugin.settings.saveLocationMode === 'custom') {
      new Setting(containerEl)
        .setName('Custom save folder')
        .setDesc('Vault-relative folder path for new CloverInk files.')
        .addText((text) =>
          text
            .setPlaceholder('CloverInk')
            .setValue(this.plugin.settings.customSaveFolder)
            .onChange(async (value) => {
              this.plugin.settings.customSaveFolder = value.trim() || 'CloverInk';
              await this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName('Smart overwrite backup folder')
      .setDesc('Hidden folder storing untouched original images when using smart overwrite.')
      .addText((text) =>
        text
          .setPlaceholder('.cloverink/originals')
          .setValue(this.plugin.settings.backupFolder)
          .onChange(async (value) => {
            this.plugin.settings.backupFolder = value.trim() || '.cloverink/originals';
            await this.plugin.saveSettings();
          })
      );

    const backupSetting = new Setting(containerEl)
      .setName('Orphaned original backups')
      .setDesc('Scanning backup folder...');

    void this.plugin.storage.inspectBackups().then((info) => {
      backupSetting.setDesc(
        `Stored backups: ${info.totalFiles} (${formatBytes(info.totalBytes)}). Orphaned unreferenced backups: ${info.orphanPaths.length}.`
      );
    });

    backupSetting.addButton((btn) =>
      btn.setButtonText('Clean orphaned backups').onClick(async () => {
        const res = await this.plugin.storage.purgeOrphanedBackups();
        new Notice(
          res.removedCount > 0
            ? `Removed ${res.removedCount} orphaned backup(s) (${formatBytes(res.freedBytes)} freed).`
            : 'No orphaned backups found.'
        );
        const updated = await this.plugin.storage.inspectBackups();
        backupSetting.setDesc(
          `Stored backups: ${updated.totalFiles} (${formatBytes(updated.totalBytes)}). Orphaned unreferenced backups: ${updated.orphanPaths.length}.`
        );
      })
    );
  }
}
