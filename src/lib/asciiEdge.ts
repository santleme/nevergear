export const ASCII_TONE_GLYPHS = [' ', '.', ':', ';', '+', 'x', '*', '#', 'W'];
export const ASCII_EDGE_GLYPHS = ['|', '-', '/', '\\'];
export const ASCII_GLYPHS = [...ASCII_TONE_GLYPHS, ...ASCII_EDGE_GLYPHS];

export type AsciiEdgeGlyph = (typeof ASCII_EDGE_GLYPHS)[number];

/** Sobel gradients are perpendicular to the edge; horizontal change means a vertical line. */
export function edgeGlyphForGradient(gx: number, gy: number): AsciiEdgeGlyph {
  const ax = Math.abs(gx);
  const ay = Math.abs(gy);
  if (ax > ay * 1.8) return '|';
  if (ay > ax * 1.8) return '-';
  return gx * gy > 0 ? '/' : '\\';
}

/** Monospace glyphs are tall, so the sampling cell compensates the font aspect ratio. */
export function asciiCellSize(cssWidth: number, pixelRatio: number) {
  const cssCellW = Math.max(3.8, Math.min(4.7, cssWidth / 122));
  return {
    cellW: Math.max(2, Math.round(cssCellW * pixelRatio)),
    cellH: Math.max(3, Math.round(cssCellW * 1.65 * pixelRatio)),
  };
}
