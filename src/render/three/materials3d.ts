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

export function isPhysicalTransmissiveFinish(finish: Plot3DFinish): boolean {
  return finish === "glass" || finish === "jelly";
}

function createPhysicalSurfaceMaterial(
  THREE: ThreeNamespace,
  params: SurfaceMaterialParams,
): ManagedMaterial {
  const { finish, contours, opacity, isPrimary, surfaceIndex, preset, theme } = params;
  const isDark = theme.mode === "dark";
  const isGlass = finish === "glass";
  const usesAlpha = opacity < 0.995;
  const polygonOffsetFactor = isPrimary ? 1.5 : 0.4 - surfaceIndex * 0.5;
  const polygonOffsetUnits = isPrimary ? 2 : -surfaceIndex * 2;

  const material = isGlass
    ? new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      metalness: 0.0,
      roughness: 0.032,
      transmission: 0.96,
      ior: 1.52,
      thickness: 0.58,
      dispersion: 2.2,
      attenuationDistance: isDark ? 1.55 : 1.35,
      attenuationColor: new THREE.Color(0xeef8ff),
      specularIntensity: 1.0,
      specularColor: new THREE.Color(0xffffff),
      envMapIntensity: isDark ? 1.55 : 1.25,
      side: THREE.DoubleSide,
      transparent: usesAlpha,
      opacity,
      depthWrite: !usesAlpha,
      polygonOffset: true,
      polygonOffsetFactor,
      polygonOffsetUnits,
    })
    : new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      vertexColors: true,
      metalness: 0.0,
      roughness: 0.25,
      transmission: 0.90,
      ior: 1.36,
      thickness: 1.15,
      dispersion: 0.22,
      attenuationDistance: isDark ? 0.95 : 0.72,
      attenuationColor: new THREE.Color(0xffffff),
      specularIntensity: 0.62,
      specularColor: new THREE.Color(0xffffff),
      clearcoat: 1.0,
      clearcoatRoughness: 0.032,
      sheen: 0.20,
      sheenRoughness: 0.52,
      sheenColor: new THREE.Color(isDark ? "#e2e8f0" : "#ffffff"),
      envMapIntensity: isDark ? 1.35 : 1.08,
      side: THREE.DoubleSide,
      transparent: usesAlpha,
      opacity,
      depthWrite: !usesAlpha,
      polygonOffset: true,
      polygonOffsetFactor,
      polygonOffsetUnits,
    });

  const cacheKey = `fastviz-pbr-${finish}-${contours ? 1 : 0}-${isDark ? "d" : "l"}`;
  material.customProgramCacheKey = () => cacheKey;

  const contourLinearColor = new THREE.Color(preset.contourColor);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFvContours = { value: contours ? 1.0 : 0.0 };
    shader.uniforms.uFvIsDark = { value: isDark ? 1.0 : 0.0 };
    shader.uniforms.uFvContourColor = { value: contourLinearColor };

    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aHeight;\nvarying float vFvHeight;",
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvFvHeight = aHeight;",
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uFvContours;
uniform float uFvIsDark;
uniform vec3 uFvContourColor;
varying float vFvHeight;
${CONTOUR_HELPER_GLSL}`,
      )
      .replace(
        "#include <color_fragment>",
        isGlass
          ? `vec3 fvLinearColor = vec3(1.0);
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  fvLinearColor = pow(clamp(vColor.rgb, 0.001, 1.0), vec3(2.2));
  // Crystal-clear glass interior (prevents dyed-plastic look); color lives primarily in Beer-Lambert attenuation
  vec3 fvGlassBase = mix(vec3(0.96, 0.985, 1.0), fvLinearColor, uFvIsDark > 0.5 ? 0.34 : 0.24);
  diffuseColor.rgb *= fvGlassBase;
#endif`
          : `vec3 fvLinearColor = vec3(1.0);
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  fvLinearColor = pow(clamp(vColor.rgb, 0.001, 1.0), vec3(2.2));
  // Lush colloidal gel transmission core; per-fragment attenuationColor deepens edges naturally
  vec3 fvGelBase = mix(vec3(0.98), fvLinearColor, uFvIsDark > 0.5 ? 0.52 : 0.42);
  diffuseColor.rgb *= fvGelBase;
#endif`,
      )
      .replace(
        "#include <transmission_fragment>",
        isGlass
          ? `#ifdef USE_TRANSMISSION
  material.transmission = transmission;
  material.transmissionAlpha = 1.0;
  vec3 pos = vWorldPosition;
  vec3 v = normalize( cameraPosition - pos );
  vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
  float fvNdotV = clamp(abs(dot(n, v)), 0.0, 1.0);
  float fvRim = pow(1.0 - fvNdotV, 2.2);
  material.thickness = thickness * mix(0.45, 1.85, fvRim);
  material.attenuationDistance = attenuationDistance;
  material.attenuationColor = clamp(mix(vec3(0.86, 0.95, 0.98), fvLinearColor, 0.72), vec3(0.06), vec3(0.99));
  vec4 transmitted = getIBLVolumeRefraction(
    n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90,
    pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
    material.attenuationColor, material.attenuationDistance );
  material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
  totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );
  if (uFvIsDark > 0.5) {
    totalDiffuse += fvLinearColor * (0.04 + 0.13 * fvRim);
  }
#endif`
          : `#ifdef USE_TRANSMISSION
  material.transmission = transmission;
  material.transmissionAlpha = 1.0;
  vec3 pos = vWorldPosition;
  vec3 v = normalize( cameraPosition - pos );
  vec3 n = transformNormalByInverseViewMatrix( normal, viewMatrix );
  float fvNdotV = clamp(abs(dot(n, v)), 0.0, 1.0);
  float fvRim = pow(1.0 - fvNdotV, 1.65);
  material.thickness = thickness * mix(0.68, 1.95, fvRim);
  material.attenuationDistance = attenuationDistance;
  material.attenuationColor = clamp(pow(fvLinearColor, vec3(0.88)), vec3(0.04), vec3(0.98));
  vec4 transmitted = getIBLVolumeRefraction(
    n, v, material.roughness, material.diffuseContribution, material.specularColorBlended, material.specularF90,
    pos, modelMatrix, viewMatrix, projectionMatrix, material.dispersion, material.ior, material.thickness,
    material.attenuationColor, material.attenuationDistance );
  material.transmissionAlpha = mix( material.transmissionAlpha, transmitted.a, material.transmission );
  totalDiffuse = mix( totalDiffuse, transmitted.rgb, material.transmission );

  // Orbit-invariant backlit volumetric subsurface scattering (SSS) for juicy inner gel glow
  vec3 fvBackDir = normalize(-v * 0.72 + vec3(0.24, 0.34, 0.58));
  vec3 fvSssDir = normalize(fvBackDir + n * 0.46);
  float fvBackSSS = pow(clamp(dot(v, -fvSssDir), 0.0, 1.0), 2.8);
  vec3 fvTopLight = normalize(vec3(0.35, -0.35, 0.86));
  float fvWrap = clamp((dot(n, fvTopLight) + 0.60) / 1.60, 0.0, 1.0);
  vec3 fvSyrup = pow(fvLinearColor, vec3(0.80)) * 1.15;
  float fvScatter = fvBackSSS * 0.62 + (1.0 - fvRim) * 0.20 * fvWrap + fvRim * 0.16;
  totalDiffuse += fvSyrup * fvScatter * (uFvIsDark > 0.5 ? 0.50 : 0.22);
#endif`,
      )
      .replace(
        "#include <opaque_fragment>",
        isGlass
          ? `if (uFvContours > 0.5) {
  float fvCm = computeContourMask(vFvHeight, 12.0);
  if (fvCm > 0.001) {
    float fvEtch = uFvIsDark > 0.5 ? 0.52 : 0.44;
    vec3 fvEtchCol = uFvIsDark > 0.5
      ? mix(fvLinearColor, vec3(0.95, 0.99, 1.0), 0.62)
      : mix(fvLinearColor * 0.24, uFvContourColor, 0.55);
    outgoingLight = mix(outgoingLight, fvEtchCol, fvCm * fvEtch);
  }
}
#include <opaque_fragment>`
          : `if (uFvContours > 0.5) {
  float fvCm = computeContourMask(vFvHeight, 12.0);
  if (fvCm > 0.001) {
    float fvThread = uFvIsDark > 0.5 ? 0.36 : 0.30;
    vec3 fvThreadCol = uFvIsDark > 0.5
      ? mix(fvLinearColor * 1.25, vec3(0.98, 0.99, 1.0), 0.45)
      : mix(fvLinearColor * 0.32, uFvContourColor, 0.35);
    outgoingLight = mix(outgoingLight, fvThreadCol, fvCm * fvThread);
  }
}
#include <opaque_fragment>`,
      );
  };

  return {
    material,
    dispose: () => material.dispose(),
  };
}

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
uniform float uCaustic;

varying vec3 vColor;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  float cm = computeContourMask(vHeight, 10.0);
  // Airy crisp color-coded contour rings on the floor grid, with softer colored caustic tint for jelly/glass
  float baseAlpha = uIsDark > 0.5
    ? mix(0.065, 0.13, uCaustic)
    : mix(0.045, 0.10, uCaustic);
  float lineAlpha = uIsDark > 0.5
    ? mix(0.76, 0.60, uCaustic)
    : mix(0.74, 0.56, uCaustic);
  vec3 tintBase = mix(vColor, min(vec3(1.0), pow(max(vColor, vec3(0.02)), vec3(0.82)) * 1.10), uCaustic * 0.65);
  vec3 lineColor = uIsDark > 0.5 ? min(vec3(1.0), tintBase * 1.18 + 0.06) : tintBase * 0.76;
  vec3 outColor = mix(tintBase, lineColor, cm);
  float alpha = clamp(baseAlpha + cm * lineAlpha, 0.0, 0.82);
  gl_FragColor = vec4(clamp(outColor, 0.0, 1.0), alpha);
}
`;

const FLOOR_PROJECTION_OPAQUE_FRAGMENT = `
uniform float uIsDark;
uniform float uCaustic;
uniform vec3 uBgColor;

varying vec3 vColor;
varying float vHeight;
${CONTOUR_HELPER_GLSL}

void main() {
  float cm = computeContourMask(vHeight, 10.0);
  float baseAlpha = uIsDark > 0.5
    ? mix(0.065, 0.13, uCaustic)
    : mix(0.045, 0.10, uCaustic);
  float lineAlpha = uIsDark > 0.5
    ? mix(0.76, 0.62, uCaustic)
    : mix(0.74, 0.58, uCaustic);
  vec3 tintBase = mix(vColor, min(vec3(1.0), pow(max(vColor, vec3(0.02)), vec3(0.82)) * 1.10), uCaustic * 0.65);
  vec3 lineColor = uIsDark > 0.5 ? min(vec3(1.0), tintBase * 1.18 + 0.06) : tintBase * 0.76;
  vec3 srgbColor = clamp(mix(tintBase, lineColor, cm), 0.0, 1.0);
  float alpha = clamp(baseAlpha + cm * lineAlpha, 0.0, 0.82);
  // Output in Linear-sRGB so both transmissionRenderTarget (Linear) and main pass (ACES -> sRGB) stay seamless
  vec3 linearColor = pow(srgbColor, vec3(2.2));
  vec3 outLinear = mix(uBgColor, linearColor, alpha);
  gl_FragColor = vec4(outLinear, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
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
  if (isPhysicalTransmissiveFinish(finish)) {
    return createPhysicalSurfaceMaterial(THREE, params);
  }

  const isDark = theme.mode === "dark";
  const isSheerFinish = finish === "holo";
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
  finish: Plot3DFinish = "standard",
): ManagedMaterial {
  const isDark = theme.mode === "dark";
  const opaqueForTransmission = isPhysicalTransmissiveFinish(finish);
  const caustic = finish === "jelly" ? 1.0 : (finish === "glass" ? 0.45 : 0.0);
  const uniforms: Record<string, { value: unknown }> = {
    uIsDark: { value: isDark ? 1.0 : 0.0 },
    uCaustic: { value: caustic },
  };
  if (opaqueForTransmission) {
    // THREE.Color stores linear-sRGB internally, matching FLOOR_PROJECTION_OPAQUE_FRAGMENT
    const bgLinear = new THREE.Color(theme.backgroundColor);
    uniforms.uBgColor = { value: new THREE.Vector3(bgLinear.r, bgLinear.g, bgLinear.b) };
  }
  const material = new THREE.ShaderMaterial({
    vertexShader: FLOOR_PROJECTION_VERTEX,
    fragmentShader: opaqueForTransmission ? FLOOR_PROJECTION_OPAQUE_FRAGMENT : FLOOR_PROJECTION_FRAGMENT,
    uniforms,
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: !opaqueForTransmission,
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
