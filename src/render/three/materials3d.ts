import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Plot3DFinish, ThemeInfo } from "../../core/types";
import type { PlotStylePreset } from "../styles";

type ThreeNamespace = typeof import("three");

export interface SurfaceMaterialParams {
  finish: Plot3DFinish;
  contours: boolean;
  opacity: number;
  isPrimary: boolean;
  surfaceIndex: number;
  preset: PlotStylePreset;
  theme: ThemeInfo;
  doc: Document;
  diagnostics?: Diagnostics;
}

export interface ManagedMaterial {
  material: import("three").Material;
  dispose: (diagnostics?: Diagnostics) => void;
}

const SURFACE_VERTEX_SHADER = `
attribute float aHeight;
varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;

void main() {
  vColor = color;
  vHeight = aHeight;
  vec3 nView = normalMatrix * normal;
  float nLen = length(nView);
  vNormalView = nLen > 1e-6 ? (nView / nLen) : vec3(0.0, 0.0, 1.0);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mvPos.xyz;
  gl_Position = projectionMatrix * mvPos;
}
`;

const CONTOUR_HELPER_GLSL = `
float computeContourMask(float h, float levels) {
  float scaled = h * levels;
  float rawFw = fwidth(scaled);
  // Smoothly suppress contours on near-flat regions (no solid ink blotches) and heavily compressed far regions
  float flatFade = smoothstep(0.0018, 0.014, rawFw);
  float aliasFade = 1.0 - smoothstep(0.34, 0.72, rawFw);
  float visibility = flatFade * aliasFade;
  if (visibility <= 0.001) return 0.0;

  float fw = clamp(rawFw, 0.0018, 0.34);
  float dist = abs(fract(scaled - 0.5) - 0.5);
  float minorLine = 1.0 - smoothstep(0.0, fw * 1.12, dist);

  float majorScaled = h * (levels / 3.0);
  float majorFw = clamp(fwidth(majorScaled), 0.0006, 0.34);
  float majorDist = abs(fract(majorScaled - 0.5) - 0.5);
  float majorLine = 1.0 - smoothstep(0.0, majorFw * 1.52, majorDist);

  return max(minorLine * 0.44, majorLine * 0.90) * visibility;
}
`;

const STANDARD_CONTOUR_FRAGMENT = `
uniform float uOpacity;
uniform float uShininess;
uniform vec3 uSpecular;
uniform vec3 uContourColor;
uniform float uIsDark;

varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  vec3 rawN = gl_FrontFacing ? vNormalView : -vNormalView;
  vec3 N = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  vec3 V = normalize(-vViewPos);
  vec3 L1 = normalize(vec3(0.55, 0.95, 1.15));
  vec3 L2 = normalize(vec3(-0.80, -0.60, 0.40));

  float hemi = 0.5 * N.y + 0.5;
  vec3 ambient = mix(vec3(0.42, 0.47, 0.54), vec3(0.96, 0.98, 1.0), hemi) * 0.62;
  float diff1 = max(dot(N, L1), 0.0) * 0.50;
  float diff2 = max(dot(N, L2), 0.0) * 0.18;

  vec3 H1 = normalize(L1 + V);
  float spec = pow(max(dot(N, H1), 0.0), max(uShininess, 4.0));

  vec3 lit = vColor * (ambient + diff1 + diff2) + uSpecular * spec * 0.65;
  float cm = computeContourMask(vHeight, 12.0);
  float strength = uIsDark > 0.5 ? 0.42 : 0.34;
  vec3 outColor = mix(lit, uContourColor, cm * strength);
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), uOpacity);
}
`;

const GLASS_FRAGMENT = `
uniform float uOpacity;
uniform float uContours;
uniform vec3 uAccent;
uniform vec3 uContourColor;
uniform float uIsDark;

varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  float front = gl_FrontFacing ? 1.0 : 0.0;
  vec3 rawN = gl_FrontFacing ? vNormalView : -vNormalView;
  vec3 N = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  vec3 V = normalize(-vViewPos);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.45);

  vec3 L1 = normalize(vec3(0.48, 0.88, 1.12));
  vec3 L2 = normalize(vec3(-0.72, -0.52, 0.68));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);

  float diff = 0.55 + 0.45 * max(dot(N, L1), 0.0);
  // Pin-sharp liquid clearcoat highlight instead of wide milky specular wash
  float clearcoat = pow(max(dot(N, H1), 0.0), 120.0) * (0.42 + 0.58 * front);
  float secSpec = pow(max(dot(N, H2), 0.0), 52.0) * 0.16 * front;

  // Delicate grazing-angle optical dispersion
  vec3 irid = 0.54 + 0.46 * cos(6.28318 * (ndotv * 0.65 + vec3(0.02, 0.34, 0.67)));

  vec3 outColor;
  float alpha;
  if (uIsDark > 0.5) {
    // Dark theme: deep translucent jewel interior + restrained cool crystalline rim (energy-conserving)
    vec3 body = vColor * (0.44 + 0.34 * diff) * mix(0.76, 1.0, front);
    vec3 rim = mix(vColor * 0.92, mix(vec3(0.86, 0.94, 1.0), irid, 0.42), 0.46);
    outColor = mix(body, rim, fresnel * 0.72);
    float specMask = clamp(clearcoat * 0.78 + secSpec, 0.0, 0.80);
    outColor = mix(outColor, vec3(0.98, 0.99, 1.0), specMask);

    float centerAlpha = uOpacity * mix(0.15, 0.24, front);
    alpha = clamp(centerAlpha + fresnel * 0.52 + specMask * 0.34, 0.11, 0.84);
  } else {
    // Light theme: real glass on white paper deepens & saturates along grazing thickness rims instead of blowing out white
    vec3 body = vColor * (0.68 + 0.22 * diff) * mix(0.84, 1.0, front);
    vec3 rimTint = mix(vColor * 0.46, mix(uAccent * 0.58, irid * 0.66, 0.36), 0.32);
    outColor = mix(body, rimTint, fresnel * 0.74);
    float specMask = clamp(clearcoat * 0.68 + secSpec, 0.0, 0.72);
    outColor = mix(outColor, vec3(1.0), specMask);

    float centerAlpha = uOpacity * mix(0.16, 0.26, front);
    alpha = clamp(centerAlpha + fresnel * 0.48 + specMask * 0.32, 0.12, 0.82);
  }

  float cm = computeContourMask(vHeight, 12.0);
  if (cm > 0.001) {
    float etchStrength = uContours > 0.5 ? (uIsDark > 0.5 ? 0.56 : 0.48) : 0.06;
    vec3 etchColor = uIsDark > 0.5
      ? mix(vColor, vec3(0.94, 0.98, 1.0), 0.55)
      : mix(vColor * 0.38, uContourColor, 0.45);
    outColor = mix(outColor, etchColor, cm * etchStrength);
    alpha = clamp(alpha + cm * etchStrength * 0.24, 0.12, 0.88);
  }

  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), alpha);
}
`;

const CLAY_FRAGMENT = `
uniform sampler2D uMatcap;
uniform float uOpacity;
uniform float uContours;
uniform vec3 uContourColor;
uniform float uIsDark;

varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  vec3 rawN = gl_FrontFacing ? vNormalView : -vNormalView;
  vec3 N = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  vec3 V = normalize(-vViewPos);
  vec2 muv = clamp(N.xy * 0.48 + 0.5, 0.01, 0.99);
  vec3 matcap = texture2D(uMatcap, muv).rgb;

  // Soften saturation slightly toward warm gallery porcelain/plaster (raw sRGB MatCap)
  float lum = dot(vColor, vec3(0.299, 0.587, 0.114));
  vec3 porcelainBase = mix(vColor, vec3(lum) * vec3(1.03, 1.01, 0.97), 0.30);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float velvet = mix(0.90, 1.03, pow(ndotv, 0.55));
  vec3 outColor = porcelainBase * matcap * 1.10 * velvet;

  if (uContours > 0.5) {
    float cm = computeContourMask(vHeight, 12.0);
    float strength = uIsDark > 0.5 ? 0.36 : 0.32;
    outColor = mix(outColor, uContourColor, cm * strength);
  }
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), uOpacity);
}
`;

const EDITORIAL_FRAGMENT = `
uniform float uOpacity;
uniform float uContours;
uniform vec3 uInkColor;
uniform float uIsDark;

varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  vec3 rawN = gl_FrontFacing ? vNormalView : -vNormalView;
  vec3 N = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  vec3 V = normalize(-vViewPos);
  vec3 L = normalize(vec3(0.45, 0.85, 1.0));

  float ndotl = dot(N, L) * 0.5 + 0.5;
  vec3 coolBase = uIsDark > 0.5 ? vec3(0.16, 0.25, 0.40) : vec3(0.24, 0.36, 0.54);
  vec3 warmBase = uIsDark > 0.5 ? vec3(0.96, 0.90, 0.78) : vec3(0.99, 0.95, 0.85);
  vec3 cool = mix(coolBase, vColor * 0.78, 0.58);
  vec3 warm = mix(warmBase, min(vec3(1.0), vColor * 1.14), 0.54);
  vec3 outColor = mix(cool, warm, smoothstep(0.06, 0.94, ndotl));

  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float silhouette = smoothstep(0.22, 0.05, ndotv);
  outColor = mix(outColor, uInkColor, silhouette * (uIsDark > 0.5 ? 0.58 : 0.62));

  if (uContours > 0.5) {
    float cm = computeContourMask(vHeight, 12.0);
    outColor = mix(outColor, uInkColor, cm * (uIsDark > 0.5 ? 0.46 : 0.40));
  }
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), uOpacity);
}
`;

const HOLO_FRAGMENT = `
uniform float uOpacity;
uniform float uContours;
uniform vec3 uAccent;
uniform float uIsDark;

varying vec3 vColor;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  float front = gl_FrontFacing ? 1.0 : 0.0;
  vec3 rawN = gl_FrontFacing ? vNormalView : -vNormalView;
  vec3 N = length(rawN) > 1e-6 ? normalize(rawN) : vec3(0.0, 0.0, 1.0);
  vec3 V = normalize(-vViewPos);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 1.8);

  float cm = computeContourMask(vHeight, 14.0);
  float ringStrength = uContours > 0.5 ? 0.82 : 0.30;

  vec3 outColor;
  float alpha;
  if (uIsDark > 0.5) {
    vec3 body = mix(vec3(0.03, 0.08, 0.16), vColor, 0.48) * mix(0.76, 1.0, front);
    vec3 glowColor = mix(vColor, uAccent, 0.35);
    vec3 boostedGlow = min(vec3(1.0), glowColor * 1.32 + 0.10);
    outColor = mix(body, boostedGlow, clamp(fresnel * 0.85, 0.0, 0.88));
    outColor = mix(outColor, boostedGlow, cm * ringStrength);
    float baseAlpha = uOpacity * mix(0.16, 0.26, front);
    alpha = clamp(baseAlpha + fresnel * 0.56 + cm * ringStrength * 0.42, 0.12, 0.90);
  } else {
    // Light theme: energy-conserving crisp optical hologram (no white blowout)
    vec3 body = mix(vec3(0.88, 0.95, 0.99), vColor, 0.70) * mix(0.86, 1.0, front);
    vec3 rimColor = mix(vColor * 0.52, uAccent * 0.72, 0.42);
    outColor = mix(body, rimColor, clamp(fresnel * 0.74, 0.0, 0.78));
    vec3 ringColor = mix(vColor * 0.44, uAccent * 0.75, 0.50);
    outColor = mix(outColor, ringColor, cm * ringStrength);
    float baseAlpha = uOpacity * mix(0.18, 0.28, front);
    alpha = clamp(baseAlpha + fresnel * 0.46 + cm * ringStrength * 0.36, 0.14, 0.84);
  }
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), alpha);
}
`;

const FLOOR_PROJECTION_VERTEX = `
attribute float aHeight;
varying vec3 vColor;
varying float vHeight;

void main() {
  vColor = color;
  vHeight = aHeight;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLOOR_PROJECTION_FRAGMENT = `
uniform float uIsDark;

varying vec3 vColor;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  float cm = computeContourMask(vHeight, 10.0);
  // Airy crisp color-coded contour rings on the floor grid with only a whisper-light veil
  float baseAlpha = uIsDark > 0.5 ? 0.065 : 0.045;
  float lineAlpha = uIsDark > 0.5 ? 0.76 : 0.74;
  vec3 lineColor = uIsDark > 0.5 ? min(vec3(1.0), vColor * 1.18 + 0.06) : vColor * 0.76;
  vec3 outColor = mix(vColor, lineColor, cm);
  float alpha = clamp(baseAlpha + cm * lineAlpha, 0.0, 0.82);
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), alpha);
}
`;

export function colorToSrgbVec3(
  THREE: ThreeNamespace,
  input: string | number,
): import("three").Vector3 {
  const color = new THREE.Color(input);
  const rgb = { r: 0, g: 0, b: 0 };
  color.getRGB(rgb, THREE.SRGBColorSpace);
  return new THREE.Vector3(rgb.r, rgb.g, rgb.b);
}

function createClayMatcapTexture(
  THREE: ThreeNamespace,
  doc: Document,
  isDark: boolean,
  diagnostics?: Diagnostics,
): import("three").Texture {
  const size = 256;
  const canvas = doc.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;

  if (ctx !== null) {
    // Base warm studio sphere gradient
    ctx.fillStyle = isDark ? "#334155" : "#475569";
    ctx.fillRect(0, 0, size, size);

    const baseGrad = ctx.createRadialGradient(
      size * 0.38,
      size * 0.32,
      size * 0.04,
      size * 0.5,
      size * 0.5,
      size * 0.52,
    );
    if (isDark) {
      baseGrad.addColorStop(0, "#f8fafc");
      baseGrad.addColorStop(0.28, "#dbe4ee");
      baseGrad.addColorStop(0.62, "#8b9bb0");
      baseGrad.addColorStop(0.88, "#475569");
      baseGrad.addColorStop(1, "#334155");
    } else {
      baseGrad.addColorStop(0, "#fffdf9");
      baseGrad.addColorStop(0.26, "#f1ece3");
      baseGrad.addColorStop(0.60, "#b8c0cc");
      baseGrad.addColorStop(0.86, "#64748b");
      baseGrad.addColorStop(1, "#475569");
    }
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle cool bottom-right studio bounce light for sculptural depth
    const bounceGrad = ctx.createRadialGradient(
      size * 0.74,
      size * 0.76,
      size * 0.02,
      size * 0.70,
      size * 0.72,
      size * 0.38,
    );
    bounceGrad.addColorStop(0, isDark ? "rgba(186, 230, 253, 0.24)" : "rgba(224, 242, 254, 0.30)");
    bounceGrad.addColorStop(1, "rgba(224, 242, 254, 0)");
    ctx.fillStyle = bounceGrad;
    ctx.fillRect(0, 0, size, size);

    const texture = new THREE.CanvasTexture(canvas);
    // Keep raw sRGB values so ShaderMaterial (which outputs sRGB directly) does not double-darken midtones
    texture.colorSpace = THREE.NoColorSpace;
    texture.needsUpdate = true;
    diagnostics?.inc("textures");
    return texture;
  }

  // Headless fallback DataTexture when 2D canvas context is unavailable
  const data = new Uint8Array([
    235, 232, 226, 255, 195, 198, 206, 255,
    180, 186, 196, 255, 120, 130, 145, 255,
  ]);
  const fallback = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat);
  fallback.colorSpace = THREE.NoColorSpace;
  fallback.needsUpdate = true;
  diagnostics?.inc("textures");
  return fallback;
}

export function createSurfaceMaterial(
  THREE: ThreeNamespace,
  params: SurfaceMaterialParams,
): ManagedMaterial {
  const { finish, contours, opacity, isPrimary, surfaceIndex, preset, theme, doc, diagnostics } = params;
  const isDark = theme.mode === "dark";
  const isSheerFinish = finish === "glass" || finish === "holo";
  const isTranslucent = isSheerFinish || opacity < 0.995;
  const depthWrite = isSheerFinish
    ? false
    : (isPrimary ? true : opacity >= 0.72);
  const polygonOffsetFactor = isPrimary ? 1.5 : 0.4 - surfaceIndex * 0.5;
  const polygonOffsetUnits = isPrimary ? 2 : -surfaceIndex * 2;

  if (finish === "standard" && !contours) {
    const material = new THREE.MeshPhongMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      shininess: preset.shininess,
      specular: new THREE.Color(preset.specularColor),
      transparent: isTranslucent,
      opacity,
      depthWrite,
      polygonOffset: true,
      polygonOffsetFactor,
      polygonOffsetUnits,
    });
    return {
      material,
      dispose: () => material.dispose(),
    };
  }

  let matcapTexture: import("three").Texture | null = null;
  let fragmentShader = STANDARD_CONTOUR_FRAGMENT;
  const uniforms: Record<string, { value: unknown }> = {
    uOpacity: { value: opacity },
    uIsDark: { value: isDark ? 1.0 : 0.0 },
    uContourColor: { value: colorToSrgbVec3(THREE, preset.contourColor) },
    uContours: { value: contours ? 1.0 : 0.0 },
  };

  if (finish === "standard") {
    fragmentShader = STANDARD_CONTOUR_FRAGMENT;
    uniforms.uShininess = { value: preset.shininess };
    uniforms.uSpecular = { value: colorToSrgbVec3(THREE, preset.specularColor) };
  } else if (finish === "glass") {
    fragmentShader = GLASS_FRAGMENT;
    uniforms.uAccent = { value: colorToSrgbVec3(THREE, theme.accentColor) };
  } else if (finish === "clay") {
    fragmentShader = CLAY_FRAGMENT;
    matcapTexture = createClayMatcapTexture(THREE, doc, isDark, diagnostics);
    uniforms.uMatcap = { value: matcapTexture };
  } else if (finish === "editorial") {
    fragmentShader = EDITORIAL_FRAGMENT;
    uniforms.uInkColor = { value: colorToSrgbVec3(THREE, isDark ? "#f1f5f9" : "#1e293b") };
  } else {
    fragmentShader = HOLO_FRAGMENT;
    uniforms.uAccent = { value: colorToSrgbVec3(THREE, theme.accentColor) };
  }

  const material = new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERTEX_SHADER,
    fragmentShader,
    uniforms,
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: isTranslucent,
    depthWrite,
    polygonOffset: true,
    polygonOffsetFactor,
    polygonOffsetUnits,
  });

  return {
    material,
    dispose: (diag) => {
      material.dispose();
      if (matcapTexture !== null) {
        matcapTexture.dispose();
        diag?.dec("textures");
        matcapTexture = null;
      }
    },
  };
}

export function createFloorProjectionMaterial(
  THREE: ThreeNamespace,
  _preset: PlotStylePreset,
  theme: ThemeInfo,
): ManagedMaterial {
  const isDark = theme.mode === "dark";
  const material = new THREE.ShaderMaterial({
    vertexShader: FLOOR_PROJECTION_VERTEX,
    fragmentShader: FLOOR_PROJECTION_FRAGMENT,
    uniforms: {
      uIsDark: { value: isDark ? 1.0 : 0.0 },
    },
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });

  return {
    material,
    dispose: () => material.dispose(),
  };
}
