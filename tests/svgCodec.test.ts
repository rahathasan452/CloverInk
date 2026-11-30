import { describe, expect, it } from 'vitest';
import {
  isAdaptiveCloverSvg,
  parseCloverDataFromSvg,
  serializeDocumentToSvg,
} from '../src/storage/svgCodec';
import { createEmptyDocument } from '../src/types';

describe('svgCodec', () => {
  it('round-trips a full handwritten note with CDATA edge cases', () => {
    const doc = createEmptyDocument('note', 1000, 800, true);
    doc.elements.push(
      {
        id: 'stroke-1',
        type: 'stroke',
        penType: 'ink',
        color: '#111827',
        size: 5,
        opacity: 1,
        points: [
          [10, 10, 0.4],
          [60, 45, 0.7],
          [120, 80, 0.6],
        ],
        simulatePressure: false,
      },
      {
        id: 'shape-1',
        type: 'shape',
        shape: 'arrow',
        color: '#3b82f6',
        strokeWidth: 3,
        x1: 20,
        y1: 20,
        x2: 140,
        y2: 90,
      },
      {
        id: 'badge-1',
        type: 'badge',
        x: 200,
        y: 120,
        number: 1,
        color: '#ef4444',
        textColor: '#ffffff',
        radius: 16,
      },
      {
        id: 'text-1',
        type: 'text',
        x: 50,
        y: 220,
        text: 'Check edge ]]> sequence & <xml>',
        color: '#111827',
        fontSize: 18,
        bgColor: '#ffffff',
      }
    );

    const svg = serializeDocumentToSvg(doc);
    expect(isAdaptiveCloverSvg(svg)).toBe(true);
    expect(svg).not.toContain('prefers-color-scheme');

    const parsed = parseCloverDataFromSvg(svg);
    expect(parsed).not.toBeNull();
    expect(parsed?.elements).toHaveLength(4);
    const textEl = parsed?.elements.find((e) => e.id === 'text-1');
    expect(textEl && textEl.type === 'text' ? textEl.text : '').toBe(
      'Check edge ]]> sequence & <xml>'
    );
  });

  it('respects adaptToTheme=false flag', () => {
    const doc = createEmptyDocument('note', 800, 600, false);
    const svg = serializeDocumentToSvg(doc);
    expect(isAdaptiveCloverSvg(svg)).toBe(false);
  });

  it('includes exported paper template guides and preserves transform metadata', () => {
    const doc = createEmptyDocument('note', 800, 600, true, 'cornell', true);
    doc.imageRotation = 90;
    doc.flipX = true;
    doc.flipY = false;

    const svg = serializeDocumentToSvg(doc);
    expect(svg).toContain('class="cloverink-template"');

    const parsed = parseCloverDataFromSvg(svg);
    expect(parsed?.paperTemplate).toBe('cornell');
    expect(parsed?.exportTemplate).toBe(true);
    expect(parsed?.imageRotation).toBe(90);
    expect(parsed?.flipX).toBe(true);
  });
});
