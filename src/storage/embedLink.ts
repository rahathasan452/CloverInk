export interface EmbedReplaceResult {
  content: string;
  matched: boolean;
  lineIndex: number;
  updatedLine: string;
}

function normalizeLinkPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

function safeDecodeUri(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveRelativePath(raw: string, sourceNotePath?: string): string {
  const normRaw = raw.replace(/\\/g, '/').trim();
  if (!normRaw || normRaw.startsWith('/')) {
    return normalizeLinkPath(normRaw);
  }
  const hasRelPrefix = normRaw.startsWith('./') || normRaw.startsWith('../');
  const baseFolder =
    sourceNotePath && sourceNotePath.includes('/')
      ? sourceNotePath.slice(0, sourceNotePath.lastIndexOf('/'))
      : '';
  const combined = hasRelPrefix && baseFolder ? `${baseFolder}/${normRaw}` : normRaw;
  const parts = combined.split('/');
  const stack: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(p);
    }
  }
  return stack.join('/');
}

function matchesTargetFile(
  candidateRaw: string,
  oldFileName: string,
  oldFilePath: string,
  sourceNotePath?: string
): boolean {
  const normPath = normalizeLinkPath(oldFilePath);
  const normName = normalizeLinkPath(oldFileName);
  const candidates = [candidateRaw, safeDecodeUri(candidateRaw)];

  for (const cand of candidates) {
    const normCand = normalizeLinkPath(cand);
    const resolvedCand = resolveRelativePath(cand, sourceNotePath);
    const strippedRel = normalizeLinkPath(cand.replace(/^(\.\.?\/)+/, ''));

    for (const variant of [normCand, resolvedCand, strippedRel]) {
      if (!variant) continue;
      if (variant === normPath || variant === normName) return true;
      if (normPath.endsWith(`/${variant}`)) return true;
    }
  }

  return false;
}

function extractGeneratedTarget(generatedNewEmbed: string): {
  kind: 'wiki' | 'md';
  target: string;
} {
  const trimmed = generatedNewEmbed.trim();
  const wikiMatch = trimmed.match(/^!\[\[([^\]|#]+)/);
  if (wikiMatch) {
    return { kind: 'wiki', target: wikiMatch[1].trim() };
  }
  const mdMatch = trimmed.match(/^!\[[^\]]*\]\((<?)([^)>]+)(>?)\)/);
  if (mdMatch) {
    return { kind: 'md', target: mdMatch[2].trim() };
  }
  return { kind: 'wiki', target: trimmed };
}

/**
 * Replaces the first Obsidian wikilink or Markdown image embed pointing to
 * `oldFilePath` / `oldFileName` with the new target while preserving any
 * `#subpath`, `|width`, `|alias`, or `![alt]` formatting.
 */
export function replaceEmbedLinkInMarkdown(
  content: string,
  oldFileName: string,
  oldFilePath: string,
  generatedNewEmbed: string,
  sourceNotePath?: string
): EmbedReplaceResult {
  const { target: newTarget } = extractGeneratedTarget(generatedNewEmbed);
  const decodedNewTarget = safeDecodeUri(newTarget);
  const lines = content.split('\n');

  const wikiRe = /!\[\[([^\]|#]+)((?:#[^\]|]*)?(?:\|[^\]]*)?)\]\]/g;
  const mdRe = /!\[([^\]]*)\]\((<?)([^)>]+)(>?)\)/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    let replaced = false;
    let nextLine = line.replace(wikiRe, (full, rawTarget: string, suffix: string) => {
      if (replaced) return full;
      if (matchesTargetFile(rawTarget, oldFileName, oldFilePath, sourceNotePath)) {
        replaced = true;
        return `![[${decodedNewTarget}${suffix || ''}]]`;
      }
      return full;
    });

    if (!replaced) {
      nextLine = line.replace(
        mdRe,
        (full, alt: string, openAngle: string, rawUrl: string, closeAngle: string) => {
          if (replaced) return full;
          const hashIdx = rawUrl.indexOf('#');
          const urlPath = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
          const urlHash = hashIdx >= 0 ? rawUrl.slice(hashIdx) : '';
          if (matchesTargetFile(urlPath, oldFileName, oldFilePath, sourceNotePath)) {
            replaced = true;
            const formattedTarget =
              openAngle && closeAngle
                ? `${openAngle}${decodedNewTarget}${urlHash}${closeAngle}`
                : `${decodedNewTarget
                    .replace(/ /g, '%20')
                    .replace(/\(/g, '%28')
                    .replace(/\)/g, '%29')}${urlHash}`;
            return `![${alt}](${formattedTarget})`;
          }
          return full;
        }
      );
    }

    if (replaced && nextLine !== line) {
      const nextLines = lines.slice();
      nextLines[i] = nextLine;
      return {
        content: nextLines.join('\n'),
        matched: true,
        lineIndex: i,
        updatedLine: nextLine,
      };
    }
  }

  return {
    content,
    matched: false,
    lineIndex: -1,
    updatedLine: '',
  };
}

export function computeSafeInsertPosition(
  content: string,
  cursorLine: number,
  isPreviewMode: boolean
): { line: number; appendToEnd: boolean } {
  const lines = content.split(/\r?\n/);
  if (isPreviewMode) {
    return { line: lines.length, appendToEnd: true };
  }
  let frontmatterEnd = -1;
  if (lines.length > 1 && lines[0].trim() === '---') {
    for (let i = 1; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed === '---' || trimmed === '...') {
        frontmatterEnd = i;
        break;
      }
    }
  }
  if (frontmatterEnd >= 0 && cursorLine <= frontmatterEnd) {
    return { line: frontmatterEnd + 1, appendToEnd: false };
  }
  return {
    line: Math.max(0, Math.min(lines.length, cursorLine)),
    appendToEnd: false,
  };
}
