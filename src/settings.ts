import { App, Notice, PluginSettingTab, Setting, SettingDefinitionItem } from 'obsidian';
import type CloverInkPlugin from './main';
import {
  clearOfflineOcrCache,
  ensureOfflineOcrAssets,
  getOcrCacheDir,
  getOfflineOcrCacheInfo,
} from './ocr/offlineOcr';
import {
  DEFAULT_PEN_PRESETS,
  DEFAULT_TOOLBAR_ITEMS,
  OcrProvider,
  OpenMode,
  PaperTemplate,
  PenPreset,
  PenType,
  PointerStyle,
  SaveLocationMode,
  ScribbleSensitivity,
  TOOLBAR_ITEM_LABELS,
  normalizeToolbarItems,
} from './types';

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

  private refreshDeclarativeTab(): void {
    const tabWithUpdate = this as unknown as { update?: () => void };
    if (typeof tabWithUpdate.update === 'function') {
      tabWithUpdate.update();
    }
  }

  private moveToolbarItem(index: number, delta: number): void {
    const items = normalizeToolbarItems(this.plugin.settings.toolbarItems);
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    const [moved] = items.splice(index, 1);
    items.splice(nextIdx, 0, moved);
    this.plugin.settings.toolbarItems = items;
    void this.plugin.saveSettings();
  }

  private renderPenPresetControls(setting: Setting, preset: PenPreset, idx: number): void {
    setting.controlEl.addClass('cloverink-preset-setting-row');
    const getEditablePresets = (): PenPreset[] =>
      this.plugin.settings.penPresets.length > 0
        ? this.plugin.settings.penPresets.map((p) => ({ ...p }))
        : DEFAULT_PEN_PRESETS.map((p) => ({ ...p }));

    const updatePreset = (patch: Partial<PenPreset>) => {
      const next = getEditablePresets();
      if (!next[idx]) return;
      next[idx] = { ...next[idx], ...patch };
      this.plugin.settings.penPresets = next;
      setting.setDesc(`${next[idx].label} · ${next[idx].penType} · ${next[idx].size}px`);
      void this.plugin.saveSettings();
    };

    setting
      .addText((text) =>
        text
          .setPlaceholder('Preset name')
          .setValue(preset.label)
          .onChange((val) => {
            updatePreset({ label: val.trim() || `Slot ${idx + 1}` });
          })
      )
      .addDropdown((dd) =>
        dd
          .addOption('ink', 'Fountain ink')
          .addOption('ballpoint', 'Ballpoint')
          .addOption('pencil', 'Pencil')
          .addOption('highlighter', 'Highlighter')
          .setValue(
            preset.penType === 'ballpoint' ||
              preset.penType === 'pencil' ||
              preset.penType === 'highlighter'
              ? preset.penType
              : 'ink'
          )
          .onChange((val) => {
            const penType = val as PenType;
            updatePreset({
              penType,
              tool: penType === 'highlighter' ? 'highlighter' : 'pen',
            });
          })
      )
      .addColorPicker((picker) =>
        picker.setValue(preset.color).onChange((val) => {
          updatePreset({ color: val });
        })
      )
      .addText((sizeInput) => {
        sizeInput.inputEl.type = 'number';
        sizeInput.inputEl.min = '1';
        sizeInput.inputEl.max = '24';
        sizeInput.inputEl.setAttribute('aria-label', `Slot ${idx + 1} stroke size`);
        sizeInput.inputEl.addClass('cloverink-preset-size-input');
        sizeInput.setValue(String(preset.size)).onChange((val) => {
          const parsed = Number(val);
          if (!Number.isFinite(parsed)) return;
          const clamped = Math.max(1, Math.min(24, Math.round(parsed)));
          updatePreset({ size: clamped });
        });
      });
  }

  private renderOfflineCacheRow(setting: Setting): void {
    const cacheDir = getOcrCacheDir(this.app);
    setting
      .setName('Offline OCR model cache')
      .setDesc(`Checking cached files in ${cacheDir}...`);

    void getOfflineOcrCacheInfo(this.app, this.plugin.settings.ocrOfflineLang).then((info) => {
      setting.setDesc(
        info.cached
          ? `Cached in ${cacheDir} (${formatBytes(info.totalBytes)}). Works 100% offline.`
          : `Not downloaded yet (${formatBytes(info.totalBytes)} cached in ${cacheDir}). Downloads automatically on first OCR run.`
      );
    });

    setting
      .addButton((btn) =>
        btn.setButtonText('Download model').onClick(() => {
          void (async () => {
            btn.setDisabled(true);
            try {
              await ensureOfflineOcrAssets(
                this.app,
                this.plugin.settings.ocrOfflineLang,
                (msg) => {
                  setting.setDesc(msg);
                }
              );
              const updated = await getOfflineOcrCacheInfo(
                this.app,
                this.plugin.settings.ocrOfflineLang
              );
              setting.setDesc(
                `Cached in ${cacheDir} (${formatBytes(updated.totalBytes)}). Works 100% offline.`
              );
              new Notice('Offline OCR model downloaded and cached.');
            } catch (err) {
              new Notice(
                `Download failed: ${err instanceof Error ? err.message : String(err)}`
              );
            } finally {
              btn.setDisabled(false);
            }
          })();
        })
      )
      .addButton((btn) =>
        btn.setButtonText('Clear cache').onClick(() => {
          void (async () => {
            await clearOfflineOcrCache(this.app);
            setting.setDesc(`Offline OCR cache cleared in ${cacheDir} (0 B).`);
            new Notice('Cleared offline OCR cache.');
          })();
        })
      );
  }

  private renderCleanupRow(setting: Setting): void {
    setting
      .setName('Superseded originals and legacy backups')
      .setDesc('Scanning vault...');

    const updateDesc = (info: {
      unusedOriginals: { path: string }[];
      unusedOriginalBytes: number;
      legacyBackupPaths: string[];
      legacyBackupBytes: number;
    }) => {
      const parts: string[] = [];
      parts.push(
        `${info.unusedOriginals.length} unlinked original(s) (${formatBytes(info.unusedOriginalBytes)}) superseded by self-contained -annotated copies`
      );
      if (info.legacyBackupPaths.length > 0) {
        parts.push(
          `${info.legacyBackupPaths.length} legacy backup(s) (${formatBytes(info.legacyBackupBytes)})`
        );
      }
      setting.setDesc(`${parts.join('; ')}. Moves unlinked originals to Obsidian Trash.`);
    };

    void this.plugin.storage.inspectVaultCleanup().then(updateDesc);

    setting.addButton((btn) =>
      btn.setButtonText('Clean up').onClick(() => {
        void (async () => {
          btn.setDisabled(true);
          try {
            const res = await this.plugin.storage.runVaultCleanup();
            const totalRemoved = res.trashedOriginals + res.removedBackups;
            new Notice(
              totalRemoved > 0
                ? `Cleaned ${res.trashedOriginals} unused original(s) and ${res.removedBackups} legacy backup(s) (${formatBytes(res.freedBytes)} freed).`
                : 'No unlinked originals or legacy backups found.'
            );
            const updated = await this.plugin.storage.inspectVaultCleanup();
            updateDesc(updated);
          } finally {
            btn.setDisabled(false);
          }
        })();
      })
    );
  }

  getControlValue(key: string): unknown {
    if (key === 'pastedImageMaxDimension') {
      return String(this.plugin.settings.pastedImageMaxDimension ?? 4096);
    }
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const settingsObj = this.plugin.settings as unknown as Record<string, unknown>;
    let needsRefresh = false;

    if (key === 'annotatedCopySuffix' && typeof value === 'string') {
      settingsObj[key] = value.trim() || '-annotated';
    } else if (key === 'customSaveFolder' && typeof value === 'string') {
      settingsObj[key] = value.trim() || 'CloverInk';
    } else if (key === 'pastedImageMaxDimension') {
      const parsed = Number(value);
      this.plugin.settings.pastedImageMaxDimension =
        Number.isFinite(parsed) && parsed >= 0 ? parsed : 4096;
    } else if (key === 'ocrOfflineLang' && typeof value === 'string') {
      settingsObj[key] = value.trim() || 'eng';
      needsRefresh = true;
    } else if (key === 'ocrEndpoint' && typeof value === 'string') {
      settingsObj[key] = value.trim() || 'https://api.openai.com/v1/chat/completions';
    } else if (key === 'ocrModel' || key === 'ocrLanguageHint') {
      settingsObj[key] = typeof value === 'string' ? value.trim() : value;
    } else if (key === 'ocrProvider') {
      const nextProvider = value as OcrProvider;
      this.plugin.settings.ocrProvider = nextProvider;
      if (nextProvider === 'gemini' && this.plugin.settings.ocrModel === 'gpt-4o-mini') {
        this.plugin.settings.ocrModel = 'gemini-2.5-flash';
      } else if (
        nextProvider === 'openai-compatible' &&
        this.plugin.settings.ocrModel === 'gemini-2.5-flash'
      ) {
        this.plugin.settings.ocrModel = 'gpt-4o-mini';
      }
      needsRefresh = true;
    } else if (key === 'saveLocationMode') {
      this.plugin.settings.saveLocationMode = value as SaveLocationMode;
      needsRefresh = true;
    } else if (key === 'pointerStyle') {
      this.plugin.settings.pointerStyle = value as PointerStyle;
      needsRefresh = true;
    } else if (key === 'scribbleToErase') {
      this.plugin.settings.scribbleToErase = Boolean(value);
      needsRefresh = true;
    } else if (key === 'scribbleSensitivity') {
      this.plugin.settings.scribbleSensitivity = value as ScribbleSensitivity;
    } else if (key === 'toolbarPosition') {
      this.plugin.settings.toolbarPosition = value as 'top' | 'bottom';
      this.plugin.settings.toolbarFloatingPos = null;
    } else {
      settingsObj[key] = value;
    }

    await this.plugin.saveSettings();
    if (needsRefresh) {
      this.refreshDeclarativeTab();
    }
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const toolbarItems = normalizeToolbarItems(this.plugin.settings.toolbarItems);

    return [
      {
        type: 'group',
        heading: 'Editor',
        items: [
          {
            name: 'Default editor mode',
            desc: 'Choose whether CloverInk opens in a workspace tab or an overlay popup modal.',
            control: {
              type: 'dropdown',
              key: 'defaultOpenMode',
              options: {
                tab: 'Workspace tab (fullscreen on mobile)',
                modal: 'Overlay modal popup',
              },
            },
          },
          {
            name: 'Toolbar position',
            desc: 'Place the editor toolbar at the top or bottom (bottom is easier to reach on tablets and phones).',
            control: {
              type: 'dropdown',
              key: 'toolbarPosition',
              options: {
                top: 'Top',
                bottom: 'Bottom',
              },
            },
          },
          {
            name: 'Toolbar icon size',
            desc: 'Adjust the size of toolbar icons and buttons (14–28 px).',
            control: {
              type: 'slider',
              key: 'toolbarIconSize',
              min: 14,
              max: 28,
              step: 1,
              displayFormat: (v) => `${v}px`,
            },
          },
          {
            name: 'Show annotate button on images',
            desc: 'Show floating draw, crisp zoom, and full-editor buttons on images in reading view and live preview.',
            control: {
              type: 'toggle',
              key: 'showImageHoverButton',
            },
          },
          {
            name: 'Paste clipboard images on mobile and tablet',
            desc: 'Intercept clipboard image pastes in Markdown notes on Android/iOS tablets and save them as note embeds.',
            control: {
              type: 'toggle',
              key: 'enableMobileClipboardPaste',
            },
          },
        ],
      },
      {
        type: 'list',
        heading: 'Toolbar layout',
        extraButtons: [
          (btn) =>
            btn
              .setIcon('rotate-ccw')
              .setTooltip('Reset toolbar order')
              .onClick(() => {
                this.plugin.settings.toolbarItems = DEFAULT_TOOLBAR_ITEMS.map((item) => ({
                  ...item,
                }));
                void this.plugin.saveSettings().then(() => {
                  this.refreshDeclarativeTab();
                  new Notice('Reset toolbar layout to defaults.');
                });
              }),
        ],
        onReorder: (oldIndex, newIndex) => {
          const items = normalizeToolbarItems(this.plugin.settings.toolbarItems);
          if (
            oldIndex < 0 ||
            oldIndex >= items.length ||
            newIndex < 0 ||
            newIndex >= items.length
          ) {
            return;
          }
          const [moved] = items.splice(oldIndex, 1);
          items.splice(newIndex, 0, moved);
          this.plugin.settings.toolbarItems = items;
          void this.plugin.saveSettings().then(() => {
            this.refreshDeclarativeTab();
          });
        },
        items: toolbarItems.map((item, idx) => ({
          name: TOOLBAR_ITEM_LABELS[item.id],
          desc: item.visible
            ? 'Shown on the 1-line floating toolbar'
            : 'Placed inside the ... More menu',
          render: (setting) => {
            setting
              .addExtraButton((btn) =>
                btn
                  .setIcon('arrow-up')
                  .setTooltip('Move earlier')
                  .setDisabled(idx === 0)
                  .onClick(() => {
                    this.moveToolbarItem(idx, -1);
                    this.refreshDeclarativeTab();
                  })
              )
              .addExtraButton((btn) =>
                btn
                  .setIcon('arrow-down')
                  .setTooltip('Move later')
                  .setDisabled(idx === toolbarItems.length - 1)
                  .onClick(() => {
                    this.moveToolbarItem(idx, 1);
                    this.refreshDeclarativeTab();
                  })
              )
              .addToggle((toggle) =>
                toggle.setValue(item.visible).onChange((visible) => {
                  const list = normalizeToolbarItems(this.plugin.settings.toolbarItems);
                  if (list[idx]) {
                    list[idx] = { ...list[idx], visible };
                    this.plugin.settings.toolbarItems = list;
                    void this.plugin.saveSettings().then(() => {
                      this.refreshDeclarativeTab();
                    });
                  }
                })
              );
          },
        })),
      },
      {
        type: 'list',
        heading: 'Pinned pen slots',
        extraButtons: [
          (btn) =>
            btn
              .setIcon('rotate-ccw')
              .setTooltip('Reset pinned pen presets')
              .onClick(() => {
                this.plugin.settings.penPresets = DEFAULT_PEN_PRESETS.map((p) => ({ ...p }));
                void this.plugin.saveSettings().then(() => {
                  this.refreshDeclarativeTab();
                  new Notice('Reset pinned pen presets to defaults.');
                });
              }),
        ],
        items: (this.plugin.settings.penPresets.length > 0
          ? this.plugin.settings.penPresets
          : DEFAULT_PEN_PRESETS
        ).map((preset, idx) => ({
          name: `Slot ${idx + 1}`,
          desc: `${preset.label} · ${preset.penType} · ${preset.size}px`,
          render: (setting) => {
            this.renderPenPresetControls(setting, preset, idx);
          },
        })),
      },
      {
        type: 'group',
        heading: 'Stylus and canvas',
        items: [
          {
            name: 'Default stylus-only palm rejection',
            desc: 'When enabled, only stylus or mouse draws while fingers pan and pinch-zoom.',
            control: {
              type: 'toggle',
              key: 'defaultPenOnlyMode',
            },
          },
          {
            name: 'Canvas pointer figure',
            desc: 'Choose the custom pointer shape displayed when drawing or annotating on the canvas.',
            control: {
              type: 'dropdown',
              key: 'pointerStyle',
              options: {
                circle: 'Circle ring',
                dot: 'Filled dot',
                pen: 'Pen nib',
                'crosshair-figure': 'Crosshair (+)',
                target: 'Target reticle',
                diamond: 'Diamond tip',
                default: 'System default cursor',
              },
            },
          },
          {
            name: 'Pointer size',
            desc: 'Adjust the size of the custom canvas pointer figure (4–32 px).',
            visible: () => this.plugin.settings.pointerStyle !== 'default',
            control: {
              type: 'slider',
              key: 'pointerSize',
              min: 4,
              max: 32,
              step: 1,
              displayFormat: (v) => `${v}px`,
            },
          },
          {
            name: 'Ruler-straight highlighter snap',
            desc: 'Automatically straighten horizontal or vertical highlighter strokes.',
            control: {
              type: 'toggle',
              key: 'straightHighlighter',
            },
          },
          {
            name: 'Scribble-to-erase gesture',
            desc: 'Rapidly scribble back and forth with a pen to erase ink without switching tools (disabled on Pencil and protects pasted images).',
            control: {
              type: 'toggle',
              key: 'scribbleToErase',
            },
          },
          {
            name: 'Scribble-to-erase sensitivity',
            desc: 'Strict requires deliberate dense back-and-forth scratching to avoid erasing cursive handwriting or sketches.',
            visible: () => this.plugin.settings.scribbleToErase,
            control: {
              type: 'dropdown',
              key: 'scribbleSensitivity',
              options: {
                strict: 'Strict (recommended)',
                balanced: 'Balanced',
              },
            },
          },
          {
            name: 'Draw and hold smart shape snap',
            desc: 'Hold the pen still at the end of a stroke to snap rough lines, arrows, rectangles, or circles into clean shapes.',
            control: {
              type: 'toggle',
              key: 'drawAndHoldSnap',
            },
          },
          {
            name: 'Auto-expand canvas and image margins',
            desc: 'Automatically grow handwritten pages or image margins when writing near the edges.',
            control: {
              type: 'toggle',
              key: 'autoExpandCanvas',
            },
          },
          {
            name: 'Default paper template',
            desc: 'Background guide pattern used when creating new handwritten notes.',
            control: {
              type: 'dropdown',
              key: 'defaultPaperTemplate',
              options: {
                'dot-grid': 'Dot grid',
                lined: 'Lined',
                grid: 'Square grid',
                cornell: 'Cornell notes',
                blank: 'Blank',
              },
            },
          },
          {
            name: 'Export paper template in saved SVG',
            desc: 'Include background template lines inside exported handwritten SVG notes by default.',
            control: {
              type: 'toggle',
              key: 'defaultExportTemplate',
            },
          },
          {
            name: 'Auto dark and light mode ink adaptation',
            desc: 'Adapt handwritten note ink polarity when Obsidian switches between light and dark themes.',
            control: {
              type: 'toggle',
              key: 'defaultAdaptToTheme',
            },
          },
          {
            name: 'Stroke simplification tolerance',
            desc: '0 keeps every raw pen point so handwriting never snaps or changes after lifting (default: 0). Higher values delete tiny bends to shrink file size.',
            control: {
              type: 'slider',
              key: 'simplificationTolerance',
              min: 0,
              max: 1.5,
              step: 0.1,
            },
          },
        ],
      },
      {
        type: 'group',
        heading: 'Storage',
        items: [
          {
            name: 'Annotated copy suffix',
            desc: 'Appended to filenames when saving a non-destructive annotated copy.',
            control: {
              type: 'text',
              key: 'annotatedCopySuffix',
              placeholder: '-annotated',
            },
          },
          {
            name: 'Save location for new notes and copies',
            desc: 'Where new handwritten notes and annotated image copies are created.',
            control: {
              type: 'dropdown',
              key: 'saveLocationMode',
              options: {
                'obsidian-default': 'Obsidian default attachment folder',
                'same-folder': 'Same folder as active note or source image',
                custom: 'Custom vault folder',
              },
            },
          },
          {
            name: 'Custom save folder',
            desc: 'Vault-relative folder path for new CloverInk files.',
            visible: () => this.plugin.settings.saveLocationMode === 'custom',
            control: {
              type: 'text',
              key: 'customSaveFolder',
              placeholder: 'CloverInk',
            },
          },
          {
            name: 'Pasted image max resolution',
            desc: 'Controls maximum width/height when pasting images onto a canvas. Annotated copies also embed originals for lossless re-editing.',
            control: {
              type: 'dropdown',
              key: 'pastedImageMaxDimension',
              options: {
                '4096': '4096 px (Crisp 4K — recommended)',
                '2048': '2048 px (Smaller files)',
                '0': 'Original full size',
              },
            },
          },
          {
            name: 'Superseded originals and legacy backups',
            desc: 'Inspect and clean up unlinked originals whose -annotated copies are already self-contained.',
            render: (setting) => {
              this.renderCleanupRow(setting);
            },
          },
        ],
      },
      {
        type: 'group',
        heading: 'OCR (image and handwriting)',
        items: [
          {
            name: 'OCR provider',
            desc: 'Recognizes both printed text inside images and handwritten annotations. Built-in offline OCR caches ~8 MB inside the plugin folder; manual mode makes zero downloads.',
            control: {
              type: 'dropdown',
              key: 'ocrProvider',
              options: {
                'offline-builtin': 'Built-in offline OCR (zero API setup)',
                gemini: 'Google Gemini Vision (API key)',
                'openai-compatible': 'OpenAI-compatible / Ollama / OpenRouter',
                manual: 'Manual transcript only (no model)',
              },
            },
          },
          {
            name: 'Offline OCR language',
            desc: 'Tesseract language code(s) separated by + (for example eng, ben, deu, eng+fra, jpn).',
            visible: () => this.plugin.settings.ocrProvider === 'offline-builtin',
            control: {
              type: 'text',
              key: 'ocrOfflineLang',
              placeholder: 'eng',
            },
          },
          {
            name: 'Offline OCR model cache',
            desc: `Manage offline OCR engine and model files cached in ${getOcrCacheDir(this.app)}.`,
            visible: () => this.plugin.settings.ocrProvider === 'offline-builtin',
            render: (setting) => {
              this.renderOfflineCacheRow(setting);
            },
          },
          {
            name: 'API endpoint URL',
            desc: 'Chat completions endpoint (for local Ollama use http://localhost:11434/v1/chat/completions).',
            visible: () => this.plugin.settings.ocrProvider === 'openai-compatible',
            control: {
              type: 'text',
              key: 'ocrEndpoint',
              placeholder: 'https://api.openai.com/v1/chat/completions',
            },
          },
          {
            name: 'Model name',
            desc: 'Vision model ID (for example gemini-2.5-flash, gpt-4o-mini, or llava).',
            visible: () =>
              this.plugin.settings.ocrProvider === 'gemini' ||
              this.plugin.settings.ocrProvider === 'openai-compatible',
            control: {
              type: 'text',
              key: 'ocrModel',
              placeholder:
                this.plugin.settings.ocrProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini',
            },
          },
          {
            name: 'API key',
            desc: 'Stored locally in Obsidian plugin data; leave blank for keyless local Ollama endpoints.',
            visible: () =>
              this.plugin.settings.ocrProvider === 'gemini' ||
              this.plugin.settings.ocrProvider === 'openai-compatible',
            render: (setting) => {
              setting.addText((text) => {
                text.inputEl.type = 'password';
                text
                  .setPlaceholder('Enter API key')
                  .setValue(this.plugin.settings.ocrApiKey)
                  .onChange((value) => {
                    this.plugin.settings.ocrApiKey = value.trim();
                    void this.plugin.saveSettings();
                  });
              });
            },
          },
          {
            name: 'Language or context hint',
            desc: 'Optional hint (for example English + math formulas, Bengali, or medical notes).',
            visible: () =>
              this.plugin.settings.ocrProvider === 'gemini' ||
              this.plugin.settings.ocrProvider === 'openai-compatible',
            control: {
              type: 'text',
              key: 'ocrLanguageHint',
              placeholder: 'Optional language hint',
            },
          },
          {
            name: 'Write hidden search comment in Markdown',
            desc: 'Store recognized OCR text inside a hidden %% comment beneath the embed so Obsidian global search indexes it without cluttering notes.',
            control: {
              type: 'toggle',
              key: 'ocrWriteMarkdownComment',
            },
          },
          {
            name: 'Automatically run OCR on save',
            desc: 'Opt-in: recognize text automatically when saving notes or annotated images.',
            control: {
              type: 'toggle',
              key: 'ocrAutoRunOnSave',
            },
          },
        ],
      },
    ];
  }

  // Legacy imperative fallback for Obsidian versions prior to 1.13.0
  display(): void {
    this.renderFallbackSettings();
  }

  private renderFallbackSettings(): void {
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
          .onChange((value) => {
            this.plugin.settings.defaultOpenMode = value as OpenMode;
            void this.plugin.saveSettings();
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
          .onChange((value) => {
            this.plugin.settings.toolbarPosition = value as 'top' | 'bottom';
            this.plugin.settings.toolbarFloatingPos = null;
            void this.plugin.saveSettings();
          })
      );

    const iconSizeSetting = new Setting(containerEl)
      .setName('Toolbar icon size')
      .setDesc(`Adjust the size of toolbar icons and buttons (${this.plugin.settings.toolbarIconSize}px).`)
      .addSlider((slider) =>
        slider
          .setLimits(14, 28, 1)
          .setValue(this.plugin.settings.toolbarIconSize)
          .onChange((value) => {
            this.plugin.settings.toolbarIconSize = value;
            iconSizeSetting.setDesc(`Adjust the size of toolbar icons and buttons (${value}px).`);
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Show annotate button on images')
      .setDesc('Show floating draw, crisp zoom, and full-editor buttons on images in reading view and live preview.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.showImageHoverButton)
          .onChange((value) => {
            this.plugin.settings.showImageHoverButton = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Paste clipboard images on mobile and tablet')
      .setDesc('Intercept clipboard image pastes in Markdown notes on Android/iOS tablets and save them as note embeds.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableMobileClipboardPaste)
          .onChange((value) => {
            this.plugin.settings.enableMobileClipboardPaste = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Toolbar layout')
      .setHeading()
      .addExtraButton((btn) =>
        btn
          .setIcon('rotate-ccw')
          .setTooltip('Reset toolbar order')
          .onClick(() => {
            this.plugin.settings.toolbarItems = DEFAULT_TOOLBAR_ITEMS.map((item) => ({ ...item }));
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
              new Notice('Reset toolbar layout to defaults.');
            });
          })
      );

    const toolbarItems = normalizeToolbarItems(this.plugin.settings.toolbarItems);
    toolbarItems.forEach((item, idx) => {
      new Setting(containerEl)
        .setName(TOOLBAR_ITEM_LABELS[item.id])
        .setDesc(
          item.visible
            ? 'Shown on the 1-line floating toolbar'
            : 'Placed inside the ... More menu'
        )
        .addExtraButton((btn) =>
          btn
            .setIcon('arrow-up')
            .setTooltip('Move earlier')
            .setDisabled(idx === 0)
            .onClick(() => {
              this.moveToolbarItem(idx, -1);
              this.renderFallbackSettings();
            })
        )
        .addExtraButton((btn) =>
          btn
            .setIcon('arrow-down')
            .setTooltip('Move later')
            .setDisabled(idx === toolbarItems.length - 1)
            .onClick(() => {
              this.moveToolbarItem(idx, 1);
              this.renderFallbackSettings();
            })
        )
        .addToggle((toggle) =>
          toggle.setValue(item.visible).onChange((visible) => {
            const next = normalizeToolbarItems(this.plugin.settings.toolbarItems);
            if (next[idx]) {
              next[idx] = { ...next[idx], visible };
              this.plugin.settings.toolbarItems = next;
              void this.plugin.saveSettings().then(() => {
                this.renderFallbackSettings();
              });
            }
          })
        );
    });

    new Setting(containerEl)
      .setName('Pinned pen slots')
      .setHeading()
      .addExtraButton((btn) =>
        btn
          .setIcon('rotate-ccw')
          .setTooltip('Reset pinned pen presets')
          .onClick(() => {
            this.plugin.settings.penPresets = DEFAULT_PEN_PRESETS.map((p) => ({ ...p }));
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
              new Notice('Reset pinned pen presets to defaults.');
            });
          })
      );

    const presets =
      this.plugin.settings.penPresets.length > 0
        ? this.plugin.settings.penPresets
        : DEFAULT_PEN_PRESETS;
    presets.forEach((preset, idx) => {
      const s = new Setting(containerEl)
        .setName(`Slot ${idx + 1}`)
        .setDesc(`${preset.label} · ${preset.penType} · ${preset.size}px`);
      this.renderPenPresetControls(s, preset, idx);
    });

    new Setting(containerEl).setName('Stylus and canvas').setHeading();

    new Setting(containerEl)
      .setName('Default stylus-only palm rejection')
      .setDesc('When enabled, only stylus or mouse draws while fingers pan and pinch-zoom.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultPenOnlyMode)
          .onChange((value) => {
            this.plugin.settings.defaultPenOnlyMode = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Canvas pointer figure')
      .setDesc('Choose the custom pointer shape displayed when drawing or annotating on the canvas.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('circle', 'Circle ring')
          .addOption('dot', 'Filled dot')
          .addOption('pen', 'Pen nib')
          .addOption('crosshair-figure', 'Crosshair (+)')
          .addOption('target', 'Target reticle')
          .addOption('diamond', 'Diamond tip')
          .addOption('default', 'System default cursor')
          .setValue(this.plugin.settings.pointerStyle)
          .onChange((value) => {
            this.plugin.settings.pointerStyle = value as PointerStyle;
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
            });
          })
      );

    if (this.plugin.settings.pointerStyle !== 'default') {
      const ptrSizeSetting = new Setting(containerEl)
        .setName('Pointer size')
        .setDesc(`Adjust the size of the custom canvas pointer figure (${this.plugin.settings.pointerSize}px).`)
        .addSlider((slider) =>
          slider
            .setLimits(4, 32, 1)
            .setValue(this.plugin.settings.pointerSize)
            .onChange((value) => {
              this.plugin.settings.pointerSize = value;
              ptrSizeSetting.setDesc(
                `Adjust the size of the custom canvas pointer figure (${value}px).`
              );
              void this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName('Ruler-straight highlighter snap')
      .setDesc('Automatically straighten horizontal or vertical highlighter strokes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.straightHighlighter)
          .onChange((value) => {
            this.plugin.settings.straightHighlighter = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Scribble-to-erase gesture')
      .setDesc('Rapidly scribble back and forth with a pen to erase ink without switching tools (disabled on Pencil and protects pasted images).')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.scribbleToErase)
          .onChange((value) => {
            this.plugin.settings.scribbleToErase = value;
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
            });
          })
      );

    if (this.plugin.settings.scribbleToErase) {
      new Setting(containerEl)
        .setName('Scribble-to-erase sensitivity')
        .setDesc('Strict requires deliberate dense back-and-forth scratching to avoid erasing cursive handwriting or sketches.')
        .addDropdown((dropdown) =>
          dropdown
            .addOption('strict', 'Strict (recommended)')
            .addOption('balanced', 'Balanced')
            .setValue(this.plugin.settings.scribbleSensitivity)
            .onChange((value) => {
              this.plugin.settings.scribbleSensitivity = value as ScribbleSensitivity;
              void this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName('Draw and hold smart shape snap')
      .setDesc('Hold the pen still at the end of a stroke to snap rough lines, arrows, rectangles, or circles into clean shapes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.drawAndHoldSnap)
          .onChange((value) => {
            this.plugin.settings.drawAndHoldSnap = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto-expand canvas and image margins')
      .setDesc('Automatically grow handwritten pages or image margins when writing near the edges.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoExpandCanvas)
          .onChange((value) => {
            this.plugin.settings.autoExpandCanvas = value;
            void this.plugin.saveSettings();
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
          .onChange((value) => {
            this.plugin.settings.defaultPaperTemplate = value as PaperTemplate;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Export paper template in saved SVG')
      .setDesc('Include background template lines inside exported handwritten SVG notes by default.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultExportTemplate)
          .onChange((value) => {
            this.plugin.settings.defaultExportTemplate = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Auto dark and light mode ink adaptation')
      .setDesc('Adapt handwritten note ink polarity when Obsidian switches between light and dark themes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.defaultAdaptToTheme)
          .onChange((value) => {
            this.plugin.settings.defaultAdaptToTheme = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Stroke simplification tolerance')
      .setDesc('0 keeps every raw pen point so handwriting never snaps or changes after lifting (default: 0). Higher values delete tiny bends to shrink file size.')
      .addSlider((slider) =>
        slider
          .setLimits(0, 1.5, 0.1)
          .setValue(this.plugin.settings.simplificationTolerance)
          .onChange((value) => {
            this.plugin.settings.simplificationTolerance = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl).setName('Storage').setHeading();

    new Setting(containerEl)
      .setName('Annotated copy suffix')
      .setDesc('Appended to filenames when saving a non-destructive annotated copy.')
      .addText((text) =>
        text
          .setPlaceholder('-annotated')
          .setValue(this.plugin.settings.annotatedCopySuffix)
          .onChange((value) => {
            this.plugin.settings.annotatedCopySuffix = value.trim() || '-annotated';
            void this.plugin.saveSettings();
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
          .onChange((value) => {
            this.plugin.settings.saveLocationMode = value as SaveLocationMode;
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
            });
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
            .onChange((value) => {
              this.plugin.settings.customSaveFolder = value.trim() || 'CloverInk';
              void this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName('Pasted image max resolution')
      .setDesc('Controls maximum width/height when pasting images onto a canvas. Annotated copies also embed originals for lossless re-editing.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('4096', '4096 px (Crisp 4K — recommended)')
          .addOption('2048', '2048 px (Smaller files)')
          .addOption('0', 'Original full size')
          .setValue(String(this.plugin.settings.pastedImageMaxDimension ?? 4096))
          .onChange((value) => {
            const parsed = Number(value);
            this.plugin.settings.pastedImageMaxDimension =
              Number.isFinite(parsed) && parsed >= 0 ? parsed : 4096;
            void this.plugin.saveSettings();
          })
      );

    const cleanupSetting = new Setting(containerEl);
    this.renderCleanupRow(cleanupSetting);

    new Setting(containerEl).setName('OCR (image and handwriting)').setHeading();

    new Setting(containerEl)
      .setName('OCR provider')
      .setDesc('Recognizes both printed text inside images and handwritten annotations. Built-in offline OCR caches ~8 MB inside the plugin folder; manual mode makes zero downloads.')
      .addDropdown((dropdown) =>
        dropdown
          .addOption('offline-builtin', 'Built-in offline OCR (zero API setup)')
          .addOption('gemini', 'Google Gemini Vision (API key)')
          .addOption('openai-compatible', 'OpenAI-compatible / Ollama / OpenRouter')
          .addOption('manual', 'Manual transcript only (no model)')
          .setValue(this.plugin.settings.ocrProvider)
          .onChange((value) => {
            const nextProvider = value as OcrProvider;
            this.plugin.settings.ocrProvider = nextProvider;
            if (nextProvider === 'gemini' && this.plugin.settings.ocrModel === 'gpt-4o-mini') {
              this.plugin.settings.ocrModel = 'gemini-2.5-flash';
            } else if (
              nextProvider === 'openai-compatible' &&
              this.plugin.settings.ocrModel === 'gemini-2.5-flash'
            ) {
              this.plugin.settings.ocrModel = 'gpt-4o-mini';
            }
            void this.plugin.saveSettings().then(() => {
              this.renderFallbackSettings();
            });
          })
      );

    if (this.plugin.settings.ocrProvider === 'offline-builtin') {
      new Setting(containerEl)
        .setName('Offline OCR language')
        .setDesc('Tesseract language code(s) separated by + (for example eng, ben, deu, eng+fra, jpn).')
        .addText((text) =>
          text
            .setPlaceholder('eng')
            .setValue(this.plugin.settings.ocrOfflineLang)
            .onChange((value) => {
              this.plugin.settings.ocrOfflineLang = value.trim() || 'eng';
              void this.plugin.saveSettings();
            })
        );

      const cacheSetting = new Setting(containerEl);
      this.renderOfflineCacheRow(cacheSetting);
    }

    if (this.plugin.settings.ocrProvider === 'openai-compatible') {
      new Setting(containerEl)
        .setName('API endpoint URL')
        .setDesc('Chat completions endpoint (for local Ollama use http://localhost:11434/v1/chat/completions).')
        .addText((text) =>
          text
            .setPlaceholder('https://api.openai.com/v1/chat/completions')
            .setValue(this.plugin.settings.ocrEndpoint)
            .onChange((value) => {
              this.plugin.settings.ocrEndpoint =
                value.trim() || 'https://api.openai.com/v1/chat/completions';
              void this.plugin.saveSettings();
            })
        );
    }

    if (
      this.plugin.settings.ocrProvider === 'gemini' ||
      this.plugin.settings.ocrProvider === 'openai-compatible'
    ) {
      new Setting(containerEl)
        .setName('Model name')
        .setDesc('Vision model ID (for example gemini-2.5-flash, gpt-4o-mini, or llava).')
        .addText((text) =>
          text
            .setPlaceholder(
              this.plugin.settings.ocrProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'
            )
            .setValue(this.plugin.settings.ocrModel)
            .onChange((value) => {
              this.plugin.settings.ocrModel = value.trim();
              void this.plugin.saveSettings();
            })
        );

      new Setting(containerEl)
        .setName('API key')
        .setDesc('Stored locally in Obsidian plugin data; leave blank for keyless local Ollama endpoints.')
        .addText((text) => {
          text.inputEl.type = 'password';
          text
            .setPlaceholder('Enter API key')
            .setValue(this.plugin.settings.ocrApiKey)
            .onChange((value) => {
              this.plugin.settings.ocrApiKey = value.trim();
              void this.plugin.saveSettings();
            });
        });

      new Setting(containerEl)
        .setName('Language or context hint')
        .setDesc('Optional hint (for example English + math formulas, Bengali, or medical notes).')
        .addText((text) =>
          text
            .setPlaceholder('Optional language hint')
            .setValue(this.plugin.settings.ocrLanguageHint)
            .onChange((value) => {
              this.plugin.settings.ocrLanguageHint = value.trim();
              void this.plugin.saveSettings();
            })
        );
    }

    new Setting(containerEl)
      .setName('Write hidden search comment in Markdown')
      .setDesc('Store recognized OCR text inside a hidden %% comment beneath the embed so Obsidian global search indexes it without cluttering notes.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.ocrWriteMarkdownComment)
          .onChange((value) => {
            this.plugin.settings.ocrWriteMarkdownComment = value;
            void this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName('Automatically run OCR on save')
      .setDesc('Opt-in: recognize text automatically when saving notes or annotated images.')
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.ocrAutoRunOnSave)
          .onChange((value) => {
            this.plugin.settings.ocrAutoRunOnSave = value;
            void this.plugin.saveSettings();
          })
      );
  }
}
