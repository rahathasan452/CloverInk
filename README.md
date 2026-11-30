# CloverInk for Obsidian

**CloverInk** is a lightweight, stylus-first image annotation and handwritten note plugin for Obsidian across **PC, Tablet, and Mobile** (`isDesktopOnly: false`).

## Key Features

- **Stylus-First Vector Ink Engine:** Smooth 60–120Hz pen input (`perfect-freehand` + Pointer Events coalescing), Fountain Ink, Ballpoint, Pencil, and Multiply Highlighter.
- **Mobile & Tablet Ergonomics:**
  - **Stylus-Only Palm Rejection toggle:** Pen draws while 1-finger pans and 2-finger pinch-zooms.
  - **Touch Gestures:** 2-finger tap = Undo, 3-finger tap = Redo.
  - **Hardware Eraser support:** Tail/barrel eraser button switches to eraser automatically.
- **Erasable & Re-Editable Later:**
  - **Handwritten Notes (`.svg`):** Standard Markdown embeds (`![[...svg]]`) with full vector JSON embedded in `<metadata id="cloverink-data">` and optional **Auto Dark/Light Mode** ink adaptation.
  - **Annotated Images (`.png`):** Non-destructive **Annotated Copy** (keeps original untouched) plus **Smart Overwrite** (backs up original to `.cloverink/originals/` so strokes stay erasable) and **Permanent Bake** (destructive flatten & metadata strip for true redaction).
- **Rich Annotation Tools:**
  - **Dual Eraser:** Partial/Precision Vector Eraser (splits strokes into editable segments) + Whole-Stroke Eraser.
  - **Lasso Select:** Select handwriting/callouts to move, scale, recolor, duplicate, or delete.
  - **Callouts:** Arrows, Lines, Rectangles, Ellipses, Auto-incrementing Step Badges (`1, 2, 3`), Text Labels (with optional pill background), Blur / Pixelate / Solid Redaction, Non-Destructive Crop, and **Expandable Canvas Margins**.
- **Flexible Editor Modes:** Open in a Workspace Tab or an Overlay Modal Popup (configurable default in Settings).

## Installation (Manual / Local Development)

1. Run `npm install && npm run build`.
2. Copy `main.js`, `manifest.json`, and `styles.css` into `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian and enable **CloverInk** under **Settings → Community plugins**.

## Keyboard Shortcuts (Inside Editor)

- `Ctrl/Cmd + Z`: Undo
- `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`: Redo
- `Ctrl/Cmd + S`: Save
- `Space + Drag` / Middle-Mouse: Pan canvas
- `Ctrl/Cmd + Wheel`: Zoom to cursor
- `Delete` / `Backspace`: Delete selected elements
- `Escape`: Clear selection / close popover
