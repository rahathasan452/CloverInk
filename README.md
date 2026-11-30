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
- **Erasable & Re-Editable Later:**
  - **Handwritten Notes (`.svg`):** Standard Markdown embeds (`![[...svg]]`) with full vector JSON embedded in `<metadata id="cloverink-data">` and optional **Auto Dark/Light Mode** ink adaptation.
  - **Annotated Images (`.png`):** Non-destructive **Annotated Copy** (keeps original untouched), **Smart Overwrite** (backs up original to `.cloverink/originals/` so strokes stay erasable, with one-click **Restore original image** and orphaned backup cleanup), and **Permanent Bake** (destructive flatten & metadata strip for true redaction).
- **Rich Annotation & Direct Editing Tools:**
  - **Dual Eraser:** Partial/Precision Vector Eraser (splits strokes into editable segments) + Whole-Stroke Eraser.
  - **Direct Editing & Lasso:** Drag objects directly, drag arrow/line endpoints, resize boxes/redactions, double-tap text labels or numbered badges to edit in place, or lasso-select to move, scale, recolor, and duplicate.
  - **Callouts & Transforms:** Arrows, Lines, Rectangles, Ellipses, Step Badges, Text Labels, Blur/Pixelate/Solid Redaction, Non-Destructive Crop, Rotate ±90°, Flip H/V, and **Expandable Canvas Margins**.

## Installation (Manual / Local Development)

1. Run `npm install && npm run build`.
2. Copy `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian and enable **CloverInk** under **Settings → Community plugins**.

## Publishing to the Obsidian Community Store

1. Push the repository to GitHub (keep `main.js` ignored in git; `.github/workflows/release.yml` builds and attaches `main.js`, `manifest.json`, and `styles.css` automatically when you push a version tag such as `1.0.0`).
2. Ensure `manifest.json` `version` matches the git tag (no `v` prefix) and `versions.json` includes that version.
3. Submit the repository at [community.obsidian.md](https://community.obsidian.md).

## Keyboard Shortcuts (Inside Editor)

- `Ctrl/Cmd + Z`: Undo
- `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`: Redo
- `Ctrl/Cmd + S`: Save
- `Space + Drag` / Middle-Mouse: Pan canvas
- `Ctrl/Cmd + Wheel`: Zoom to cursor
- `Delete` / `Backspace`: Delete selected elements
- `Escape`: Clear selection / close popover
