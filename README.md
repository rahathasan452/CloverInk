# CloverInk

**CloverInk** is a lightweight, stylus-first image annotation and handwritten note editor for **PC, tablet, and mobile**. Annotate screenshots or photos non-destructively (with editable strokes you can erase or adjust later), or write handwritten notes that embed cleanly as standard Markdown images.

---

## Features

### Stylus-First Ink & Paper
- **Smooth Vector Ink:** Fountain ink, ballpoint, pencil, and multiply highlighter with 60–120Hz pen input and optional pressure/tilt sensitivity.
- **4 Pinned Favorite Pen Slots:** Keep your go-to colors and nibs one tap away on the toolbar, and customize them anytime via **Update pinned preset slot**.
- **Smart Auto-Stylus Palm Rejection:** Touch drawing works out of the box on phones and tablets. As soon as a stylus touches the canvas, CloverInk automatically enables **Stylus-only mode** (fingers pan/scroll/zoom without leaving stray marks) — or toggle it manually anytime.
- **Draw & Hold Smart Shape Snap:** Pause briefly at the end of a pen stroke to snap rough lines, arrows, rectangles, or circles into clean vector shapes.
- **Paper Templates & Auto-Expanding Pages:** Choose Blank, Dot Grid, Square Grid, Lined, or Cornell Notes templates (optionally embedded in saved SVGs), with pages that automatically grow as you write near the edges.
- **Auto Dark & Light Mode Adaptation:** Handwritten SVG notes automatically stay readable when switching between Light and Dark themes.

### Re-Editable Image Annotations
- **Three Save Modes:**
  - **Annotated Copy (Non-Destructive Default):** Keeps your original image untouched and creates an annotated `.png` copy with embedded editable strokes.
  - **Smart Overwrite:** Backs up the clean original inside `.cloverink/originals/` and embeds editable strokes into the image so you can still erase, move, or **Restore original image** later.
  - **Permanent Bake (Destructive):** Flattens all edits and redactions directly onto the image with zero metadata or backup — ideal for permanent redaction.
- **Annotation Callouts:** Arrows, lines, rectangles, ellipses, auto-incrementing numbered step badges (`1, 2, 3`), text labels (with optional pill background), blur / pixelate / solid redaction boxes, non-destructive crop, rotate ±90°, flip H/V, and **expandable canvas margins** to write notes beside or below any image.

### Erasable & Direct Object Editing
- **Dual Eraser:** **Partial (split)** vector eraser cuts through strokes while leaving remaining segments editable, plus a **Whole stroke** eraser and live eraser radius preview ring.
- **Direct Editing & Lasso:** Tap any object to select and move it, drag line/arrow endpoints directly, resize boxes/redactions from any corner, double-tap text labels or numbered badges to edit them in place, or circle multiple strokes with the Lasso tool to move, scale, recolor, or duplicate.

### Rename-Safe & Uninstall-Safe Inline Drawing
- Draw directly inside your Markdown note over any embedded `![[...svg]]` or image using the **Draw** button or **Insert inline handwritten canvas** command.
- Every inline canvas is backed by a standard Markdown image embed (`![[...svg]]`), so renaming files updates links automatically and disabling CloverInk still leaves every drawing visible as a normal image.

### Handwriting OCR & Vault Search
- Transcribe handwritten notes or annotated images on demand (or opt-in on save) using **Google Gemini Vision**, **OpenAI-compatible / OpenRouter / Local Ollama**, or **Manual offline transcript** mode.
- Recognized text is saved inside the file metadata and optionally written into a hidden `%% cloverink-ocr ... %%` comment beneath the embed so Obsidian's global search finds handwritten words while Reading View stays clean.

---

## Installation

### From Community Plugins (Recommended)
1. Open **Settings → Community plugins → Browse**.
2. Search for **CloverInk**, click **Install**, and then **Enable**.

### Manual Installation from Release Assets
1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release.
2. Place them inside `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian and enable **CloverInk** under **Settings → Community plugins**.

---

## Quick Start Guide

1. **Create a Handwritten Note:** Click the **CloverInk** pen icon in the left ribbon, or run **CloverInk: New handwritten note** / **CloverInk: Insert inline handwritten canvas** from the Command Palette.
2. **Annotate an Image:** Hover or tap any image in a note and click **Draw** (inline) or the **Expand** icon (workspace tab or modal), or right-click an image in the File Explorer and select **Annotate in CloverInk**.
3. **Choose How to Save an Annotated Image:** Click **Save** to use your default save mode, or click the arrow next to **Save** for **Annotated copy**, **Smart overwrite**, **Permanent bake**, or **Restore original image**.
4. **Search Handwritten Notes (OCR):** Open **CloverInk** settings under **Handwriting OCR** to choose a provider (or stay in **Manual** offline mode), then click the **Recognize handwriting (OCR)** icon on the toolbar or run **Run handwriting OCR on active image or note**.

---

## Touch Gestures & Shortcuts

### Touch & Stylus Gestures
- **2-finger tap:** Undo
- **3-finger tap:** Redo
- **2-finger pinch / drag:** Zoom and pan
- **1-finger drag (in Stylus-only mode):** Pan full canvas (or scroll Markdown note in inline mode)
- **Stylus eraser tail / button:** Automatically erases while held

### Keyboard Shortcuts
- `Ctrl/Cmd + Z`: Undo
- `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`: Redo
- `Ctrl/Cmd + S`: Save
- `P` / `H` / `E` / `L`: Pen / Highlighter / Eraser / Select & Lasso
- `T` / `B` / `C`: Text / Step Badge / Crop (images)
- `0` / `+` / `-`: Fit to view / Zoom in / Zoom out
- `Space + Drag` or Middle-Mouse: Pan canvas
- `Ctrl/Cmd + Scroll Wheel`: Zoom to cursor
- `Delete` / `Backspace`: Delete selected items
- `Escape`: Clear selection or close popover

---

## Network Use and Privacy Disclosure

CloverInk works **100% offline by default**. No data leaves your device unless you explicitly run **Handwriting OCR** with a remote provider (or opt in to **Automatically run OCR on save**):

- **Google Gemini Vision:** Sends a rendered PNG of the active canvas to `https://generativelanguage.googleapis.com` using the API key you enter in settings.
- **OpenAI-compatible / OpenRouter / Local Ollama:** Sends a rendered PNG to the endpoint URL you configure (point to `http://localhost:11434/v1/chat/completions` with a local vision model for fully offline OCR).
- **Manual mode:** Makes zero network requests; transcripts are typed or pasted locally and stored only in your vault files.
