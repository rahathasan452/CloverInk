# CloverInk for Obsidian

**CloverInk** is a lightweight, stylus-first image annotation and handwritten note plugin for Obsidian across **PC, Tablet, and Mobile** (`isDesktopOnly: false`).

## Key Features

- **Stylus-First Vector Ink Engine:** Smooth 60–120Hz pen input (`perfect-freehand` + Pointer Events coalescing), Fountain Ink, Ballpoint, Pencil, and Multiply Highlighter.
- **Pinned Favorite Pen Slots:** 4 one-tap customizable pen/highlighter presets right on the toolbar.
- **Mobile & Tablet Ergonomics:**
  - **Stylus-Only Palm Rejection toggle:** Pen draws while 1-finger pans (or scrolls the note in inline mode) and 2-finger pinch-zooms.
  - **Touch Gestures:** 2-finger tap = Undo, 3-finger tap = Redo.
  - **Hardware Eraser support:** Tail/barrel eraser button switches to eraser automatically.
- **Draw & Hold Smart Shape Snap:** Pause briefly at the end of a stroke to snap rough lines, arrows, rectangles, or circles into crisp vector shapes.
- **Rename-Safe & Uninstall-Safe Inline Canvas:** Draw directly inside your Markdown note over any embedded `![[...svg]]` or image using the **Draw** button or `"Insert inline handwritten canvas"` command — backed by standard Markdown image embeds so nothing breaks if you rename files or disable the plugin.
- **Paper Templates & Auto-Expanding Pages:** Blank, Dot Grid, Square Grid, Lined, and Cornell Notes templates (optionally included in exported SVGs) with automatic page expansion as you write.
- **Handwriting OCR & Vault-Wide Search:**
  - Transcribe handwritten notes or annotated images on demand (or opt-in on save) using **Google Gemini Vision**, **OpenAI-compatible / OpenRouter / local Ollama**, or **Manual offline transcript** mode.
  - Saves extracted text inside document metadata AND writes a hidden `%% cloverink-ocr-start ... %%` comment beneath your Markdown embed so Obsidian's built-in search indexes every handwritten word while keeping Reading View clean.
- **Erasable & Re-Editable Later:**
  - **Handwritten Notes (`.svg`):** Standard Markdown embeds (`![[...svg]]`) with full vector JSON embedded in `<metadata id="cloverink-data">` and optional **Auto Dark/Light Mode** ink adaptation.
  - **Annotated Images (`.png`):** Non-destructive **Annotated Copy** (keeps original untouched), **Smart Overwrite** (backs up original to `.cloverink/originals/` so strokes stay erasable, with one-click **Restore original image** and orphaned backup cleanup), and **Permanent Bake** (destructive flatten & metadata strip for true redaction).
- **Rich Annotation & Direct Editing Tools:**
  - **Dual Eraser:** Partial/Precision Vector Eraser (splits strokes into editable segments) + Whole-Stroke Eraser.
  - **Direct Editing & Lasso:** Drag objects directly, drag arrow/line endpoints, resize boxes/redactions, double-tap text labels or numbered badges to edit in place, or lasso-select to move, scale, recolor, and duplicate.
  - **Callouts & Transforms:** Arrows, Lines, Rectangles, Ellipses, Step Badges, Text Labels, Blur/Pixelate/Solid Redaction, Non-Destructive Crop, Rotate ±90°, Flip H/V, and **Expandable Canvas Margins**.

## Network Use and Privacy Disclosure

CloverInk works **100% offline by default**. No network requests are ever made unless you explicitly configure an OCR provider and either press the **Recognize handwriting (OCR)** button or enable the opt-in **Automatically run OCR on save** setting:

- **Google Gemini Vision:** Sends the rendered PNG of the active canvas to `https://generativelanguage.googleapis.com` using your own API key.
- **OpenAI-compatible / OpenRouter / Local Ollama:** Sends the rendered PNG to the endpoint URL you specify in settings (use `http://localhost:11434/v1/chat/completions` with a vision model like `llava` or `qwen2.5vl` for fully local offline OCR).
- **Manual mode:** Never makes any network requests; lets you type or paste searchable transcripts stored locally in SVG/PNG metadata and Markdown comments.

## Installation (Manual / Local Development)

1. Run `npm install && npm run build`.
2. Copy `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian and enable **CloverInk** under **Settings → Community plugins**.

## Publishing to the Obsidian Community Store

1. Ensure your GitHub release tag (e.g. `1.0.0`, no `v` prefix) matches `version` in `manifest.json` and contains `main.js`, `manifest.json`, and `styles.css`.
2. Go to [community.obsidian.md](https://community.obsidian.md), sign in with your Obsidian account, link your GitHub account, and submit the repository.

## How to Publish Future Updates

Once CloverInk is listed in the Obsidian Community Store, Obsidian users automatically receive updates whenever you publish a new GitHub Release whose tag matches `manifest.json`:

1. Make your code changes and run tests + build:
   ```bash
   npm run test
   npm run build
   ```
2. Bump the version (`.npmrc` has `tag-version-prefix=""` so tags have **no `v` prefix**, matching Obsidian's requirement, and `version-bump.mjs` syncs `manifest.json` and `versions.json` automatically):
   ```bash
   npm version patch   # or minor / major
   ```
3. Push the commit and tag to GitHub:
   ```bash
   git push CloverInk main --follow-tags
   ```
4. `.github/workflows/release.yml` automatically tests, builds, generates artifact attestations, and publishes the new GitHub Release with `main.js`, `manifest.json`, and `styles.css`. You do **not** need to re-submit to `community.obsidian.md` for updates.

## Keyboard Shortcuts (Inside Editor)

- `Ctrl/Cmd + Z`: Undo
- `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`: Redo
- `Ctrl/Cmd + S`: Save
- `Space + Drag` / Middle-Mouse: Pan canvas
- `Ctrl/Cmd + Wheel`: Zoom to cursor
- `Delete` / `Backspace`: Delete selected elements
- `Escape`: Clear selection / close popover
