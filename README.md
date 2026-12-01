# CloverInk

**CloverInk** is a lightweight, stylus-first image annotation and handwritten note editor for **PC, tablet, and mobile**. Annotate screenshots or photos non-destructively (with editable strokes you can erase or adjust later), or write handwritten notes that embed cleanly as standard Markdown images.

---

## Features

### Stylus-First Ink & Paper
- **Movable 1-Line Floating Toolbar & Editable Layout:** Stays on a single clean row (never wraps to 2 lines), drags anywhere on the canvas via its grip handle (double-click the handle to reset), collapses to a compact Zen toggle, lets you adjust **Toolbar icon size (`14–28 px`)** in **Settings → Editor**, and lets you reorder or choose which tools live on the 1-line bar vs. the **`...` More** menu in **Settings → Toolbar layout**.
- **Smooth Vector Ink & Samsung Notes-Style Graphite Pencil:** Fountain ink, ballpoint, textured tilt-shading graphite **Pencil** (with realistic paper-grain texture that widens naturally when tilting your stylus), and multiply highlighter with 60–120Hz pen input, optional pressure/tilt sensitivity, and a live `px` pill on the toolbar (`S/M/L/XL` quick chips, exact `px` input, or slider).
- **Customizable Canvas Pointer:** Choose your preferred hover/drawing pointer figure (**Circle ring**, **Filled dot**, **Pen nib**, **Crosshair (+)**, **Target reticle**, **Diamond tip**, or **System default cursor**) and adjust its size (`4–32 px`) under **Settings → Stylus and canvas**.
- **4 Pinned Favorite Pen Slots:** Keep your go-to colors and nibs one tap away on the toolbar, and customize them anytime via **Update pinned preset slot**.
- **Smart Auto-Stylus Palm Rejection:** Touch drawing works out of the box on phones and tablets. As soon as a stylus touches the canvas, CloverInk automatically enables **Stylus-only mode** in both inline notes and workspace tabs (fingers pan/scroll/zoom without leaving stray marks) — or toggle it anytime from the HUD or toolbar.
- **Famous-App Ease-of-Use Tools:** **Draw & Hold** smart shape snap (lines, arrows, rectangles, ellipses), **ruler-straight highlighter auto-snap**, **Scribble-to-Erase** gesture over mistakes, **1-tap Copy Image to Clipboard**, and undoable **Clear canvas**.
- **Paper Templates & Auto-Expanding Margins:** Choose Blank, Dot Grid, Square Grid, Lined, or Cornell Notes templates (optionally embedded in saved SVGs). Both handwritten pages and annotated images automatically expand when you write near or past any edge.
- **Auto Dark & Light Mode Adaptation:** Handwritten SVG notes automatically stay readable when switching between Light and Dark themes.

### Re-Editable Image Annotations
- **Three Save Modes:**
  - **Annotated Copy (Non-Destructive Default):** Keeps your original image untouched and creates an annotated `.png` copy with embedded editable strokes.
  - **Smart Overwrite:** Backs up the clean original inside `.cloverink/originals/` and embeds editable strokes into the image so you can still erase, move, or **Restore original image** later.
  - **Permanent Bake (Destructive):** Flattens all edits and redactions directly onto the image with zero metadata or backup — ideal for permanent redaction.
- **Direct On-Canvas Text & Pasted Image Objects (Resize & Rotate):** Tap anywhere directly on an image or note in Text Mode to type right in place (no popup dialog box), style inline with a slim floating bar (`A−/A+`, **Bold**, *Italic*, **Sans / Serif / Mono / Hand (Caveat) / Pen Note (Kalam) / Neat Print / Script** bundled offline handwritten fonts, **No box / Pill / Sticky / Callout**, color), or **paste (`Ctrl+V`) / insert images right over your handwritten note or annotated image** via **Add / paste image**, then drag corners to **resize** or drag the top knob to **rotate** smoothly to any angle. Plus arrows, lines, rectangles, ellipses, blur / pixelate / solid redaction boxes, non-destructive crop, rotate ±90°, flip H/V, and expandable canvas margins.

### Erasable & Direct Object Editing
- **Dual Eraser & Scribble-to-Erase:** **Partial (split)** vector eraser cuts through strokes while leaving remaining segments editable, plus a **Whole stroke** eraser, smooth live eraser radius preview ring, and quick back-and-forth scribble erasing.
- **Direct Editing & Lasso:** Tap any object to select and move it, drag line/arrow endpoints directly, resize or **rotate** any selected drawing, stroke, shape, or text from its selection box handles (corners to resize, top handle to rotate), double-tap text labels to edit them in place, or circle multiple strokes with the Lasso tool to move, resize, rotate, recolor, or duplicate.

### Rename-Safe & Uninstall-Safe Inline Drawing
- Draw directly inside your Markdown note over any embedded `![[...svg]]` or image using the **Draw** button or **Insert inline handwritten canvas** command. Click **Done** to save changes or **×** (Cancel) to close without saving.
- Every inline canvas is backed by a standard Markdown image embed (`![[...svg]]`), so renaming files updates links automatically and disabling CloverInk still leaves every drawing visible as a normal image.

### Built-In Offline OCR (Image & Handwriting) & Vault Search
- **Built-in Offline OCR (Default, Zero API Setup):** Extracts both **printed text inside images** and **handwritten notes/annotations** locally on PC, tablet, and mobile after a one-time ~8 MB model download cached inside `.obsidian/plugins/cloverink/ocr/`. Supports single or combined languages (such as `eng`, `ben`, `deu`, `eng+fra`, `jpn`).
- **Additional OCR Providers:** Also supports **Google Gemini Vision**, **OpenAI-compatible / OpenRouter / Local Ollama**, and zero-download **Manual** transcript mode.
- **Direct Note Insertion or Hidden Index:** Click **Insert under image in note** to place recognized text directly beneath the image embed in your Markdown note with zero extra files, or save it inside a hidden `%% cloverink-ocr ... %%` comment for global search.

### Tablet & Android Clipboard Image Paste
- **Paste Clipboard Images & Screenshots Directly into Notes:** On Android tablets and phones (where standard clipboard pasting often fails or pastes text labels like `clip_capture...` when copying screenshots), CloverInk automatically detects raw image bytes, local clipboard URIs, and keyboard clipboard pastes from **Ctrl+V / Long-press Paste** or **Samsung Keyboard / Gboard clipboard history**, saves them cleanly to your vault attachments, and inserts the Markdown image embed.
- **Quick Paste & Annotate Commands:** Run **Paste image from clipboard into note** (or long-press inside a note and choose **CloverInk: Paste image from clipboard**) or **Annotate image from clipboard**. When Android restricts silent clipboard access or sends a Samsung `clip_capture` stub, CloverInk opens a quick paste box ready for your keyboard clipboard bar or file picker.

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
2. **Annotate or Paste an Image:** Hover or tap any image in a note and click **Draw** (inline) or the **Expand** icon (workspace tab or modal), right-click an image in the File Explorer, or run **Paste image from clipboard into note** / **Annotate image from clipboard** on PC or Android tablet.
3. **Choose How to Save an Annotated Image:** Click **Save** to use your default save mode, or click the arrow next to **Save** for **Annotated copy**, **Smart overwrite**, **Permanent bake**, or **Restore original image**.
4. **Search Handwritten Notes (OCR):** Open **CloverInk** settings under **Handwriting OCR** to choose a provider (or stay in **Manual** offline mode), then click the **Recognize handwriting (OCR)** icon on the toolbar or run **Run handwriting OCR on active image or note**.

---

## Touch Gestures & Shortcuts

- **Touch / S-Pen & Stylus gestures:**
  - **2-finger tap:** Undo
  - **3-finger tap:** Redo
  - **2-finger pinch / drag:** Zoom and pan
  - **1-finger drag (in Stylus-only mode):** Pan full canvas (or scroll Markdown note in inline mode)
  - **Double-click toolbar grip handle:** Reset floating toolbar position

### Keyboard Shortcuts
- `Ctrl/Cmd + Z`: Undo
- `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y`: Redo
- `Ctrl/Cmd + S`: Save
- `P` / `H` / `E` / `L`: Pen / Highlighter / Eraser / Select & Lasso
- `T` / `C`: Text / Crop (images)
- `0` / `+` / `-`: Fit to view / Zoom in / Zoom out
- `Space + Drag` or Middle-Mouse: Pan canvas
- `Ctrl/Cmd + Scroll Wheel`: Zoom to cursor
- `Delete` / `Backspace`: Delete selected items
- `Escape`: Clear selection or close popover

---

## Network Use and Privacy Disclosure

CloverInk stores all drawings and notes **100% locally inside your vault**. No drawing or image leaves your device unless you explicitly run **Handwriting OCR** with a cloud provider (or opt in to **Automatically run OCR on save**):

- **Built-in Offline OCR (Default):** On your first offline OCR run (or when clicking **Download model** in settings), CloverInk downloads the open-source Tesseract WASM engine and worker (~4 MB from `https://cdn.jsdelivr.net`) plus your selected language model (~4 MB per language from `https://tessdata.projectnaptha.com`) and caches them inside Obsidian's plugin folder (`.obsidian/plugins/cloverink/ocr/`). All image recognition then runs **100% offline on your device** — your notes and images are never uploaded to any server.
- **Google Gemini Vision:** Sends a rendered PNG of the active canvas to `https://generativelanguage.googleapis.com` using the API key you enter in settings.
- **OpenAI-compatible / OpenRouter / Local Ollama:** Sends a rendered PNG to the endpoint URL you configure (point to `http://localhost:11434/v1/chat/completions` with a local vision model for local OCR).
- **Manual mode:** Makes zero network requests; transcripts are typed or pasted locally and stored only in your vault files.
