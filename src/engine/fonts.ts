import caveatWoff2 from '@fontsource/caveat/files/caveat-latin-400-normal.woff2';
import dancingScriptWoff2 from '@fontsource/dancing-script/files/dancing-script-latin-400-normal.woff2';
import kalamWoff2 from '@fontsource/kalam/files/kalam-latin-400-normal.woff2';
import patrickHandWoff2 from '@fontsource/patrick-hand/files/patrick-hand-latin-400-normal.woff2';
import { TextFontFamily } from '../types';

export interface FontOption {
  id: TextFontFamily;
  label: string;
  cssFamily: string;
  embeddedName?: string;
  dataUrl?: string;
}

export const TEXT_FONT_OPTIONS: FontOption[] = [
  {
    id: 'sans',
    label: 'Sans',
    cssFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    id: 'serif',
    label: 'Serif',
    cssFamily: 'Georgia, "Times New Roman", serif',
  },
  {
    id: 'mono',
    label: 'Mono',
    cssFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  },
  {
    id: 'handwriting',
    label: 'Hand (Caveat)',
    cssFamily: '"CloverInk Caveat", "Caveat", "Bradley Hand", "Segoe Print", cursive, sans-serif',
    embeddedName: 'CloverInk Caveat',
    dataUrl: caveatWoff2,
  },
  {
    id: 'kalam',
    label: 'Pen Note (Kalam)',
    cssFamily: '"CloverInk Kalam", "Kalam", "Segoe Print", "Bradley Hand", cursive, sans-serif',
    embeddedName: 'CloverInk Kalam',
    dataUrl: kalamWoff2,
  },
  {
    id: 'neat',
    label: 'Neat Print',
    cssFamily: '"CloverInk Patrick", "Patrick Hand", "Segoe Print", cursive, sans-serif',
    embeddedName: 'CloverInk Patrick',
    dataUrl: patrickHandWoff2,
  },
  {
    id: 'script',
    label: 'Script',
    cssFamily: '"CloverInk Script", "Dancing Script", "Brush Script MT", cursive, serif',
    embeddedName: 'CloverInk Script',
    dataUrl: dancingScriptWoff2,
  },
];

const FONT_MAP = new Map<TextFontFamily, FontOption>(
  TEXT_FONT_OPTIONS.map((opt) => [opt.id, opt])
);

export function getTextFontCssFamily(family?: TextFontFamily): string {
  return (family && FONT_MAP.get(family)?.cssFamily) || TEXT_FONT_OPTIONS[0].cssFamily;
}

export function buildSvgEmbeddedFontCss(usedFamilies: Set<TextFontFamily>): string {
  const rules: string[] = [];
  for (const id of usedFamilies) {
    const opt = FONT_MAP.get(id);
    if (opt?.embeddedName && opt.dataUrl) {
      rules.push(
        `@font-face{font-family:'${opt.embeddedName}';src:url('${opt.dataUrl}') format('woff2');font-weight:100 900;font-style:normal;}`
      );
    }
  }
  return rules.join('');
}

let loadedFontsPromise: Promise<void> | null = null;

export function ensureCloverFontsLoaded(onLoaded?: () => void): Promise<void> {
  if (
    typeof window === 'undefined' ||
    typeof FontFace === 'undefined' ||
    typeof document === 'undefined' ||
    !document.fonts
  ) {
    return Promise.resolve();
  }

  if (!loadedFontsPromise) {
    const tasks: Promise<void>[] = [];
    for (const opt of TEXT_FONT_OPTIONS) {
      if (!opt.embeddedName || !opt.dataUrl) continue;
      const src = opt.dataUrl.startsWith('data:')
        ? `url(${opt.dataUrl})`
        : `url("${opt.dataUrl}")`;
      for (const weight of ['400', '700']) {
        const face = new FontFace(opt.embeddedName, src, { weight, style: 'normal' });
        tasks.push(
          face
            .load()
            .then((loaded) => {
              document.fonts.add(loaded);
            })
            .catch(() => {
              // Fallback safely to system fonts if FontFace load fails
            })
        );
      }
    }
    loadedFontsPromise = Promise.all(tasks).then(() => undefined);
  }

  if (onLoaded) {
    void loadedFontsPromise.then(() => onLoaded());
  }
  return loadedFontsPromise;
}
