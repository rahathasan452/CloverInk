export type TextListKind = 'bullet' | 'numbered';

const BULLET_LINE_RE = /^(\s*)([•*-]\s+)(.*)$/;
const NUMBER_LINE_RE = /^(\s*)(\d+\.\s+)(.*)$/;

export function detectActiveListKind(value: string, caret: number): TextListKind | null {
  const safeCaret = Math.max(0, Math.min(value.length, caret));
  const lineStart = value.lastIndexOf('\n', safeCaret - 1) + 1;
  const lineEndRaw = value.indexOf('\n', safeCaret);
  const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
  const line = value.slice(lineStart, lineEnd);

  if (BULLET_LINE_RE.test(line)) return 'bullet';
  if (NUMBER_LINE_RE.test(line)) return 'numbered';
  return null;
}

export function toggleTextList(
  value: string,
  selStart: number,
  selEnd: number,
  kind: TextListKind
): { value: string; selectionStart: number; selectionEnd: number } {
  const start = Math.max(0, Math.min(value.length, selStart));
  const end = Math.max(start, Math.min(value.length, selEnd));

  if (!value) {
    const prefix = kind === 'bullet' ? '• ' : '1. ';
    return {
      value: prefix,
      selectionStart: prefix.length,
      selectionEnd: prefix.length,
    };
  }

  const blockStart = value.lastIndexOf('\n', start - 1) + 1;
  const blockEndRaw = value.indexOf('\n', end);
  const blockEnd = blockEndRaw === -1 ? value.length : blockEndRaw;
  const block = value.slice(blockStart, blockEnd);
  const lines = block.split('\n');

  const targetRe = kind === 'bullet' ? BULLET_LINE_RE : NUMBER_LINE_RE;
  const allMatch = lines.every((line) => targetRe.test(line));

  let firstDelta = 0;
  let totalDelta = 0;

  const updatedLines = lines.map((line, idx) => {
    const bulletMatch = line.match(BULLET_LINE_RE);
    const numMatch = line.match(NUMBER_LINE_RE);
    const indent = bulletMatch?.[1] ?? numMatch?.[1] ?? (line.match(/^(\s*)/)?.[1] || '');
    const stripped = bulletMatch
      ? `${indent}${bulletMatch[3]}`
      : numMatch
        ? `${indent}${numMatch[3]}`
        : line;

    let nextLine: string;
    if (allMatch) {
      nextLine = stripped;
    } else {
      const prefix = kind === 'bullet' ? '• ' : `${idx + 1}. `;
      const rest = stripped.slice(indent.length);
      nextLine = `${indent}${prefix}${rest}`;
    }

    const delta = nextLine.length - line.length;
    if (idx === 0) firstDelta = delta;
    totalDelta += delta;
    return nextLine;
  });

  const nextValue = value.slice(0, blockStart) + updatedLines.join('\n') + value.slice(blockEnd);
  const nextStart = Math.max(blockStart, start + firstDelta);
  const nextEnd = Math.max(nextStart, end + totalDelta);

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

export function handleTextListEnter(
  value: string,
  selStart: number,
  selEnd: number
): { value: string; cursor: number } | null {
  if (selStart !== selEnd) return null;
  const caret = Math.max(0, Math.min(value.length, selStart));
  const lineStart = value.lastIndexOf('\n', caret - 1) + 1;
  const beforeCaret = value.slice(lineStart, caret);

  const bulletMatch = beforeCaret.match(/^(\s*)([•*-])\s+(.*)$/);
  if (bulletMatch) {
    const [, indent, marker, rest] = bulletMatch;
    if (!rest.trim()) {
      const nextValue = value.slice(0, lineStart + indent.length) + value.slice(caret);
      return { value: nextValue, cursor: lineStart + indent.length };
    }
    const insert = `\n${indent}${marker} `;
    return {
      value: value.slice(0, caret) + insert + value.slice(caret),
      cursor: caret + insert.length,
    };
  }

  const numMatch = beforeCaret.match(/^(\s*)(\d+)\.\s+(.*)$/);
  if (numMatch) {
    const [, indent, numStr, rest] = numMatch;
    if (!rest.trim()) {
      const nextValue = value.slice(0, lineStart + indent.length) + value.slice(caret);
      return { value: nextValue, cursor: lineStart + indent.length };
    }
    const nextNum = Number(numStr) + 1;
    const insert = `\n${indent}${nextNum}. `;
    return {
      value: value.slice(0, caret) + insert + value.slice(caret),
      cursor: caret + insert.length,
    };
  }

  return null;
}
