import { describe, expect, it } from 'vitest';
import { ASCII_EDGE_GLYPHS, ASCII_TONE_GLYPHS, asciiCellSize, edgeGlyphForGradient } from '../src/lib/asciiEdge';

describe('edge-aware ASCII helpers', () => {
  it('maps Sobel gradients to the perpendicular edge direction', () => {
    expect(edgeGlyphForGradient(1, 0)).toBe('|');
    expect(edgeGlyphForGradient(0, 1)).toBe('-');
    expect(edgeGlyphForGradient(1, 1)).toBe('/');
    expect(edgeGlyphForGradient(1, -1)).toBe('\\');
  });

  it('keeps a sparse tonal ramp and explicit directional glyphs', () => {
    expect(ASCII_TONE_GLYPHS[0]).toBe(' ');
    expect(ASCII_TONE_GLYPHS.length).toBeGreaterThanOrEqual(7);
    expect(ASCII_EDGE_GLYPHS).toEqual(['|', '-', '/', '\\']);
  });

  it('compensates monospace aspect ratio in sampling cells', () => {
    const desktop = asciiCellSize(520, 1);
    expect(desktop.cellH / desktop.cellW).toBeGreaterThan(1.45);
    expect(desktop.cellH / desktop.cellW).toBeLessThan(2.05);
    const mobile = asciiCellSize(315, 1.5);
    expect(mobile.cellW).toBeGreaterThanOrEqual(6);
    expect(mobile.cellH).toBeGreaterThan(mobile.cellW);
  });
});
