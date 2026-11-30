import { App, PluginSettingTab, Setting } from 'obsidian';
import type CloverInkPlugin from './main';
import { OpenMode, SaveLocationMode, SaveMode } from './types';

export class CloverInkSettingTab extends PluginSettingTab {
  plugin: CloverInkPlugin;

  constructor(app: App, plugin: CloverInkPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'CloverInk Settings' });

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
      .setDesc('Where new handwritten notes (.svg) and annotated image copies (.png) are created.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('obsidian-default', 'Obsidian default attachment folder')
          .addOption('same-folder', 'Same folder as active note / source image')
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
      .setDesc('Hidden folder storing untouched original images when using Smart Overwrite.')
      .addText((text) =>
        text
          .setPlaceholder('.cloverink/originals')
          .setValue(this.plugin.settings.backupFolder)
          .onChange(async (value) => {
            this.plugin.settings.backupFolder = value.trim() || '.cloverink/originals';
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Default Stylus-Only palm rejection')
      .setDesc('When enabled, only stylus/mouse draws while fingers pan and pinch-zoom.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultPenOnlyMode)
          .onChange(async (value) => {
            this.plugin.settings.defaultPenOnlyMode = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto Dark/Light mode ink adaptation')
      .setDesc('Adapt handwritten note (.svg) ink polarity when Obsidian switches between light and dark themes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultAdaptToTheme)
          .onChange(async (value) => {
            this.plugin.settings.defaultAdaptToTheme = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Toolbar position')
      .setDesc('Place the editor toolbar at the top or bottom (bottom is easier to reach on tablets/phones).')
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
      .setName('Show Annotate button on images')
      .setDesc('Show a subtle floating Annotate/Edit button on images in Reading View and Live Preview.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showImageHoverButton)
          .onChange(async (value) => {
            this.plugin.settings.showImageHoverButton = value;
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
  }
}
