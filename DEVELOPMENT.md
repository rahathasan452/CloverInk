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

CloverInk sets `"isDesktopOnly": false` in `manifest.json` so it runs across desktop, iOS, and Android. **Do not import Node.js built-ins** (`fs`, `path`, `crypto`, `buffer`, etc.) inside `src/`. `esbuild.config.mjs` explicitly sets `platform: "browser"` so third-party packages such as `tesseract.js` bundle strictly browser code without Node `require()` calls in `main.js`.

- `src/main.ts` — Plugin lifecycle, commands, ribbon icon, `file-menu` / `editor-menu`, and vault rename tracking.
- `src/types.ts` & `src/settings.ts` — Document schema (`CloverInkDocument`, rich `TextElement` styling, editable `ToolbarItemConfig` & `normalizeToolbarItems()`, custom `PointerStyle`/`pointerSize`, `toolbarIconSize`, OCR settings), pen presets, OCR cache management UI, and `PluginSettingTab` with Obsidian 1.13+ declarative `getSettingDefinitions()` + pre-1.13 fallback.
- `src/engine/`
  - `geometry.ts` — `perfect-freehand` presets, RDP simplification, ruler-straight highlighter snapping (`straightenHighlighterPoints`), `WeakMap` AABB bounds cache (`getElementBoundsCached`), partial vector stroke splitting, hit-testing, and lasso transforms.
  - `shapeRecognition.ts` — Draw & Hold shape recognition (lines, arrows, ellipses, rectangles) and scribble-to-erase detection (`isScribbleEraseGesture`).
  - `history.ts` — Snapshot undo/redo stack.
  - `renderer.ts` — Canvas2D rendering with `WeakMap` `Path2D` stroke caching and `dot-grid` pattern caching, rotated/flipped base image transforms, rich text & box rendering, blur/pixelate redactions, paper templates, and PNG/OCR export.
- `src/storage/`
  - `clipboardImage.ts` — Pure browser clipboard/DataTransfer image extractor (handles binary `image/*` blobs, HTML `<img src="data:image/...">`, Android IME `content://` `<img>` canvas capture, and optional runtime Capacitor Clipboard).
  - `pngMetadata.ts` — Pure `Uint8Array`/`DataView` PNG `iTXt` chunk codec with IEEE CRC-32 validation.
  - `svgCodec.ts` — Self-contained `.svg` serialization (including rich text styles & box containers) & `<metadata id="cloverink-data">` parser.
  - `vaultStorage.ts` — Vault/Adapter I/O, Annotated Copy / Smart Overwrite / Permanent Bake, backup restore, orphan backup cleanup, and Markdown OCR comment & direct plain-text embed insertion.
- `src/ocr/`
  - `offlineOcr.ts` — Browser-only `tesseract.js` WASM worker runner with one-time cached core/worker/language assets stored in `.obsidian/plugins/cloverink/ocr/` and local Blob URL fetch interception.
  - `ocrComment.ts` — `%% cloverink-ocr-start ... %%` comment and plain-text under-embed insertion utilities.
  - `ocrService.ts` — Multi-provider OCR router (`offline-builtin`, `gemini`, `openai-compatible`, `manual`).
- `src/ui/`
  - `CloverCanvasEditor.ts` — Core Pointer Events canvas editor, editable movable 1-line floating pill toolbar with `"..."` More overflow & Zen collapse, dynamic toolbar icon size CSS vars, custom pointer figure renderer, frame-coalesced vector eraser, inline manual note scrolling (`touch-action: none` for uninterrupted stylus input), rich inline text overlay, auto-expanding image/note margins, popovers, zoom/status HUD, copy-to-clipboard, undoable clear canvas, and shortcuts.
  - `CloverInkView.ts` & `CloverInkModal.ts` — Workspace tab (`ItemView`) and popup (`Modal`) hosts with unsaved-changes confirmation (`UnsavedChangesModal.ts`).
  - `ImageOverlayManager.ts` — Reading View & Live Preview embed enhancer, dark-mode SVG class toggling, and inline canvas mounting.
  - `SaveDialogModal.ts`, `OcrResultModal.ts`, & `ClipboardPasteModal.ts` — Save-mode chooser, OCR transcript review, and mobile/tablet Android IME clipboard paste capture modal.
- `tests/` — Vitest unit test suites (`geometry`, `pngMetadata`, `svgCodec`, `shapeRecognition`, `ocrComment`, `clipboardImage`).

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
