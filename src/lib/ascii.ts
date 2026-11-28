const SOURCE_GLYPHS = Array.from("$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,\"^`'. ");

export type RankedGlyph = { character: string; darkness: number };

export function cellNoise(col: number, row: number) {
  const value = Math.sin(col * 127.1 + row * 311.7) * 43758.5453;
  return value - Math.floor(value);
}

export function cssColor(element: Element, token: string, fallback: string) {
  return getComputedStyle(element).getPropertyValue(token).trim() || fallback;
}

export function parseRgb(color: string) {
  const hex = color.match(/^#([\da-f]{6})$/i)?.[1];
  if (hex) return [0, 2, 4].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  const values = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  return values?.length === 3 ? values : [34, 35, 31];
}

export function luminance([red, green, blue]: number[]) {
  const channel = (value: number) => {
    const normalized = value / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return channel(red) * 0.2126 + channel(green) * 0.7152 + channel(blue) * 0.0722;
}

export function smoothstep(edge0: number, edge1: number, value: number) {
  const progress = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return progress * progress * (3 - 2 * progress);
}

const rankCache = new Map<string, RankedGlyph[]>();

export function rankGlyphs(font: string, cellW: number, cellH: number): RankedGlyph[] {
  const key = `${font}|${Math.ceil(cellW)}|${Math.ceil(cellH)}`;
  const cached = rankCache.get(key);
  if (cached) return cached;
  const ranked = rankGlyphsUncached(font, cellW, cellH);
  if (document.fonts.check(font)) rankCache.set(key, ranked);
  return ranked;
}

function rankGlyphsUncached(font: string, cellW: number, cellH: number): RankedGlyph[] {
  const measure = document.createElement('canvas');
  measure.width = Math.ceil(cellW);
  measure.height = Math.ceil(cellH);
  const context = measure.getContext('2d', { willReadFrequently: true });
  if (!context) return SOURCE_GLYPHS.map((character, index) => ({ character, darkness: 1 - index / SOURCE_GLYPHS.length }));

  context.font = font;
  context.textBaseline = 'top';
  return SOURCE_GLYPHS.map((character) => {
    context.fillStyle = '#fff';
    context.fillRect(0, 0, measure.width, measure.height);
    context.fillStyle = '#000';
    context.fillText(character, 0, 0);
    const pixels = context.getImageData(0, 0, measure.width, measure.height).data;
    let darkness = 0;
    for (let index = 0; index < pixels.length; index += 4) darkness += 255 - pixels[index];
    return { character, darkness: darkness / (measure.width * measure.height * 255) };
  }).sort((a, b) => b.darkness - a.darkness);
}

export function chooseGlyph(glyphs: RankedGlyph[], target: number) {
  let low = 0;
  let high = glyphs.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (glyphs[middle].darkness > target) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return glyphs[0];
  const before = glyphs[low - 1];
  const after = glyphs[low];
  return Math.abs(before.darkness - target) < Math.abs(after.darkness - target) ? before : after;
}

/**
 * Cor de tinta para fundo claro: mantem o matiz da imagem, aprofunda o tom ate
 * ter contraste de leitura e realca a saturacao, para o papel nao "lavar" as
 * cores como acontece com o simples escurecimento proporcional.
 */
export function inkOnLight(red: number, green: number, blue: number, maxLuminance = 0.2, saturation = 1.3) {
  const lum = luminance([red, green, blue]);
  const scale = lum > maxLuminance ? (maxLuminance / lum) ** (1 / 2.2) : 1;
  const darkened = [red, green, blue].map((value) => value * scale);
  const gray = darkened[0] * 0.2126 + darkened[1] * 0.7152 + darkened[2] * 0.0722;
  const [r, g, b] = darkened.map((value) => Math.round(Math.max(0, Math.min(255, gray + (value - gray) * saturation))));
  return `rgb(${r}, ${g}, ${b})`;
}
