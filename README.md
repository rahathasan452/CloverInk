# CloverInk

**CloverInk** is a fast, stylus-first **handwriting and image annotation** plugin for **PC, tablet, and mobile**. Sketch handwritten notes directly inside Markdown notes, annotate screenshots non-destructively (so you can erase or move strokes later), and keep every file standard, rename-safe, and uninstall-safe in your vault.

---

## Why CloverInk?

- **Write right inside your notes:** Draw inline over any embedded note/image or open a full-screen workspace tab or popup modal.
- **Built for Stylus & Tablets (Android, iPad, Windows):** Automatic **Stylus-only palm rejection**, 60–120Hz pen input, pressure/tilt support, and touch gestures.
- **Re-editable & Uninstall-safe:** Handwritten notes save as standard `.svg` images (`![[...svg]]`) and image annotations can keep strokes editable or restore originals later — even if you disable CloverInk, every drawing remains visible.
- **100% Local & Offline Ready:** Includes bundled offline handwritten text fonts and an optional built-in offline OCR engine — zero mandatory cloud accounts.

---

## Installation

### From Community Plugins (Recommended)

1. Open **Settings → Community plugins → Browse**.
2. Search for **CloverInk**, click **Install**, and click **Enable**.

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release.
2. Copy them into `<YourVault>/.obsidian/plugins/cloverink/`.
3. Reload Obsidian and enable **CloverInk** under **Settings → Community plugins**.

---

## Quick Start

| What you want to do                        | How to do it                                                                                                                                                                                                                           |
| :----------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Create a full handwritten note**   | Click the **CloverInk pen icon** in the ribbon, right-click inside a note → **CloverInk: Insert new handwritten note**, or run **New handwritten note** from the Command Palette.                                   |
| **Write inline inside a note**       | Right-click inside a note (or on a `.md` file in File Explorer) → **CloverInk: Insert inline handwritten note**, or tap **Draw** on any existing image/drawing. Click **Done** to save or **×** to cancel. |
| **Annotate any image**               | Tap **Draw** (inline) or **Expand** (full tab/modal) on an embedded image, or right-click an image in File Explorer → **Annotate in CloverInk**.                                                                    |
| **Paste a screenshot on Android/PC** | Press `Ctrl/Cmd+V` or long-press Paste in a note or canvas, or run **CloverInk: Paste image from clipboard** / **Annotate image from clipboard**.                                                                        |
| **Run Handwriting / Image OCR**      | Click **OCR** (`scan-text`) in the toolbar or `...` More menu, or run **Run handwriting OCR on active image or note**.                                                                                                 |

![Inline handwritten dot-grid canvas and note right-click menu](assets/inline-note-and-menu.png)

---

## Features & Usage

### 1. Pen, Graphite Pencil & Smart Ink Gestures

- **4 Ink Styles:**
  - **Fountain ink:** Pressure-sensitive tapered ink.
  - **Ballpoint:** Clean, consistent note-taking pen.
  - **Pencil:** Samsung Notes-style **textured paper-grain graphite** — tilting your stylus naturally widens into soft lead shading.
  - **Highlighter:** Multiply-blend highlighter with **ruler-straight auto-snap** for crisp straight underlines.
- **Quick Size & Favorites:** Tap the live `px` pill on the toolbar to pick **S / M / L / XL**, enter an exact pixel size, or update your **4 pinned favorite pen slots**.
- **Handwriting Preserved Raw (`0` simplification):** Default simplification is `0`, keeping every raw stylus point so letters never shift or snap after lifting your pen.
- **Smart Gestures:**
  - **Draw & Hold:** Pause at the end of a rough line, arrow, rectangle, or ellipse (~0.4s) to snap it into a clean shape.
  - **Scribble-to-Erase:** Quickly scribble back and forth over strokes to erase them without switching tools.
- **Custom Hover Pointer:** Choose **Filled dot** (default), **Circle ring**, **Pen nib**, **Crosshair (+)**, **Target reticle**, **Diamond tip**, or **System default cursor** (`4–32 px`) under **Settings → Stylus and canvas**.

### 2. Movable 1-Line Toolbar & Clean HUD

- **Always 1 Line:** Extra tools live cleanly inside the **`...` More** menu so the toolbar never wraps into clutter.
- **Drag & Zen Collapse:** Drag the grip handle to move the floating toolbar anywhere (double-click the handle to reset), or collapse it to a compact toggle.
- **Customizable Layout & Icon Size:** Reorder or pin/unpin any tool in **Settings → Toolbar layout**, and adjust button sizes (`14–28 px`) in **Settings → Editor**.

![Movable 1-line floating toolbar and More tools menu](assets/toolbar-and-more-menu.png)

### 3. Direct Text, Inserted Images & Object Editing

All tools work across **inline canvases, handwritten notes, and image annotations**:

- **Direct On-Canvas Text:** Tap anywhere in **Text** mode to type straight onto your image or note (no popup box). Use the slim floating pill to adjust size (`A−` / `A+`), **Bold**, *Italic*, **Bullet (`•`)** & **Numbered (`1.`)** lists (auto-continues on `Enter`), box style (**No box / Pill / Sticky / Callout**), color, and font:
  - **Bundled Offline Handwritten Fonts:** **Hand (Caveat)**, **Pen Note (Kalam)**, **Neat Print (Patrick Hand)**, and **Script (Dancing Script)** (plus Sans, Serif, and Mono) — work offline on Android, Windows, macOS, and iOS.
- **Paste or Insert Images Over Any Canvas:** Press `Ctrl/Cmd+V` while editing a handwritten note or image — or open **`...` More → Add / paste image** — to place another image or screenshot right on top, then draw over it.
- **Move, Resize, Rotate & Lasso:**
  - Tap any stroke, shape, text, or inserted image to select it (or circle multiple items with **Lasso**).
  - Drag **corners** to resize, drag the **top circular handle** to rotate smoothly (with magnetic `0° / 45° / 90°` snaps and `0°` reset), drag **line/arrow endpoints**, or **Duplicate / Recolor / Delete**.
- **Dual Eraser:** **Partial (split)** eraser slices cleanly through ink strokes while keeping remaining parts editable; **Whole stroke** removes entire strokes at once.

![Direct on-canvas Text mode with bullet list and Pen Note Kalam handwritten font](assets/direct-text-handwritten-font.png)

### 4. Paper Templates, Margins, Crop & Redact

- **Paper Templates:** Blank, **Dot Grid** (zoom-crisp at every magnification), **Square Grid**, **Lined**, and **Cornell Notes**. Tick **Include template in saved SVG** (in the Template menu or **Settings**) to bake guides into saved SVGs.
- **Auto-Expanding Pages & Margins:** Writing near an edge automatically expands handwritten pages and image margins. You can also adjust exact **Margins**, **Rotate ±90°**, **Flip H/V**, or **Crop** anytime.
- **Redact Tool:** Cover sensitive info with **Pixelate**, **Blur**, or **Solid** boxes.
- **Theme-Adaptive Notes:** Handwritten `.svg` notes automatically adapt dark/light ink polarity when switching Obsidian themes.

### 5. Saving Images Safely (3 Modes)

Click **Save** for your default mode, or open **Save options** (chevron next to Save) anytime:

1. **Annotated Copy (Default, Non-Destructive):** Keeps the original image untouched and creates an editable `-annotated.png` copy.
2. **Smart Overwrite:** Backs up the clean original inside `.cloverink/originals/` and embeds editable CloverInk strokes so you can still erase strokes or **Restore original image** later.
3. **Permanent Bake (Destructive):** Flattens all drawings and redactions directly onto the image with zero metadata or backup — ideal before sharing redacted images.

### 6. Built-In Offline OCR & Search

- **Zero-Setup Offline OCR (Default):** Recognizes both **printed text inside images** and **handwritten notes** locally after a one-time ~8 MB download cached inside `.obsidian/plugins/cloverink/ocr/`. Supports combined language codes like `eng`, `ben`, `deu`, `eng+fra`, or `jpn`.
- **Cloud & Local AI Options:** Also supports **Google Gemini Vision**, **OpenAI-compatible / OpenRouter / Local Ollama**, or zero-download **Manual** transcript mode.
- **Insert or Index Cleanly:** Click **Insert under image in note** to place plain text right below the embed, or save a hidden `%% cloverink-ocr ... %%` comment for global vault search without visual clutter.

### 7. Tablet & Android Clipboard Image Paste

- **Direct Screenshot & Clipboard Pasting:** On Android tablets and phones (including Samsung One UI `clip_capture` screenshots, browser copies, and Samsung Keyboard / Gboard clipboard history), CloverInk intercepts image pastes, saves them to your vault attachments, and inserts the Markdown embed.
- **Quick Paste Modal:** If Android restricts background clipboard reading, run **Paste image from clipboard into note** (or long-press inside a note → **CloverInk: Paste image from clipboard**) to paste from your keyboard clipboard bar or file picker in one tap.

---

## Touch Gestures & Shortcuts

| Action                            | Gesture / Shortcut                                                                                      |
| :-------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **Undo / Redo**             | **2-finger tap** / **3-finger tap** (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y`) |
| **Zoom & Pan (Touch)**      | **2-finger pinch / drag**; **1-finger drag** in Stylus-only mode                            |
| **Pan / Zoom (Desktop)**    | `Space + Drag` or **Middle-mouse**, `Ctrl/Cmd + Scroll`                                       |
| **Tools**                   | `P` Pen · `H` Highlighter · `E` Eraser · `L` Lasso · `T` Text · `C` Crop               |
| **Paste Image onto Canvas** | `Ctrl/Cmd + V` (while canvas is active)                                                               |
| **View & Save**             | `0` Fit to view · `+` / `-` Zoom · `Ctrl/Cmd + S` Save                                        |
| **Selection & Reset**       | `Delete` / `Backspace` Delete · `Escape` Clear selection / close menu                            |

---

## Network Use and Privacy

CloverInk keeps all drawings, images, and notes **100% locally inside your vault**. Nothing leaves your device unless you trigger **OCR** (or enable **Automatically run OCR on save**):

- **Built-in Offline OCR (Default):** Downloads the open-source Tesseract WASM engine (~4 MB from `https://cdn.jsdelivr.net`) and your chosen language data (~4 MB from `https://tessdata.projectnaptha.com`) once into `.obsidian/plugins/cloverink/ocr/`. After caching, recognition runs **100% offline**.
- **Google Gemini Vision:** Sends a rendered PNG of the active canvas to `https://generativelanguage.googleapis.com` using your configured API key.
- **OpenAI-compatible / Ollama / OpenRouter:** Sends a rendered PNG only to the endpoint URL you enter (for local AI, use `http://localhost:11434/v1/chat/completions`).
- **Manual mode:** Makes zero network requests.
