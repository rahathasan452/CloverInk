import { getStroke } from 'perfect-freehand';
import { buildSvgEmbeddedFontCss, getTextFontCssFamily } from '../engine/fonts';
import {
  getEffectiveStrokeOptions,
  getElementBounds,
  getSvgPathFromStroke,
} from '../engine/geometry';
import {
  BadgeElement,
  CloverElement,
  CloverInkDocument,
  ImageElement,
  PaperTemplate,
  RedactElement,
  ShapeElement,
  StrokeElement,
  TextElement,
  TextFontFamily,
} from '../types';

/**
 * Decodes intrinsic pixel dimensions from base64 image data URLs (PNG, GIF, WebP, JPEG)
 * without requiring DOM Image decoding so SVG export knows how crisp an embedded raster is.
 */
export function getDataUrlImageDimensions(
  dataUrl: string
): { width: number; height: number } | null {
  const m = dataUrl.match(/^data:image\/(png|jpe?g|gif|webp)(?:;[^;,]*)*;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;

  const kind = m[1].toLowerCase();
  const cleanB64 = m[2].replace(/\s+/g, '');
  // Inspect full payload only for JPEG (SOF markers may follow EXIF metadata); others use fixed header bytes
  const prefixChars = kind === 'jpeg' || kind === 'jpg' ? cleanB64.length : Math.min(cleanB64.length, 128);
  const alignedLen = prefixChars - (prefixChars % 4);
  if (alignedLen < 8) return null;

  let bytes: Uint8Array;
  try {
    const bin = atob(cleanB64.slice(0, alignedLen));
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
  } catch {
    return null;
  }

  // PNG: signature(8) + IHDR len(4) + 'IHDR'(4) + width(4 BE) + height(4 BE)
  if (
    kind === 'png' &&
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // GIF: signature(6) + width(2 LE) + height(2 LE)
  if (kind === 'gif' && bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // WebP: RIFF....WEBP + chunk ('VP8X', 'VP8L', or 'VP8 ')
  if (
    kind === 'webp' &&
    bytes.length >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
      const b0 = bytes[21];
      const b1 = bytes[22];
      const b2 = bytes[23];
      const b3 = bytes[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
      const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
  }

  // JPEG: scan segments for SOF0/SOF1/SOF2 (0xC0..0xC2)
  if ((kind === 'jpeg' || kind === 'jpg') && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        continue;
      }
      if (i + 1 >= bytes.length) break;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && i + 7 < bytes.length) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      if (segLen < 2) break;
      i += segLen;
    }
  }

  return null;
}

/**
 * Scales SVG intrinsic width/height (while preserving viewBox) whenever embedded images are present
 * so Chromium/Obsidian caches a high-DPI bitmap when viewing or zooming the saved SVG in <img>.
 */
export function computeSvgImagePixelScale(
  vbWidth: number,
  vbHeight: number,
  elements: CloverElement[],
  maxOutputDim = 6144,
  maxScale = 4
): number {
  let hasImages = false;
  let needed = 1;

  for (const el of elements) {
    if (el.type !== 'image') continue;
    hasImages = true;
    const nat =
      el.naturalWidth && el.naturalHeight && el.naturalWidth > 0 && el.naturalHeight > 0
        ? { width: el.naturalWidth, height: el.naturalHeight }
        : getDataUrlImageDimensions(el.dataUrl);
    if (nat && el.width > 0 && el.height > 0) {
      const ratio = Math.max(nat.width / el.width, nat.height / el.height);
      if (ratio > needed) {
        needed = ratio;
      }
    }
  }

  if (!hasImages) {
    return 1;
  }

  const maxSide = Math.max(1, vbWidth, vbHeight);
  const dimCap = maxSide < maxOutputDim ? maxOutputDim / maxSide : 1;
  const desired = Math.min(maxScale, dimCap, Math.max(2, needed));
  return Math.max(1, Math.round(desired * 100) / 100);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCdata(str: string): string {
  return str.replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function computeSvgViewBox(doc: CloverInkDocument): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  if (doc.crop && doc.crop.width > 4 && doc.crop.height > 4) {
    return {
      minX: Math.round(doc.crop.x),
      minY: Math.round(doc.crop.y),
      width: Math.max(20, Math.round(doc.crop.width)),
      height: Math.max(20, Math.round(doc.crop.height)),
    };
  }

  if (doc.elements.length === 0) {
    return {
      minX: 0,
      minY: 0,
      width: Math.max(200, doc.width),
      height: Math.max(200, doc.height),
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of doc.elements) {
    const b = getElementBounds(el);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  const pad = 24;
  minX = Math.floor(minX - pad);
  minY = Math.floor(minY - pad);
  const width = Math.max(120, Math.ceil(maxX + pad - minX));
  const height = Math.max(120, Math.ceil(maxY + pad - minY));
  return { minX, minY, width, height };
}

function renderStrokeSvg(el: StrokeElement): string {
  const { options } = getEffectiveStrokeOptions(el);
  const outline = getStroke(el.points, { ...options, last: true });
  const d = getSvgPathFromStroke(outline);
  if (!d) return '';
  if (el.penType === 'pencil') {
    return `<path d="${d}" fill="${escapeXml(el.color)}" fill-opacity="${(el.opacity * 0.85).toFixed(2)}" filter="url(#cloverink-pencil-grain)"/>`;
  }
  const styleAttr =
    el.penType === 'highlighter' ? ' style="mix-blend-mode:multiply"' : '';
  return `<path d="${d}" fill="${escapeXml(el.color)}" fill-opacity="${el.opacity}"${styleAttr}/>`;
}

function renderShapeSvg(el: ShapeElement): string {
  const stroke = escapeXml(el.color);
  const fill = el.fillColor ? escapeXml(el.fillColor) : 'none';
  const sw = el.strokeWidth;

  if (el.shape === 'line') {
    return `<line x1="${el.x1}" y1="${el.y1}" x2="${el.x2}" y2="${el.y2}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`;
  }

  if (el.shape === 'arrow') {
    const angle = Math.atan2(el.y2 - el.y1, el.x2 - el.x1);
    const headLen = Math.max(12, sw * 3.5);
    const ax1 = el.x2 - headLen * Math.cos(angle - Math.PI / 6);
    const ay1 = el.y2 - headLen * Math.sin(angle - Math.PI / 6);
    const ax2 = el.x2 - headLen * Math.cos(angle + Math.PI / 6);
    const ay2 = el.y2 - headLen * Math.sin(angle + Math.PI / 6);
    return (
      `<g stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" fill="none">` +
      `<line x1="${el.x1}" y1="${el.y1}" x2="${el.x2}" y2="${el.y2}"/>` +
      `<polyline points="${ax1.toFixed(2)},${ay1.toFixed(2)} ${el.x2},${el.y2} ${ax2.toFixed(2)},${ay2.toFixed(2)}"/>` +
      `</g>`
    );
  }

  const x = Math.min(el.x1, el.x2);
  const y = Math.min(el.y1, el.y2);
  const w = Math.abs(el.x2 - el.x1);
  const h = Math.abs(el.y2 - el.y1);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const deg = el.rotation ? (el.rotation * 180) / Math.PI : 0;
  const rotAttr = deg ? ` transform="rotate(${deg.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';

  if (el.shape === 'rect') {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" stroke="${stroke}" stroke-width="${sw}" fill="${fill}" rx="2"${rotAttr}/>`;
  }

  return `<ellipse cx="${cx}" cy="${cy}" rx="${w / 2}" ry="${h / 2}" stroke="${stroke}" stroke-width="${sw}" fill="${fill}"${rotAttr}/>`;
}

function renderBadgeSvg(el: BadgeElement): string {
  const fontSize = Math.round(el.radius * 1.15);
  return (
    `<g>` +
    `<circle cx="${el.x}" cy="${el.y}" r="${el.radius}" fill="${escapeXml(el.color)}"/>` +
    `<text x="${el.x}" y="${el.y}" fill="${escapeXml(el.textColor)}" font-family="sans-serif" font-size="${fontSize}" font-weight="700" text-anchor="middle" dominant-baseline="central">${el.number}</text>` +
    `</g>`
  );
}

function resolveSvgFontFamily(family?: TextFontFamily): string {
  return getTextFontCssFamily(family);
}

function renderTextSvg(el: TextElement): string {
  const lines = el.text.split('\n');
  const lineHeight = el.fontSize * 1.3;
  const maxChars = Math.max(1, ...lines.map((l) => l.length));
  const boldMult = el.fontWeight === 'bold' ? 1.07 : 1;
  const boxStyle = el.boxStyle || (el.bgColor ? 'pill' : 'none');
  const padX = boxStyle === 'sticky' || boxStyle === 'callout' ? 12 : boxStyle === 'pill' ? 8 : 4;
  const padY = boxStyle === 'sticky' || boxStyle === 'callout' ? 10 : boxStyle === 'pill' ? 5 : 2;
  const maxWidth = Math.max(16, maxChars * el.fontSize * 0.62 * boldMult);
  const boxW = maxWidth + padX * 2;
  const boxH = lines.length * lineHeight + padY * 2;
  const cx = el.x - padX + boxW / 2;
  const cy = el.y - padY + boxH / 2;
  const deg = el.rotation ? (el.rotation * 180) / Math.PI : 0;
  const groupOpen = deg
    ? `<g transform="rotate(${deg.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})">`
    : '<g>';

  const parts: string[] = [groupOpen];
  if (boxStyle !== 'none') {
    const fill =
      boxStyle === 'sticky' ? '#fef08a' : el.bgColor || 'rgba(255, 255, 255, 0.92)';
    const strokeAttr =
      boxStyle === 'sticky'
        ? ' stroke="#eab308" stroke-width="1.5"'
        : boxStyle === 'callout'
          ? ` stroke="${escapeXml(el.color)}" stroke-width="2"`
          : '';
    const rx = boxStyle === 'sticky' ? 4 : boxStyle === 'callout' ? 8 : 6;
    parts.push(
      `<rect x="${el.x - padX}" y="${el.y - padY}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" rx="${rx}" fill="${escapeXml(fill)}"${strokeAttr}/>`
    );
  }

  const align = el.align || 'left';
  const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
  const textX =
    align === 'center' ? el.x + maxWidth / 2 : align === 'right' ? el.x + maxWidth : el.x;
  const textColor = boxStyle === 'sticky' ? '#111827' : el.color;
  const weightAttr = el.fontWeight === 'bold' ? ' font-weight="700"' : '';
  const styleAttr = el.fontStyle === 'italic' ? ' font-style="italic"' : '';

  parts.push(
    `<text x="${textX.toFixed(1)}" y="${el.y + el.fontSize}" fill="${escapeXml(textColor)}" font-family="${escapeXml(resolveSvgFontFamily(el.fontFamily))}" font-size="${el.fontSize}" text-anchor="${anchor}"${weightAttr}${styleAttr}>`
  );
  lines.forEach((line, i) => {
    const dy = i === 0 ? 0 : lineHeight;
    parts.push(`<tspan x="${textX.toFixed(1)}" dy="${dy}">${escapeXml(line || ' ')}</tspan>`);
  });
  parts.push('</text></g>');
  return parts.join('');
}

function renderRedactSvg(el: RedactElement): string {
  const fill = el.mode === 'solid' ? el.color || '#111827' : 'rgba(100,116,139,0.5)';
  return `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" fill="${escapeXml(fill)}" rx="2"/>`;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function renderImageSvg(el: ImageElement): string {
  const x = Math.round(el.x);
  const y = Math.round(el.y);
  const w = Math.max(1, Math.round(el.width));
  const h = Math.max(1, Math.round(el.height));
  const cx = x + w / 2;
  const cy = y + h / 2;
  const deg = el.rotation ? (el.rotation * 180) / Math.PI : 0;
  const rotAttr = deg ? ` transform="rotate(${deg.toFixed(2)} ${cx.toFixed(1)} ${cy.toFixed(1)})"` : '';
  return `<image data-clover-img-id="${escapeXml(el.id)}" x="${x}" y="${y}" width="${w}" height="${h}" href="${escapeXml(el.dataUrl)}" preserveAspectRatio="none"${rotAttr}/>`;
}

function renderPaperTemplateSvg(
  vb: { minX: number; minY: number; width: number; height: number },
  template: PaperTemplate
): string {
  if (template === 'blank') return '';
  const maxX = vb.minX + vb.width;
  const maxY = vb.minY + vb.height;
  const parts: string[] = ['<g class="cloverink-template" pointer-events="none">'];
  // Mid-tone slate remains clearly legible on both Light and Dark note backgrounds
  const dotColor = 'rgba(100,116,139,0.34)';
  const lineColor = 'rgba(100,116,139,0.22)';

  if (template === 'dot-grid') {
    const step = 32;
    const startX = Math.ceil(vb.minX / step) * step;
    const startY = Math.ceil(vb.minY / step) * step;
    for (let x = startX; x < maxX; x += step) {
      for (let y = startY; y < maxY; y += step) {
        parts.push(`<circle cx="${x}" cy="${y}" r="1.5" fill="${dotColor}"/>`);
      }
    }
  } else if (template === 'grid') {
    const step = 32;
    const startX = Math.ceil(vb.minX / step) * step;
    const startY = Math.ceil(vb.minY / step) * step;
    for (let x = startX; x < maxX; x += step) {
      parts.push(`<line x1="${x}" y1="${vb.minY}" x2="${x}" y2="${maxY}" stroke="${lineColor}" stroke-width="1.15"/>`);
    }
    for (let y = startY; y < maxY; y += step) {
      parts.push(`<line x1="${vb.minX}" y1="${y}" x2="${maxX}" y2="${y}" stroke="${lineColor}" stroke-width="1.15"/>`);
    }
  } else if (template === 'lined') {
    const step = 36;
    const startY = Math.ceil(vb.minY / step) * step;
    for (let y = startY; y < maxY; y += step) {
      parts.push(`<line x1="${vb.minX}" y1="${y}" x2="${maxX}" y2="${y}" stroke="${lineColor}" stroke-width="1.15"/>`);
    }
  } else if (template === 'cornell') {
    const step = 36;
    const cueX = vb.minX + Math.min(240, Math.round(vb.width * 0.25));
    const summaryY = vb.minY + Math.max(vb.height - 140, Math.round(vb.height * 0.8));
    const startY = Math.ceil((vb.minY + 48) / step) * step;
    for (let y = startY; y < summaryY; y += step) {
      parts.push(`<line x1="${vb.minX}" y1="${y}" x2="${maxX}" y2="${y}" stroke="${lineColor}" stroke-width="1.15"/>`);
    }
    parts.push(`<line x1="${cueX}" y1="${vb.minY}" x2="${cueX}" y2="${summaryY}" stroke="rgba(239,68,68,0.34)" stroke-width="1.5"/>`);
    parts.push(`<line x1="${vb.minX}" y1="${summaryY}" x2="${maxX}" y2="${summaryY}" stroke="rgba(239,68,68,0.34)" stroke-width="1.5"/>`);
  }

  parts.push('</g>');
  return parts.join('');
}

export function serializeDocumentToSvg(doc: CloverInkDocument): string {
  const vb = computeSvgViewBox(doc);
  const bg =
    doc.backgroundColor && doc.backgroundColor !== 'transparent'
      ? `<rect x="${vb.minX}" y="${vb.minY}" width="${vb.width}" height="${vb.height}" fill="${escapeXml(doc.backgroundColor)}"/>`
      : '';
  const activeTemplate = doc.paperTemplate || 'dot-grid';
  const templateSvg =
    doc.exportTemplate && activeTemplate !== 'blank'
      ? renderPaperTemplateSvg(vb, activeTemplate)
      : '';

  const bodyParts: string[] = [];
  for (const el of doc.elements) {
    switch (el.type) {
      case 'stroke': {
        const s = renderStrokeSvg(el);
        if (s) bodyParts.push(s);
        break;
      }
      case 'shape':
        bodyParts.push(renderShapeSvg(el));
        break;
      case 'badge':
        bodyParts.push(renderBadgeSvg(el));
        break;
      case 'text':
        bodyParts.push(renderTextSvg(el));
        break;
      case 'redact':
        bodyParts.push(renderRedactSvg(el));
        break;
      case 'image':
        bodyParts.push(renderImageSvg(el));
        break;
    }
  }

  const hasPencil = doc.elements.some((el) => el.type === 'stroke' && el.penType === 'pencil');
  const usedTextFonts = new Set<TextFontFamily>();
  for (const el of doc.elements) {
    if (el.type === 'text' && el.fontFamily) {
      usedTextFonts.add(el.fontFamily);
    }
  }
  const fontCss = buildSvgEmbeddedFontCss(usedTextFonts);
  const defsParts: string[] = [];
  if (fontCss) {
    defsParts.push(`<style>${fontCss}</style>`);
  }
  if (hasPencil) {
    defsParts.push(
      '<filter id="cloverink-pencil-grain" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" result="noise"/><feColorMatrix type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -0.32" in="noise" result="mask"/><feComposite in="SourceGraphic" in2="mask" operator="in"/></filter>'
    );
  }
  const defsSvg = defsParts.length > 0 ? `<defs>${defsParts.join('')}</defs>` : '';

  const hasEmbeddedImages = doc.elements.some((el) => el.type === 'image');
  const adaptiveAttr = doc.adaptToTheme && !hasEmbeddedImages ? '1' : '0';

  // Deduplicate base64 image payloads: store once on <image href="..."> and rehydrate on parse
  const compactDoc: CloverInkDocument = hasEmbeddedImages
    ? {
        ...doc,
        elements: doc.elements.map((el) =>
          el.type === 'image' ? { ...el, dataUrl: '' } : el
        ),
      }
    : doc;
  const metadataJson = escapeCdata(JSON.stringify(compactDoc));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.minX} ${vb.minY} ${vb.width} ${vb.height}" width="${vb.width}" height="${vb.height}" data-cloverink="1" data-adaptive-theme="${adaptiveAttr}">`,
    `<metadata id="cloverink-data"><![CDATA[${metadataJson}]]></metadata>`,
    defsSvg,
    bg,
    templateSvg,
    ...bodyParts,
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n');
}

function extractSvgImageHrefMap(svgText: string): Map<string, string> {
  const map = new Map<string, string>();
  const tagRe = /<image\b[^>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(svgText)) !== null) {
    const tag = tagMatch[0];
    const idMatch = tag.match(/\bdata-clover-img-id=["']([^"']+)["']/i);
    const hrefMatch = tag.match(/\b(?:xlink:)?href=["']([^"']+)["']/i);
    if (idMatch && hrefMatch) {
      map.set(unescapeXml(idMatch[1]), unescapeXml(hrefMatch[1]));
    }
  }
  return map;
}

export function parseCloverDataFromSvg(svgText: string): CloverInkDocument | null {
  const match = svgText.match(/<metadata[^>]*id=["']cloverink-data["'][^>]*>([\s\S]*?)<\/metadata>/i);
  if (!match) return null;

  let raw = match[1].trim();
  if (raw.startsWith('<![CDATA[')) {
    raw = raw.slice(9);
    if (raw.endsWith(']]>')) {
      raw = raw.slice(0, -3);
    }
    raw = raw.replace(/\]\]><!\[CDATA\[/g, '');
  }

  try {
    const parsed = JSON.parse(raw) as CloverInkDocument;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.elements)) {
      const needsRehydrate = parsed.elements.some((el) => el.type === 'image' && !el.dataUrl);
      if (needsRehydrate) {
        const hrefMap = extractSvgImageHrefMap(svgText);
        parsed.elements = parsed.elements.map((el) => {
          if (el.type === 'image' && !el.dataUrl) {
            const href = hrefMap.get(el.id);
            if (href) {
              return { ...el, dataUrl: href };
            }
          }
          return el;
        });
      }
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export function isAdaptiveCloverSvg(svgText: string): boolean {
  return /data-cloverink=["']1["']/.test(svgText) && /data-adaptive-theme=["']1["']/.test(svgText);
}
