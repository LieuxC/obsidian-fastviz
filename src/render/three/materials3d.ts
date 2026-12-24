import type { Diagnostics } from "../../core/runtime/diagnostics";
import type { Plot3DFinish, ThemeInfo } from "../../core/types";
import { DATA_CONTOUR_DIVISIONS, type PlotStylePreset } from "../styles";

import type { Material, ShaderMaterial, Texture, ThreeNamespace, Vector2, Vector3 } from "./threeSubset";

export interface SurfaceMaterialParams {
  finish: Plot3DFinish;
  contours: boolean;
  holoDecorRings?: boolean;
  opacity: number;
  isPrimary: boolean;
  surfaceIndex: number;
  preset: PlotStylePreset;
  theme: ThemeInfo;
  doc: Document;
  diagnostics?: Diagnostics;
}

export interface ManagedMaterial {
  material: Material;
  dispose: (diagnostics?: Diagnostics) => void;
}

const SURFACE_VERTEX_SHADER = "attribute float aHeight;varying vec3 vColor;varying vec3 vNormalView;varying vec3 vViewPos;varying float vHeight;void main(){vColor=color;vHeight=aHeight;vec3 n=normalMatrix*normal;float l=length(n);vNormalView=l>1e-6?(n/l):vec3(0.,0.,1.);vec4 m=modelViewMatrix*vec4(position,1.);vViewPos=m.xyz;gl_Position=projectionMatrix*m;}";

function glslSrgb(): string {
  return "vec3 fvSrgbToLinear(vec3 c){vec3 s=clamp(c,0.,1.);return mix(s/12.92,pow((s+.055)/1.055,vec3(2.4)),step(vec3(.04045),s));}\nvec3 fvLinearToSrgb(vec3 c){vec3 l=clamp(c,0.,1.);return mix(l*12.92,1.055*pow(l,vec3(1./2.4))-.055,step(vec3(.0031308),l));}\n";
}

function glslContour(): string {
  return "float computeContourMask(float h,float lv){float s=h*lv;if(step(.5,s)*step(s,lv-.5)<=.5)return 0.;float rf=fwidth(s);float v=smoothstep(.0018,.014,rf)*(1.-smoothstep(.34,.72,rf));if(v<=.001)return 0.;float fw=clamp(rf,.0018,.34);float mn=1.-smoothstep(0.,fw*1.12,abs(fract(s-.5)-.5));float ms=h*(lv/3.);float mf=clamp(fwidth(ms),.0006,.34);float mj=1.-smoothstep(0.,mf*1.52,abs(fract(ms-.5)-.5));return max(mn*.44,mj*.90)*v;}\n";
}

function makeSurfaceFrag(uniforms: string, body: string, needSrgb = false): string {
  return `${uniforms}varying vec3 vColor;varying vec3 vNormalView;varying vec3 vViewPos;varying float vHeight;\n`
    + (needSrgb ? glslSrgb() : "")
    + glslContour()
    + `void main(){vec3 rn=gl_FrontFacing?vNormalView:-vNormalView;vec3 N=length(rn)>1e-6?normalize(rn):vec3(0.,0.,1.);vec3 V=normalize(-vViewPos);${body}}`;
}

const STANDARD_FRAGMENT = makeSurfaceFrag(
  "uniform float uOpacity;uniform float uShininess;uniform vec3 uSpecular;uniform vec3 uContourColor;uniform float uContours;uniform float uIsDark;",
  "vec3 L1=normalize(vec3(.55,.95,1.15));vec3 L2=normalize(vec3(-.80,-.60,.40));vec3 amb=mix(vec3(.32,.37,.44),vec3(.96,.98,1.),.5*N.y+.5)*.58;float d1=max(dot(N,L1),0.)*.56;float d2=max(dot(N,L2),0.)*.20;float sp=pow(max(dot(N,normalize(L1+V)),0.),max(uShininess,4.));vec3 oc=fvLinearToSrgb(fvSrgbToLinear(vColor)*(amb+d1+d2)+fvSrgbToLinear(uSpecular)*sp*.65);if(uContours>.5){oc=mix(oc,uContourColor,computeContourMask(vHeight,12.0)*(uIsDark>.5?.42:.34));}gl_FragColor=vec4(clamp(oc,0.,1.),uOpacity);",
  true,
);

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

  const baseOpts = {
    color: 0xffffff,
    vertexColors: true,
    metalness: 0.0,
    specularColor: new THREE.Color(0xffffff),
    side: THREE.DoubleSide,
    transparent: usesAlpha,
    opacity,
    depthWrite: !usesAlpha,
    polygonOffset: true,
    polygonOffsetFactor,
    polygonOffsetUnits,
  };
  const material = new THREE.MeshPhysicalMaterial(isGlass
    ? {
      ...baseOpts,
      roughness: 0.065,
      transmission: 0.94,
      ior: 1.52,
      thickness: 0.62,
      dispersion: 1.8,
      attenuationDistance: isDark ? 1.25 : 1.05,
      attenuationColor: new THREE.Color(0xeef8ff),
      specularIntensity: isDark ? 0.72 : 0.92,
      envMapIntensity: isDark ? 0.98 : 1.05,
    }
    : {
      ...baseOpts,
      roughness: 0.36,
      transmission: 0.62,
      ior: 1.36,
      thickness: 1.45,
      dispersion: 0.14,
      attenuationDistance: isDark ? 0.50 : 0.45,
      attenuationColor: new THREE.Color(0xffffff),
      specularIntensity: 0.36,
      clearcoat: 0.42,
      clearcoatRoughness: 0.22,
      sheen: 0.24,
      sheenRoughness: 0.62,
      sheenColor: new THREE.Color(isDark ? "#cbd5e1" : "#ffffff"),
      envMapIntensity: isDark ? 0.55 : 0.65,
    });

  const cacheKey = `fastviz-pbr-${finish}-${contours ? 1 : 0}-${isDark ? "d" : "l"}`;
  material.customProgramCacheKey = () => cacheKey;

  const contourLinearColor = new THREE.Color(preset.contourColor);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFvContours = { value: contours ? 1.0 : 0.0 };
    shader.uniforms.uFvIsDark = { value: isDark ? 1.0 : 0.0 };
    shader.uniforms.uFvContourColor = { value: contourLinearColor };

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aHeight;varying float vFvHeight;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFvHeight = aHeight;");

    const trHead = "#ifdef USE_TRANSMISSION\nmaterial.transmission=transmission;material.transmissionAlpha=1.;vec3 pos=vWorldPosition;vec3 v=normalize(cameraPosition-pos);vec3 n=transformNormalByInverseViewMatrix(normal,viewMatrix);float fvNdotV=clamp(abs(dot(n,v)),0.,1.);";
    const trCall = "vec4 transmitted=getIBLVolumeRefraction(n,v,material.roughness,material.diffuseContribution,material.specularColorBlended,material.specularF90,pos,modelMatrix,viewMatrix,projectionMatrix,material.dispersion,material.ior,material.thickness,material.attenuationColor,material.attenuationDistance);material.transmissionAlpha=mix(material.transmissionAlpha,transmitted.a,material.transmission);totalDiffuse=mix(totalDiffuse,transmitted.rgb,material.transmission);";

    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uFvContours;uniform float uFvIsDark;uniform vec3 uFvContourColor;varying float vFvHeight;\n" + glslSrgb() + glslContour(),
      )
      .replace(
        "#include <color_fragment>",
        "vec3 fvLinearColor=vec3(1.);\n#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\nfvLinearColor = fvSrgbToLinear(vColor.rgb);\ndiffuseColor.rgb*="
        + (isGlass
          ? "mix(vec3(.95,.98,1.),fvLinearColor,uFvIsDark>.5?.40:.32);"
          : "mix(vec3(.88),fvLinearColor,uFvIsDark>.5?.92:.86);")
        + "\n#endif",
      )
      .replace(
        "#include <transmission_fragment>",
        trHead + (isGlass
          ? "float fvRim=pow(1.-fvNdotV,2.2);material.thickness=thickness*mix(.48,1.95,fvRim);material.attenuationDistance=attenuationDistance;material.attenuationColor=clamp(mix(vec3(.84,.94,.98),fvLinearColor,uFvIsDark>.5?.78:.82),vec3(.06),vec3(.98));"
            + trCall
            + "if(uFvIsDark>.5){totalDiffuse+=fvLinearColor*(.06+.14*fvRim);}else{totalDiffuse=mix(totalDiffuse,fvLinearColor*.32,fvRim*.42);}\n#endif"
          : "float fvRim=pow(1.-fvNdotV,1.7);material.thickness=thickness*mix(.78,2.10,fvRim);material.attenuationDistance=attenuationDistance;material.attenuationColor=clamp(pow(fvLinearColor,vec3(1.22)),vec3(.02),vec3(.94));"
            + trCall
            + "vec3 fvBackDir=normalize(-v*.72+vec3(.24,.34,.58));vec3 fvSssDir=normalize(fvBackDir+n*.46);float fvBackSSS=pow(clamp(dot(v,-fvSssDir),0.,1.),2.8);float fvWrap=clamp((dot(n,normalize(vec3(.35,-.35,.86)))+.60)/1.60,0.,1.);totalDiffuse+=pow(fvLinearColor,vec3(.92))*1.04*(fvBackSSS*.44+(1.-fvRim)*.28*fvWrap+fvRim*.14)*(uFvIsDark>.5?.42:.26);\n#endif"),
      )
      .replace(
        "#include <opaque_fragment>",
        "if(uFvContours>.5){float fvCm=computeContourMask(vFvHeight,12.0);if(fvCm>.001){outgoingLight=mix(outgoingLight,"
        + (isGlass
          ? "uFvIsDark>.5?mix(fvLinearColor,vec3(.95,.99,1.),.62):mix(fvLinearColor*.24,uFvContourColor,.55),fvCm*(uFvIsDark>.5?.52:.44)"
          : "uFvIsDark>.5?mix(fvLinearColor*1.2,vec3(.98,.99,1.),.42):mix(fvLinearColor*.32,uFvContourColor,.35),fvCm*(uFvIsDark>.5?.36:.30)")
        + ");}}\n#include <opaque_fragment>",
      );
  };

  return {
    material,
    dispose: () => material.dispose(),
  };
}

const CLAY_FRAGMENT = makeSurfaceFrag(
  "uniform sampler2D uMatcap;uniform float uOpacity;uniform float uContours;uniform vec3 uContourColor;uniform float uIsDark;",
  "vec3 mc=texture2D(uMatcap,clamp(N.xy*.48+.5,.01,.99)).rgb;float lum=dot(vColor,vec3(.299,.587,.114));vec3 pb=mix(vColor,vec3(lum)*vec3(1.03,1.01,.97),.28);vec3 oc=pb*mc*1.12*mix(.91,1.03,pow(clamp(abs(dot(N,V)),0.,1.),.55));if(uContours>.5){oc=mix(oc,uContourColor,computeContourMask(vHeight,12.0)*(uIsDark>.5?.36:.32));}gl_FragColor=vec4(clamp(oc,0.,1.),uOpacity);",
);

const EDITORIAL_FRAGMENT = makeSurfaceFrag(
  "uniform float uOpacity;uniform float uContours;uniform vec3 uInkColor;uniform float uIsDark;",
  "float nl=dot(N,normalize(vec3(.45,.85,1.)))*.5+.5;float d=uIsDark>.5?1.:0.;vec3 cb=d>.5?vec3(.20,.30,.46):vec3(.22,.34,.52);vec3 wb=d>.5?vec3(.94,.88,.76):vec3(.93,.88,.77);vec3 oc=mix(mix(cb,vColor*.82,.60),mix(wb,min(vec3(1.),vColor*1.06),.58),smoothstep(.06,.94,nl));oc=mix(oc,uInkColor,smoothstep(.24,.06,clamp(abs(dot(N,V)),0.,1.))*(d>.5?.60:.66));if(uContours>.5){oc=mix(oc,uInkColor,computeContourMask(vHeight,12.0)*(d>.5?.46:.40));}gl_FragColor=vec4(clamp(oc,0.,1.),uOpacity);",
);

const HOLO_FRAGMENT = makeSurfaceFrag(
  "uniform float uOpacity;uniform float uContours;uniform float uDecorRings;uniform vec3 uAccent;uniform float uIsDark;",
  "float fr=gl_FrontFacing?1.:0.;float nv=clamp(abs(dot(N,V)),0.,1.);float fres=pow(1.-nv,2.2);float cm=uContours>.5?computeContourMask(vHeight,12.0):(uDecorRings>.5?computeContourMask(vHeight,14.0):0.);float rs=uContours>.5?.82:(uDecorRings>.5?.30:0.);vec3 oc;float al;if(uIsDark>.5){vec3 bd=mix(vec3(.05,.12,.22),vColor,.66)*mix(.78,1.,fr)*(.78+.22*nv);vec3 gl=min(vec3(1.),mix(vColor,uAccent,.42)*1.24+.08);oc=mix(mix(bd,gl,clamp(fres*.82,0.,.84)),gl,cm*rs);al=clamp(uOpacity*mix(.24,.36,fr)+fres*.50+cm*rs*.40,.18,.88);}else{vec3 bd=mix(vec3(.86,.94,.99),vColor,.76)*mix(.86,1.,fr);oc=mix(mix(bd,mix(vColor*.48,uAccent*.72,.44),clamp(fres*.74,0.,.78)),mix(vColor*.42,uAccent*.75,.50),cm*rs);al=clamp(uOpacity*mix(.22,.32,fr)+fres*.46+cm*rs*.36,.16,.84);}gl_FragColor=vec4(clamp(oc,0.,1.),al);",
);

const FLOOR_PROJECTION_VERTEX = "attribute float aHeight;varying vec3 vColor;varying float vHeight;void main(){vColor=color;vHeight=aHeight;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}";

function makeFloorFragment(opaque: boolean, isMesh = false): string {
  const core = isMesh
    ? "float d=uIsDark>.5?1.:0.;float ba=mix(mix(.026,.052,uCaustic),mix(.038,.068,uCaustic),d);vec3 sc=clamp(mix(vColor,min(vec3(1.),pow(max(vColor,vec3(.02)),vec3(.84))*1.08),uCaustic*.55),0.,1.);float al=clamp(ba,0.,.18);"
    : `float cm=computeContourMask(vHeight,${DATA_CONTOUR_DIVISIONS}.0);float d=uIsDark>.5?1.:0.;float ba=mix(mix(.045,.10,uCaustic),mix(.065,.13,uCaustic),d);float la=mix(mix(.74,.58,uCaustic),mix(.76,.62,uCaustic),d);vec3 tb=mix(vColor,min(vec3(1.),pow(max(vColor,vec3(.02)),vec3(.82))*1.10),uCaustic*.65);vec3 lc=d>.5?min(vec3(1.),tb*1.18+.06):tb*.76;vec3 sc=clamp(mix(tb,lc,cm),0.,1.);float al=clamp(ba+cm*la,0.,.82);`;
  const helper = isMesh ? "" : glslContour();
  if (!opaque) {
    return "uniform float uIsDark;uniform float uCaustic;varying vec3 vColor;varying float vHeight;\n" + helper + `void main(){${core}gl_FragColor=vec4(sc,al);}`;
  }
  return "uniform float uIsDark;uniform float uCaustic;uniform vec3 uBgColor;varying vec3 vColor;varying float vHeight;\n" + glslSrgb() + helper + `void main(){${core}gl_FragColor=vec4(mix(uBgColor,fvSrgbToLinear(sc),al),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`;
}

export function colorToSrgbVec3(
  THREE: ThreeNamespace,
  input: string | number,
): Vector3 {
  const color = new THREE.Color(input);
  const rgb = { r: 0, g: 0, b: 0 };
  color.getRGB(rgb, THREE.SRGBColorSpace);
  return new THREE.Vector3(rgb.r, rgb.g, rgb.b);
}

function createClayMatcapTexture(
  THREE: ThreeNamespace,
  _doc: Document,
  isDark: boolean,
  diagnostics?: Diagnostics,
): Texture {
  const size = 256;
  const canvas = createEl("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;

  if (ctx !== null) {
    // Base warm studio sphere gradient
    ctx.fillStyle = isDark ? "#334155" : "#475569";
    ctx.fillRect(0, 0, size, size);

    const baseGrad = ctx.createRadialGradient(size * 0.38, size * 0.32, size * 0.04, size * 0.5, size * 0.5, size * 0.52);
    const stops: Array<[number, string]> = isDark
      ? [[0, "#f8fafc"], [0.28, "#dbe4ee"], [0.62, "#8b9bb0"], [0.88, "#475569"], [1, "#334155"]]
      : [[0, "#fffdf9"], [0.26, "#f1ece3"], [0.60, "#b8c0cc"], [0.86, "#64748b"], [1, "#475569"]];
    for (const [o, c] of stops) baseGrad.addColorStop(o, c);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    const bounceGrad = ctx.createRadialGradient(size * 0.74, size * 0.76, size * 0.02, size * 0.70, size * 0.72, size * 0.38);
    bounceGrad.addColorStop(0, isDark ? "rgba(186,230,253,0.24)" : "rgba(224,242,254,0.30)");
    bounceGrad.addColorStop(1, "rgba(224,242,254,0)");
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
  // S7.4c: opaque surfaces write depth; transparent surfaces disable depthWrite to prevent inter-surface cutout holes
  const depthWrite = !isTranslucent;
  const polygonOffsetFactor = isPrimary ? 1.5 : 0.4 - surfaceIndex * 0.5;
  const polygonOffsetUnits = isPrimary ? 2 : -surfaceIndex * 2;

  let matcapTexture: Texture | null = null;
  let fragmentShader: string;
  const uniforms: Record<string, { value: unknown }> = {
    uOpacity: { value: opacity },
    uIsDark: { value: isDark ? 1.0 : 0.0 },
    uContourColor: { value: colorToSrgbVec3(THREE, preset.contourColor) },
    uContours: { value: contours ? 1.0 : 0.0 },
  };

  if (finish === "standard") {
    fragmentShader = STANDARD_FRAGMENT;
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
    uniforms.uDecorRings = { value: (params.holoDecorRings ?? !contours) ? 1.0 : 0.0 };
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

const THICK_LINE_VERTEX = "attribute vec3 aOther;attribute float aSide;uniform vec2 uResolution;uniform float uLineWidth;varying float vSide;void main(){float sgn=sign(aSide);vSide=sgn;vec4 m0=modelViewMatrix*vec4(position,1.);vec4 m1=modelViewMatrix*vec4(aOther,1.);float nz=-.02;if(m0.z>nz&&m1.z>nz){gl_Position=vec4(2.,2.,2.,1.);return;}if(m0.z>nz){m0=mix(m0,m1,clamp((nz-m0.z)/(m1.z-m0.z),0.,1.));}else if(m1.z>nz){m1=mix(m1,m0,clamp((nz-m1.z)/(m0.z-m1.z),0.,1.));}vec4 c0=projectionMatrix*m0;vec4 c1=projectionMatrix*m1;vec2 d=((c1.xy/c1.w)-(c0.xy/c0.w))*uResolution*.5;float l=length(d);vec2 dir=l>1e-4?(d/l):vec2(1.,0.);float ef=abs(aSide)>1.5?-1.:1.;c0.xy+=vec2(-dir.y,dir.x)*(sgn*ef)*(max(uLineWidth,.5)*.5+.4)*(2./max(uResolution,vec2(1.)))*c0.w;gl_Position=c0;}";

const THICK_LINE_FRAGMENT = "uniform vec3 uColor;uniform float uOpacity;uniform float uLineWidth;varying float vSide;void main(){float hp=max(uLineWidth,.5)*.5+.4;float cov=min(1.,uLineWidth)*(1.-smoothstep(max(0.,hp-.9),hp,abs(vSide)*hp));if(cov<=.01)discard;gl_FragColor=vec4(uColor,uOpacity*cov);}";

export function createThickLineMaterial(
  THREE: ThreeNamespace,
  color: string,
  lineWidthCss: number,
  opacity = 0.96,
  resolution: [number, number] = [448, 270],
): ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader: THICK_LINE_VERTEX,
    fragmentShader: THICK_LINE_FRAGMENT,
    uniforms: {
      uColor: { value: colorToSrgbVec3(THREE, color) },
      uOpacity: { value: opacity },
      uLineWidth: { value: Math.max(0.5, Math.min(6, lineWidthCss)) },
      uResolution: { value: new THREE.Vector2(resolution[0], resolution[1]) },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  });
  return mat;
}

export function setThickLineResolution(material: ShaderMaterial, widthCss: number, heightCss: number): void {
  const res = material.uniforms.uResolution?.value as Vector2 | undefined;
  if (res !== undefined) res.set(Math.max(1, widthCss), Math.max(1, heightCss));
}

export function createFloorProjectionMaterial(
  THREE: ThreeNamespace,
  _preset: PlotStylePreset,
  theme: ThemeInfo,
  finish: Plot3DFinish = "standard",
  isMesh = false,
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
    fragmentShader: makeFloorFragment(opaqueForTransmission, isMesh),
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
