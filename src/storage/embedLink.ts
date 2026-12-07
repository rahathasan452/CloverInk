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

function matchesTargetFile(
  candidateRaw: string,
  oldFileName: string,
  oldFilePath: string
): boolean {
  const normCandidate = normalizeLinkPath(candidateRaw);
  const normPath = normalizeLinkPath(oldFilePath);
  const normName = normalizeLinkPath(oldFileName);

  if (!normCandidate) return false;
  if (normCandidate === normPath || normCandidate === normName) return true;
  if (normPath.endsWith(`/${normCandidate}`)) return true;

  const decoded = normalizeLinkPath(safeDecodeUri(normCandidate));
  if (decoded === normPath || decoded === normName) return true;
  if (normPath.endsWith(`/${decoded}`)) return true;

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
  generatedNewEmbed: string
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
      if (matchesTargetFile(rawTarget, oldFileName, oldFilePath)) {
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
          if (matchesTargetFile(urlPath, oldFileName, oldFilePath)) {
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
