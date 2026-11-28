// Real-time edge-aware ASCII post-process for the Vision NerveGear. The 3D scene renders into
// a target; a fullscreen shader then chooses tonal or directional glyphs per font-shaped cell.
import * as THREE from 'three';
import { ASCII_GLYPHS, ASCII_TONE_GLYPHS, asciiCellSize } from '../lib/asciiEdge';

const TONE_COUNT = ASCII_TONE_GLYPHS.length;

const vertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform sampler2D tAtlas;
  uniform vec2 uResolution;
  uniform vec2 uCellSize;
  uniform float uGlyphCount;

  vec4 sceneAt(vec2 pixel) {
    vec2 uv = clamp(pixel / uResolution, vec2(0.0), vec2(1.0));
    return texture2D(tDiffuse, uv);
  }

  void main() {
    vec2 cell = floor(gl_FragCoord.xy / uCellSize);
    vec2 center = (cell + 0.5) * uCellSize;
    vec2 spacing = uCellSize * 0.31;

    vec3 colorSum = vec3(0.0);
    float alphaSum = 0.0;
    float gx = 0.0;
    float gy = 0.0;

    // One Sobel sample lattice per glyph cell. Alpha participates in the measure so silhouettes
    // are edges even when both sides of a shaded panel have similar luminance.
    for (int yy = -1; yy <= 1; yy += 1) {
      for (int xx = -1; xx <= 1; xx += 1) {
        vec2 offset = vec2(float(xx), float(yy));
        vec4 sampleColor = sceneAt(center + offset * spacing);
        float alpha = clamp(sampleColor.a, 0.0, 1.0);
        vec3 color = sampleColor.rgb / max(alpha, 0.001);
        vec3 displayColor = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
        float intensity = dot(displayColor, vec3(0.2126, 0.7152, 0.0722));
        float measure = max(intensity * alpha, alpha * 0.36);
        float fx = float(xx);
        float fy = float(yy);
        gx += measure * fx * (2.0 - abs(fy));
        gy += measure * fy * (2.0 - abs(fx));
        colorSum += sampleColor.rgb;
        alphaSum += alpha;
      }
    }

    float coverage = alphaSum / 9.0;
    if (coverage < 0.12) discard;

    vec3 color = colorSum / max(alphaSum, 0.001);
    color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
    float intensity = dot(color, vec3(0.2126, 0.7152, 0.0722));
    // Gamma-shaped tone separates linework, shell midtones and highlights before quantization.
    float tone = smoothstep(0.05, 0.72, intensity);
    tone = pow(tone, 0.9);
    float density = mix(0.1, 0.92, 1.0 - tone);
    density *= mix(0.3, 1.0, smoothstep(0.28, 0.76, coverage));
    float cellHash = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
    density += (cellHash - 0.5) * 0.15;
    float glyphIndex = floor(density * float(${TONE_COUNT - 1}) + 0.5);

    float edge = length(vec2(gx, gy));
    if (edge > 0.74 && coverage > 0.16) {
      float ax = abs(gx);
      float ay = abs(gy);
      if (ax > ay * 1.8) glyphIndex = float(${TONE_COUNT});      // |
      else if (ay > ax * 1.8) glyphIndex = float(${TONE_COUNT + 1}); // -
      else if (gx * gy > 0.0) glyphIndex = float(${TONE_COUNT + 2}); // /
      else glyphIndex = float(${TONE_COUNT + 3});                      // backslash
    }

    // Monochrome graphite ink, with only high-key saturated accents preserved.
    vec3 ink = vec3(0.018, 0.028, 0.07);
    float maxChannel = max(color.r, max(color.g, color.b));
    float minChannel = min(color.r, min(color.g, color.b));
    float saturation = (maxChannel - minChannel) / max(maxChannel, 0.001);
    bool warmLed = maxChannel > 0.2 && saturation > 0.26 && (color.r > color.b * 1.16 || color.g > color.b * 1.1);
    bool cyanAccent = color.b > 0.58 && color.g > 0.3 && saturation > 0.28;
    vec3 outputColor = ink;
    if (warmLed || cyanAccent) {
      outputColor = clamp(color * 1.25 + vec3(0.04), 0.0, 1.0);
    }

    vec2 localUv = fract(gl_FragCoord.xy / uCellSize);
    float mask = texture2D(tAtlas, vec2((glyphIndex + localUv.x) / uGlyphCount, localUv.y)).a;
    float alpha = mask * smoothstep(0.12, 0.46, coverage);
    if (edge > 0.74 && coverage > 0.16) alpha = max(alpha, mask * 0.86);
    gl_FragColor = vec4(outputColor * alpha, alpha);
  }
`;

function createAtlas(cellW: number, cellH: number) {
  const canvas = document.createElement('canvas');
  canvas.width = cellW * ASCII_GLYPHS.length;
  canvas.height = cellH;
  const context = canvas.getContext('2d');
  if (context) {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.font = `700 ${Math.round(cellH * 0.92)}px "DM Mono", monospace`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#fff';
    ASCII_GLYPHS.forEach((character, index) => {
      context.fillText(character, (index + 0.5) * cellW, cellH * 0.52, cellW * 0.96);
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

export function createNerveGearAsciiPass(renderer: THREE.WebGLRenderer, onChange: () => void) {
  const target = new THREE.WebGLRenderTarget(1, 1);
  const uniforms = {
    tDiffuse: { value: target.texture },
    tAtlas: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCellSize: { value: new THREE.Vector2(7, 12) },
    uGlyphCount: { value: ASCII_GLYPHS.length },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
  });
  const geometry = new THREE.PlaneGeometry(2, 2);
  const quadScene = new THREE.Scene();
  quadScene.add(new THREE.Mesh(geometry, material));
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let disposed = false;

  const redrawAtlas = () => {
    const { x, y } = uniforms.uCellSize.value;
    const texture = createAtlas(Math.max(2, Math.round(x)), Math.max(2, Math.round(y)));
    uniforms.tAtlas.value?.dispose();
    uniforms.tAtlas.value = texture;
  };
  redrawAtlas();
  void document.fonts
    ?.load('700 12px "DM Mono"')
    .then(() => document.fonts.ready)
    .then(() => {
      if (disposed) return;
      redrawAtlas();
      onChange();
    })
    .catch(() => undefined);

  return {
    setSize(cssWidth: number) {
      const size = renderer.getDrawingBufferSize(uniforms.uResolution.value);
      target.setSize(size.x, size.y);
      // Monospace glyphs are tall: the 1.65 vertical factor is the aspect compensation.
      const { cellW, cellH } = asciiCellSize(cssWidth, renderer.getPixelRatio());
      if (uniforms.uCellSize.value.x !== cellW || uniforms.uCellSize.value.y !== cellH) {
        uniforms.uCellSize.value.set(cellW, cellH);
        redrawAtlas();
      }
    },
    render(scene: THREE.Scene, camera: THREE.Camera) {
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(quadScene, quadCamera);
    },
    dispose() {
      disposed = true;
      target.dispose();
      uniforms.tAtlas.value?.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
