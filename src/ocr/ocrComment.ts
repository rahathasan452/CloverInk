export function sanitizeOcrText(text: string): string {
  return text.replace(/%%/g, '% %').trim();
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
  const wikiRe = new RegExp(`!\\[\\[(?:${escapedPath}|${escapedName})(?:[|#][^\\]]*)?\\]\\]`);
  const mdRe = new RegExp(`!\\[[^\\]]*\\]\\([^)]*${escapedName}(?:[)#?][^)]*)?\\)`);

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
