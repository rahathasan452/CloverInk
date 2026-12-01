import { describe, expect, it } from 'vitest';
import {
  detectActiveListKind,
  handleTextListEnter,
  toggleTextList,
} from '../src/engine/textList';

describe('textList helpers', () => {
  it('starts a bullet or numbered list cleanly on empty text', () => {
    expect(toggleTextList('', 0, 0, 'bullet')).toEqual({
      value: '• ',
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(toggleTextList('', 0, 0, 'numbered')).toEqual({
      value: '1. ',
      selectionStart: 3,
      selectionEnd: 3,
    });
  });

  it('toggles multi-line selections between plain, bullet, and numbered lists', () => {
    const plain = 'Alpha\nBeta\nGamma';
    const bulleted = toggleTextList(plain, 0, plain.length, 'bullet');
    expect(bulleted.value).toBe('• Alpha\n• Beta\n• Gamma');
    expect(detectActiveListKind(bulleted.value, 4)).toBe('bullet');

    const numbered = toggleTextList(bulleted.value, 0, bulleted.value.length, 'numbered');
    expect(numbered.value).toBe('1. Alpha\n2. Beta\n3. Gamma');
    expect(detectActiveListKind(numbered.value, 10)).toBe('numbered');

    const toggledOff = toggleTextList(numbered.value, 0, numbered.value.length, 'numbered');
    expect(toggledOff.value).toBe('Alpha\nBeta\nGamma');
    expect(detectActiveListKind(toggledOff.value, 2)).toBeNull();
  });

  it('auto-continues bullets and increments numbers on Enter, and exits on empty item', () => {
    const b1 = handleTextListEnter('• First item', 12, 12);
    expect(b1).toEqual({ value: '• First item\n• ', cursor: 15 });

    const bExit = handleTextListEnter('• First item\n• ', 15, 15);
    expect(bExit).toEqual({ value: '• First item\n', cursor: 13 });

    const n1 = handleTextListEnter('1. Step one\n2. Step two', 23, 23);
    expect(n1).toEqual({ value: '1. Step one\n2. Step two\n3. ', cursor: 27 });

    const nExit = handleTextListEnter('1. Step one\n2. ', 15, 15);
    expect(nExit).toEqual({ value: '1. Step one\n', cursor: 12 });

    expect(handleTextListEnter('Plain text', 5, 5)).toBeNull();
  });
});
