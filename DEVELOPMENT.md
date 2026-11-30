# CloverInk Development & Release Guide

This document is for developers building, testing, and releasing **CloverInk**. For end-user documentation, see [README.md](./README.md).

---

## Prerequisites

- **Node.js** `20+` (tested on `v22.23.1`)
- **npm** `10+`
- **Git**

---

## Local Setup & Commands

```bash
npm install        # Install dependencies
npm run dev        # Watch mode (rebuilds main.js on edit)
npm run test       # Run Vitest unit tests
npm run build      # Typecheck (tsc -noEmit) + production bundle (main.js)
```

### Testing in a Local Obsidian Vault

1. Run `npm run build` to generate `main.js`.
2. Copy `main.js`, `manifest.json`, and `styles.css` (or symlink the repo) into `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian (`Ctrl/Cmd + R`) and enable **CloverInk** under **Settings → Community plugins**.

---

## Architecture Overview

CloverInk sets `"isDesktopOnly": false` in `manifest.json` so it runs across desktop, iOS, and Android. **Do not import Node.js built-ins** (`fs`, `path`, `crypto`, `buffer`, etc.) inside `src/`.

- `src/main.ts` — Plugin lifecycle, commands, ribbon icon, `file-menu` / `editor-menu`, and vault rename tracking.
- `src/types.ts` & `src/settings.ts` — Document schema (`CloverInkDocument`), pen presets, OCR config, and `PluginSettingTab`.
- `src/engine/`
  - `geometry.ts` — `perfect-freehand` presets, RDP simplification, partial vector stroke splitting, hit-testing, and lasso transforms.
  - `shapeRecognition.ts` — Draw & Hold shape recognition (lines, arrows, ellipses, rectangles).
  - `history.ts` — Snapshot undo/redo stack.
  - `renderer.ts` — Canvas2D rendering, rotated/flipped base image transforms, blur/pixelate redactions, paper templates, and PNG/OCR export.
- `src/storage/`
  - `pngMetadata.ts` — Pure `Uint8Array`/`DataView` PNG `iTXt` chunk codec with IEEE CRC-32 validation.
  - `svgCodec.ts` — Self-contained `.svg` serialization & `<metadata id="cloverink-data">` parser.
  - `vaultStorage.ts` — Vault/Adapter I/O, Annotated Copy / Smart Overwrite / Permanent Bake, backup restore, orphan backup cleanup, and Markdown OCR comment syncing.
- `src/ocr/`
  - `ocrComment.ts` — `%% cloverink-ocr-start ... %%` Markdown comment upsert/sanitization utilities.
  - `ocrService.ts` — Multi-provider vision OCR via Obsidian's `requestUrl()`.
- `src/ui/`
  - `CloverCanvasEditor.ts` — Core Pointer Events canvas editor, toolbar, popovers, zoom/status HUD, and shortcuts.
  - `CloverInkView.ts` & `CloverInkModal.ts` — Workspace tab (`ItemView`) and popup (`Modal`) hosts with unsaved-changes confirmation (`UnsavedChangesModal.ts`).
  - `ImageOverlayManager.ts` — Reading View & Live Preview embed enhancer, dark-mode SVG class toggling, and inline canvas mounting.
  - `SaveDialogModal.ts` & `OcrResultModal.ts` — Save-mode chooser and OCR transcript review modal.
- `tests/` — Vitest unit test suites (`geometry`, `pngMetadata`, `svgCodec`, `shapeRecognition`, `ocrComment`).

---

## Publishing Releases & Updates

### Release Automation
- `.npmrc` sets `tag-version-prefix=""` so tags have **no `v` prefix** (matching Obsidian's exact `manifest.json` requirement, e.g. `1.0.2`).
- `version-bump.mjs` automatically updates `manifest.json` (and `versions.json` when `minAppVersion` changes) during `npm version`.
- `.github/workflows/release.yml` runs on every pushed git tag, executes `npm ci && npm run test && npm run build`, generates GitHub artifact attestations (`actions/attest@v4`), and publishes a GitHub Release with `main.js`, `manifest.json`, and `styles.css`.

### Releasing a New Version

1. Ensure tests and production build pass cleanly:
   ```bash
   npm run test
   npm run build
   ```
2. Bump the version (`patch`, `minor`, or `major`) and create the tag:
   ```bash
   npm version patch
   ```
3. Push both `main` and the new tag to GitHub:
   ```bash
   git push CloverInk main --follow-tags
   ```
4. Check the **Actions** tab on GitHub to confirm the release succeeds. Existing users in Obsidian Community Plugins receive the update automatically without re-submitting to `community.obsidian.md`.
