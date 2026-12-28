// js/textures.js
// Runtime Canvas 2D procedural PBR texture & weathering map generator (map / bumpMap / roughnessMap)
// Minimum 512x512 for props/bricks, 1024x1024 for ground/road surfaces.

(function (global) {
  'use strict';

  const OK = global.OKLCH;

  // Deterministic tileable 2D value noise & FBM
  const HASH_SIZE = 256;
  const HASH_TABLE = new Float32Array(HASH_SIZE * HASH_SIZE);
  (function initHash() {
    let s = 0x9e3779b9;
    for (let i = 0; i < HASH_TABLE.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      HASH_TABLE[i] = ((s >>> 0) % 65536) / 65536;
    }
  })();

  function tileNoise(u, v, freq, seedOff) {
    const p = Math.max(1, freq | 0);
    const x = u * p + (seedOff || 0) * 17.0;
    const y = v * p + (seedOff || 0) * 31.0;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf);
    const sy = yf * yf * (3 - 2 * yf);

    const x0 = ((xi % p) + p) % p & 255;
    const x1 = (((xi + 1) % p) + p) % p & 255;
    const y0 = ((yi % p) + p) % p & 255;
    const y1 = (((yi + 1) % p) + p) % p & 255;

    const n00 = HASH_TABLE[(y0 << 8) + x0];
    const n10 = HASH_TABLE[(y0 << 8) + x1];
    const n01 = HASH_TABLE[(y1 << 8) + x0];
    const n11 = HASH_TABLE[(y1 << 8) + x1];

    const nx0 = n00 + (n10 - n00) * sx;
    const nx1 = n01 + (n11 - n01) * sx;
    return nx0 + (nx1 - nx0) * sy;
  }

  function fbmTile(u, v, baseFreq, octaves, seed) {
    let sum = 0;
    let amp = 0.5;
    let norm = 0;
    let freq = baseFreq;
    for (let o = 0; o < octaves; o++) {
      sum += amp * tileNoise(u, v, freq, seed + o * 7);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  // Builds linked { map, bumpMap, roughnessMap } CanvasTextures from a single procedural synthesis pass
  function synthesizePBRTriplet(width, height, repeatX, repeatY, evalPixel) {
    const cMap = document.createElement('canvas');
    const cBump = document.createElement('canvas');
    const cRough = document.createElement('canvas');
    cMap.width = cBump.width = cRough.width = width;
    cMap.height = cBump.height = cRough.height = height;

    const ctxMap = cMap.getContext('2d');
    const ctxBump = cBump.getContext('2d');
    const ctxRough = cRough.getContext('2d');

    const imgMap = ctxMap.createImageData(width, height);
    const imgBump = ctxBump.createImageData(width, height);
    const imgRough = ctxRough.createImageData(width, height);

    const dMap = imgMap.data;
    const dBump = imgBump.data;
    const dRough = imgRough.data;

    const out = [0, 0, 0, 0.5, 0.8];
    const invW = 1 / width;
    const invH = 1 / height;

    for (let y = 0; y < height; y++) {
      const v = y * invH;
      const rowOff = y * width;
      for (let x = 0; x < width; x++) {
        const u = x * invW;
        evalPixel(u, v, out);
        const idx = (rowOff + x) << 2;

        dMap[idx]     = out[0];
        dMap[idx + 1] = out[1];
        dMap[idx + 2] = out[2];
        dMap[idx + 3] = 255;

        const bVal = Math.round(clamp01(out[3]) * 255);
        dBump[idx] = dBump[idx + 1] = dBump[idx + 2] = bVal;
        dBump[idx + 3] = 255;

        const rVal = Math.round(clamp01(out[4]) * 255);
        dRough[idx] = dRough[idx + 1] = dRough[idx + 2] = rVal;
        dRough[idx + 3] = 255;
      }
    }

    ctxMap.putImageData(imgMap, 0, 0);
    ctxBump.putImageData(imgBump, 0, 0);
    ctxRough.putImageData(imgRough, 0, 0);

    function wrapTex(canvas, isSRGB) {
      const tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = 4;
      if (isSRGB) {
        tex.encoding = THREE.sRGBEncoding;
      }
      tex.needsUpdate = true;
      return tex;
    }

    return {
      map: wrapTex(cMap, true),
      bumpMap: wrapTex(cBump, false),
      roughnessMap: wrapTex(cRough, false)
    };
  }

  // 1. Road Stone (1024x1024): Weathered street stone with edge abrasion, damp crevice grime, moss flecks & roughness variation
  function createRoadStoneTextures() {
    const base = OK.PALETTE.roadStone;
    return synthesizePBRTriplet(1024, 1024, 1, 1, function (u, v, out) {
      const macro = fbmTile(u, v, 6, 4, 1);
      const micro = fbmTile(u, v, 32, 3, 11);
      const pit = tileNoise(u, v, 64, 23);

      const crevice = pit < 0.24 ? (0.24 - pit) * 3.2 : 0;
      const wornCrown = macro > 0.58 ? (macro - 0.58) * 1.6 : 0;
      const mossHint = macro < 0.34 && micro > 0.55 ? 0.35 : 0;

      const L = clamp01(base[0] + (macro - 0.5) * 0.14 + (micro - 0.5) * 0.07 + wornCrown * 0.08 - crevice * 0.18);
      const C = clamp01(base[1] + mossHint * 0.055 + (macro - 0.5) * 0.015);
      const h = mossHint > 0 ? 136 : base[2] + (macro - 0.5) * 22;

      const rgb = OK.toSRGB(L, C, h);
      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.56 + (micro - 0.5) * 0.35 - crevice * 0.45 + wornCrown * 0.18);
      out[4] = clamp01(0.76 - wornCrown * 0.28 + crevice * 0.22 + (micro - 0.5) * 0.16);
    });
  }

  // 2. Grass & Roadside Earth (1024x1024): Lush clover/grass blades blended with dark loam
  function createGrassEarthTextures() {
    const gCol = OK.PALETTE.grassLush;
    const eCol = OK.PALETTE.earthLoam;
    return synthesizePBRTriplet(1024, 1024, 4, 8, function (u, v, out) {
      const patch = fbmTile(u, v, 5, 3, 41);
      const blade = fbmTile(u * 1.6, v * 0.7, 28, 3, 53);
      const fine = tileNoise(u, v, 72, 67);

      const loamMix = patch < 0.32 ? (0.32 - patch) * 2.6 : 0;
      const L = clamp01(
        gCol[0] * (1 - loamMix) + eCol[0] * loamMix + (blade - 0.5) * 0.15 + (fine - 0.5) * 0.06
      );
      const C = clamp01(gCol[1] * (1 - loamMix) + eCol[1] * loamMix + (blade - 0.5) * 0.03);
      const h = gCol[2] * (1 - loamMix) + eCol[2] * loamMix + (patch - 0.5) * 16;

      const rgb = OK.toSRGB(L, C, h);
      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.45 + blade * 0.42 - loamMix * 0.20);
      out[4] = clamp01(0.84 + loamMix * 0.10 - (blade - 0.5) * 0.12);
    });
  }

  // 3..6. Weathered Kiln-Fired Clay Brick (512x512 x 4 variants)
  function createWeatheredBrickTextures(variantName, seedBase) {
    const base = OK.PALETTE[variantName];
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const kilnMottle = fbmTile(u, v, 4, 4, seedBase);
      const grain = fbmTile(u, v, 24, 3, seedBase + 19);
      const pores = tileNoise(u, v, 64, seedBase + 37);
      const grit = tileNoise(u, v, 96, seedBase + 59);

      const pit = pores < 0.19 ? (0.19 - pores) * 3.8 : 0;
      const scuff = kilnMottle > 0.62 && grain > 0.52 ? (kilnMottle - 0.62) * 1.9 : 0;
      const temperSpeck = grit > 0.88 ? 0.10 : 0;

      const L = clamp01(
        base[0] +
        (kilnMottle - 0.5) * 0.16 +
        (grain - 0.5) * 0.08 +
        scuff * 0.11 +
        temperSpeck -
        pit * 0.20
      );
      const C = clamp01(base[1] + (kilnMottle - 0.5) * 0.045 - scuff * 0.035 - pit * 0.03);
      const h = base[2] + (kilnMottle - 0.5) * 14 + (grain - 0.5) * 6;

      const rgb = OK.toSRGB(L, C, h);
      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.58 + (grain - 0.5) * 0.30 + temperSpeck * 1.4 - pit * 0.52);
      out[4] = clamp01(0.82 - scuff * 0.28 + pit * 0.16 + (grain - 0.5) * 0.18);
    });
  }

  // 7. Mortar Sand & Hole Sub-bed (512x512)
  function createMortarSandTextures() {
    const base = OK.PALETTE.mortarSand;
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const ripple = fbmTile(u, v, 8, 3, 101);
      const sand = tileNoise(u, v, 80, 113);
      const darkGrain = sand < 0.22 ? 0.10 : 0;
      const quartz = sand > 0.84 ? 0.09 : 0;

      const L = clamp01(base[0] + (ripple - 0.5) * 0.11 + quartz - darkGrain);
      const C = clamp01(base[1] + (ripple - 0.5) * 0.02);
      const rgb = OK.toSRGB(L, C, base[2]);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.50 + (sand - 0.5) * 0.44 + (ripple - 0.5) * 0.20);
      out[4] = clamp01(0.90 - quartz * 0.30 + darkGrain * 0.08);
    });
  }

  // 8. Wood Timber (512x512)
  function createWoodTimberTextures() {
    const base = OK.PALETTE.woodTimber;
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const warp = fbmTile(u, v, 4, 3, 131) * 0.18;
      const ringWave = Math.sin((v * 14.0 + warp * 18.0) * Math.PI * 2);
      const ring = ringWave * 0.5 + 0.5;
      const fiber = tileNoise(u * 0.3, v * 2.5, 48, 149);
      const nick = tileNoise(u * 2.0, v * 0.5, 36, 163) < 0.08 ? 0.14 : 0;

      const L = clamp01(base[0] + (ring - 0.5) * 0.13 + (fiber - 0.5) * 0.06 - nick);
      const C = clamp01(base[1] + (0.5 - ring) * 0.025);
      const rgb = OK.toSRGB(L, C, base[2] + (ring - 0.5) * 6);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.54 + (ring - 0.5) * 0.24 + (fiber - 0.5) * 0.20 - nick * 2.0);
      out[4] = clamp01(0.64 + (0.5 - ring) * 0.18 + nick * 0.25);
    });
  }

  // 9. Woven Workcloth (512x512)
  function createWovenClothTextures() {
    const cream = OK.PALETTE.clothCream;
    const indigo = OK.PALETTE.clothIndigo;
    return synthesizePBRTriplet(512, 512, 2, 2, function (u, v, out) {
      const warp = Math.sin(u * Math.PI * 96) * 0.5 + 0.5;
      const weft = Math.sin(v * Math.PI * 96) * 0.5 + 0.5;
      const weave = (warp + weft) * 0.5;
      const fold = fbmTile(u, v, 4, 3, 181);
      const isStripe = (v > 0.08 && v < 0.14) || (v > 0.86 && v < 0.92);

      const src = isStripe ? indigo : cream;
      const L = clamp01(src[0] + (weave - 0.5) * 0.09 + (fold - 0.5) * 0.08);
      const C = clamp01(src[1] + (fold - 0.5) * 0.015);
      const rgb = OK.toSRGB(L, C, src[2]);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.45 + weave * 0.38 + (fold - 0.5) * 0.16);
      out[4] = clamp01(0.88 + (0.5 - weave) * 0.10);
    });
  }

  // 10. Forged Iron Metal (512x512)
  function createForgedMetalTextures() {
    const base = OK.PALETTE.forgedIron;
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const dimple = fbmTile(u, v, 12, 3, 211);
      const brush = tileNoise(u * 0.25, v * 2.5, 64, 223);
      const ridge = dimple > 0.58 ? (dimple - 0.58) * 1.8 : 0;

      const L = clamp01(base[0] + (dimple - 0.5) * 0.12 + ridge * 0.14 + (brush - 0.5) * 0.05);
      const rgb = OK.toSRGB(L, base[1], base[2]);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.48 + (dimple - 0.5) * 0.36 + (brush - 0.5) * 0.14);
      out[4] = clamp01(0.42 - ridge * 0.22 + (0.5 - dimple) * 0.26);
    });
  }

  // 11. Warm Brass Metal (512x512)
  function createBrassMetalTextures() {
    const base = OK.PALETTE.warmBrass;
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const patina = fbmTile(u, v, 8, 3, 241);
      const turnLine = Math.sin(v * Math.PI * 64) * 0.5 + 0.5;
      const L = clamp01(base[0] + (patina - 0.5) * 0.12 + (turnLine - 0.5) * 0.05);
      const C = clamp01(base[1] - (0.5 - patina) * 0.03);
      const rgb = OK.toSRGB(L, C, base[2]);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.52 + (turnLine - 0.5) * 0.22 + (patina - 0.5) * 0.18);
      out[4] = clamp01(0.24 + (0.5 - patina) * 0.22);
    });
  }

  // 12. Water Surface (512x512)
  function createWaterSurfaceTextures() {
    const base = OK.PALETTE.canalWater;
    return synthesizePBRTriplet(512, 512, 2, 4, function (u, v, out) {
      const w1 = fbmTile(u, v, 8, 3, 263);
      const w2 = fbmTile(u + 0.37, v + 0.19, 14, 3, 277);
      const caustic = Math.pow(clamp01(1 - Math.abs(w1 - w2) * 3.2), 2.2);

      const L = clamp01(base[0] + (w1 - 0.5) * 0.08 + caustic * 0.18);
      const C = clamp01(base[1] - caustic * 0.03);
      const rgb = OK.toSRGB(L, C, base[2] + (w2 - 0.5) * 10);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.50 + (w1 - w2) * 0.45);
      out[4] = clamp01(0.06 + (1 - caustic) * 0.08);
    });
  }

  // 13. Lantern Glass (512x512)
  function createLanternGlassTextures() {
    const base = OK.PALETTE.lanternGlow;
    return synthesizePBRTriplet(512, 512, 1, 1, function (u, v, out) {
      const seed = tileNoise(u, v, 48, 293);
      const glow = 1 - Math.abs(v - 0.5) * 0.6;
      const bubble = seed > 0.88 ? 0.10 : 0;

      const L = clamp01(base[0] * glow + bubble);
      const rgb = OK.toSRGB(L, base[1], base[2]);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.50 + bubble * 2.2);
      out[4] = clamp01(0.12 + bubble * 0.25);
    });
  }

  // 14. Foliage & Wildflower Leaves (512x512)
  function createFoliageLeafTextures() {
    const deep = OK.PALETTE.foliageDeep;
    const sun = OK.PALETTE.foliageSun;
    return synthesizePBRTriplet(512, 512, 2, 2, function (u, v, out) {
      const dapple = fbmTile(u, v, 8, 3, 311);
      const vein = Math.abs(Math.sin((u + v) * Math.PI * 24));
      const L = clamp01(deep[0] * (1 - dapple) + sun[0] * dapple + vein * 0.04);
      const C = clamp01(deep[1] * (1 - dapple) + sun[1] * dapple);
      const h = deep[2] * (1 - dapple) + sun[2] * dapple;
      const rgb = OK.toSRGB(L, C, h);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.46 + vein * 0.28 + (dapple - 0.5) * 0.20);
      out[4] = clamp01(0.72 - dapple * 0.14);
    });
  }

  // 15. Critter Fur & Feathers (512x512)
  function createCritterCoatTextures() {
    return synthesizePBRTriplet(512, 512, 2, 2, function (u, v, out) {
      const tuft = fbmTile(u * 0.5, v * 2.0, 24, 3, 331);
      const L = clamp01(0.84 + (tuft - 0.5) * 0.12);
      const rgb = OK.toSRGB(L, 0.015, 78);

      out[0] = rgb[0];
      out[1] = rgb[1];
      out[2] = rgb[2];
      out[3] = clamp01(0.48 + (tuft - 0.5) * 0.34);
      out[4] = clamp01(0.72 + (0.5 - tuft) * 0.16);
    });
  }

  function createContactShadowTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createRadialGradient(256, 256, 18, 256, 256, 250);
    grad.addColorStop(0.0, 'rgba(24, 16, 10, 0.56)');
    grad.addColorStop(0.45, 'rgba(28, 19, 12, 0.28)');
    grad.addColorStop(0.78, 'rgba(30, 20, 13, 0.08)');
    grad.addColorStop(1.0, 'rgba(30, 20, 13, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createSkyDomeTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.00, OK.toCSS.apply(null, OK.PALETTE.skyZenith));
    grad.addColorStop(0.36, OK.toCSS.apply(null, OK.PALETTE.skyMid));
    grad.addColorStop(0.54, OK.toCSS.apply(null, OK.PALETTE.skyHorizon));
    grad.addColorStop(1.00, OK.toCSS.apply(null, OK.PALETTE.fog));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(canvas);
    tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  function createAllMaterials(envMap) {
    const registry = [];

    function makeStdMat(id, labelJa, texTriplet, opts) {
      const mat = new THREE.MeshStandardMaterial(Object.assign({
        map: texTriplet.map,
        bumpMap: texTriplet.bumpMap,
        roughnessMap: texTriplet.roughnessMap,
        envMap: envMap || null
      }, opts || {}));

      registry.push({
        id: id,
        label: labelJa,
        map: !!mat.map,
        bumpMap: !!mat.bumpMap,
        roughnessMap: !!mat.roughnessMap,
        resolution: texTriplet.map.image.width + 'x' + texTriplet.map.image.height,
        roughness: mat.roughness,
        metalness: mat.metalness
      });
      return mat;
    }

    const mortarTriplet = createMortarSandTextures();
    const materials = {
      road_stone: makeStdMat('road_stone', '石畳道・縁石 (Road Stone & Curb)', createRoadStoneTextures(), {
        roughness: 0.84, metalness: 0.04, bumpScale: 0.036, vertexColors: true
      }),
      grass_earth: makeStdMat('grass_earth', '路肩の草地・土 (Grass & Roadside Loam)', createGrassEarthTextures(), {
        roughness: 0.90, metalness: 0.01, bumpScale: 0.040
      }),
      brick_terracotta: makeStdMat('brick_terracotta', '赤土レンガ (Terracotta Clay Brick)', createWeatheredBrickTextures('terracotta', 17), {
        roughness: 0.85, metalness: 0.02, bumpScale: 0.032, vertexColors: true
      }),
      brick_ochre: makeStdMat('brick_ochre', '黄土レンガ (Ochre Clay Brick)', createWeatheredBrickTextures('ochre', 73), {
        roughness: 0.84, metalness: 0.02, bumpScale: 0.032, vertexColors: true
      }),
      brick_sienna: makeStdMat('brick_sienna', '焼成焦茶レンガ (Burnt Sienna Brick)', createWeatheredBrickTextures('sienna', 137), {
        roughness: 0.87, metalness: 0.03, bumpScale: 0.035, vertexColors: true
      }),
      brick_slate: makeStdMat('brick_slate', '青灰粘土レンガ (Slate Clay Brick)', createWeatheredBrickTextures('slate', 197), {
        roughness: 0.82, metalness: 0.04, bumpScale: 0.030, vertexColors: true
      }),
      mortar_sand: makeStdMat('mortar_sand', '目地砂・穴底砂層 (Mortar Sand & Hole Bed)', mortarTriplet, {
        roughness: 0.93, metalness: 0.01, bumpScale: 0.028, vertexColors: true
      }),
      wood_timber: makeStdMat('wood_timber', '作業台・木槌・木箱・幹の木目 (Wood Timber)', createWoodTimberTextures(), {
        roughness: 0.68, metalness: 0.03, bumpScale: 0.025
      }),
      woven_cloth: makeStdMat('woven_cloth', '作業台の織り敷き布 (Woven Workcloth)', createWovenClothTextures(), {
        roughness: 0.92, metalness: 0.00, bumpScale: 0.018
      }),
      forged_metal: makeStdMat('forged_metal', '鍛鉄金具・タガネ・街灯柱 (Forged Iron Metal)', createForgedMetalTextures(), {
        roughness: 0.28, metalness: 0.88, bumpScale: 0.015, envMapIntensity: 1.25
      }),
      brass_metal: makeStdMat('brass_metal', '木槌の真鍮タガ・装飾金具 (Turned Brass Metal)', createBrassMetalTextures(), {
        roughness: 0.24, metalness: 0.90, bumpScale: 0.012, envMapIntensity: 1.35
      }),
      water_surface: makeStdMat('water_surface', '水路・職人バケツの水面 (Canal & Bucket Water)', createWaterSurfaceTextures(), {
        roughness: 0.07, metalness: 0.14, bumpScale: 0.020, envMapIntensity: 1.45,
        transparent: true, opacity: 0.92
      }),
      lantern_glass: makeStdMat('lantern_glass', '街灯のガラス火屋 (Lantern Seeded Glass)', createLanternGlassTextures(), {
        roughness: 0.14, metalness: 0.10, bumpScale: 0.008,
        emissive: new THREE.Color(OK.toHex(0.72, 0.13, 76)),
        emissiveIntensity: 0.55,
        transparent: true, opacity: 0.90
      }),
      foliage_leaf: makeStdMat('foliage_leaf', '街路樹の葉・草束・野花 (Foliage & Grass Tufts)', createFoliageLeafTextures(), {
        roughness: 0.76, metalness: 0.01, bumpScale: 0.022, vertexColors: true
      }),
      critter_coat: makeStdMat('critter_coat', '散歩する犬と小鳥の毛並み・羽毛 (Critter Coat)', createCritterCoatTextures(), {
        roughness: 0.74, metalness: 0.02, bumpScale: 0.016, vertexColors: true
      }),
      measure_shadow: makeStdMat('measure_shadow', '穴あてがい投影シルエット (Measurement Footprint Overlay)', mortarTriplet, {
        roughness: 0.92, metalness: 0.0, bumpScale: 0.012,
        color: new THREE.Color(OK.toHex(0.82, 0.14, 86)),
        emissive: new THREE.Color(OK.toHex(0.65, 0.14, 138)),
        emissiveIntensity: 0.35,
        transparent: true, opacity: 0.50, depthWrite: false
      })
    };

    return {
      materials: materials,
      registry: registry,
      contactShadowTex: createContactShadowTexture(),
      skyDomeTex: createSkyDomeTexture()
    };
  }

  global.ProceduralTextures = {
    createAllMaterials: createAllMaterials,
    fbmTile: fbmTile
  };
})(window);
