export function sanitizeOcrText(text: string): string {
  return text.replace(/%%/g, '% %').trim();
}

export function extractOpenAiMessageText(content: unknown): string {
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (typeof item === 'string') {
        if (item.trim()) parts.push(item.trim());
      } else if (item && typeof item === 'object') {
        const rec = item as { text?: unknown; content?: unknown };
        if (typeof rec.text === 'string' && rec.text.trim()) {
          parts.push(rec.text.trim());
        } else if (typeof rec.content === 'string' && rec.content.trim()) {
          parts.push(rec.content.trim());
        }
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildOcrCommentBlock(fileName: string, ocrText: string): string {
  const clean = sanitizeOcrText(ocrText);
  return `%% cloverink-ocr-start:${fileName}\n${clean}\ncloverink-ocr-end %%`;
}

/**
 * Inserts, updates, or removes a hidden Obsidian comment (`%% ... %%`) directly
 * beneath the matching image embed so Obsidian's vault-wide search indexes handwritten notes.
 */
export function upsertOcrMarkdownComment(
  markdown: string,
  fileName: string,
  filePath: string,
  ocrText: string
): string {
  const clean = sanitizeOcrText(ocrText);
  const escapedName = escapeRegExp(fileName);
  const blockRegex = new RegExp(
    `\\n?%%\\s*cloverink-ocr-start:${escapedName}\\r?\\n[\\s\\S]*?\\r?\\ncloverink-ocr-end\\s*%%\\n?`,
    'g'
  );

  // Remove if empty
  if (!clean) {
    return markdown.replace(blockRegex, '\n').replace(/\n{3,}/g, '\n\n');
  }

  const newBlock = buildOcrCommentBlock(fileName, clean);

  if (blockRegex.test(markdown)) {
    blockRegex.lastIndex = 0;
    return markdown.replace(blockRegex, `\n${newBlock}\n`).replace(/\n{3,}/g, '\n\n');
  }

  // Locate matching embed line (`![[fileName]]`, `![[fileName|...]]`, `![[filePath]]`, or `![alt](...fileName...)`)
  const lines = markdown.split(/\r?\n/);
  const escapedPath = escapeRegExp(filePath);
  const namePattern = Array.from(
    new Set([
      escapedName,
      escapeRegExp(encodeURI(fileName)),
      escapeRegExp(fileName.replace(/ /g, '%20')),
    ])
  ).join('|');
  const wikiRe = new RegExp(`!\\[\\[(?:${escapedPath}|(?:[^\\]|#]*\\/)?(?:${namePattern}))(?:[|#][^\\]]*)?\\]\\]`);
  const mdRe = new RegExp(`!\\[[^\\]]*\\]\\([^)]*(?:${namePattern})(?:[)#?][^)]*)?\\)`);

  for (let i = 0; i < lines.length; i++) {
    if (wikiRe.test(lines[i]) || mdRe.test(lines[i])) {
      lines.splice(i + 1, 0, newBlock);
      return lines.join('\n');
    }
  }

  // Fallback: append at the end of the note if no embed line was matched
  const trimmed = markdown.replace(/\s+$/, '');
  return trimmed ? `${trimmed}\n\n${newBlock}\n` : `${newBlock}\n`;
}

/**
 * Inserts recognized plain OCR text directly beneath the matching image/note embed
 * inside a Markdown note, skipping past any hidden %% cloverink-ocr %% block if present.
 */
export function insertPlainTextUnderEmbed(
  markdown: string,
  fileName: string,
  filePath: string,
  text: string
): string {
  const cleanText = text.trim();
  if (!cleanText) return markdown;

  const lines = markdown.split(/\r?\n/);
  const escapedName = escapeRegExp(fileName);
  const escapedPath = escapeRegExp(filePath);
  const namePattern = Array.from(
    new Set([
      escapedName,
      escapeRegExp(encodeURI(fileName)),
      escapeRegExp(fileName.replace(/ /g, '%20')),
    ])
  ).join('|');
  const wikiRe = new RegExp(`!\\[\\[(?:${escapedPath}|(?:[^\\]|#]*\\/)?(?:${namePattern}))(?:[|#][^\\]]*)?\\]\\]`);
  const mdRe = new RegExp(`!\\[[^\\]]*\\]\\([^)]*(?:${namePattern})(?:[)#?][^)]*)?\\)`);
  const commentStartRe = new RegExp(`^%%\\s*cloverink-ocr-start:${escapedName}\\s*$`);

  for (let i = 0; i < lines.length; i++) {
    if (wikiRe.test(lines[i]) || mdRe.test(lines[i])) {
      let insertIdx = i + 1;
      if (insertIdx < lines.length && commentStartRe.test(lines[insertIdx])) {
        while (insertIdx < lines.length && !/cloverink-ocr-end\s*%%/.test(lines[insertIdx])) {
          insertIdx++;
        }
        if (insertIdx < lines.length) {
          insertIdx++;
        }
      }
      lines.splice(insertIdx, 0, '', cleanText, '');
      return lines.join('\n').replace(/\n{3,}/g, '\n\n');
    }
  }

  const trimmed = markdown.replace(/\s+$/, '');
  return trimmed ? `${trimmed}\n\n${cleanText}\n` : `${cleanText}\n`;
}
