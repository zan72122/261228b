// js/oklch.js
// OKLCH perceptual color pipeline (with 12-bit sRGB gamma LUT for instant texture synthesis)
// & procedural RoomEnvironment for PMREM reflections

(function (global) {
  'use strict';

  const GAMMA_LUT = new Uint8Array(4096);
  (function initGammaLUT() {
    for (let i = 0; i < 4096; i++) {
      const cl = i / 4095;
      const g = cl <= 0.0031308 ? 12.92 * cl : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055;
      GAMMA_LUT[i] = Math.max(0, Math.min(255, Math.round(g * 255)));
    }
  })();

  const DEG2RAD = Math.PI / 180;

  // Exact OKLCH -> sRGB [0..255] conversion (Bjorn Ottosson OKLab matrix + 12-bit LUT)
  function oklchToSRGB(L, C, hDeg) {
    const h = hDeg * DEG2RAD;
    const a = C * Math.cos(h);
    const b = C * Math.sin(h);

    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * b;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    let rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    let gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    let bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    rLin = rLin <= 0 ? 0 : rLin >= 1 ? 1 : rLin;
    gLin = gLin <= 0 ? 0 : gLin >= 1 ? 1 : gLin;
    bLin = bLin <= 0 ? 0 : bLin >= 1 ? 1 : bLin;

    return [
      GAMMA_LUT[(rLin * 4095) | 0],
      GAMMA_LUT[(gLin * 4095) | 0],
      GAMMA_LUT[(bLin * 4095) | 0]
    ];
  }

  function oklchToHex(L, C, hDeg) {
    const rgb = oklchToSRGB(L, C, hDeg);
    return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  }

  function oklchToCSS(L, C, hDeg) {
    const rgb = oklchToSRGB(L, C, hDeg);
    return 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
  }

  function oklchToNormRGB(L, C, hDeg) {
    const rgb = oklchToSRGB(L, C, hDeg);
    return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];
  }

  // Curated OKLCH palette avoiding washed-out flat pastels or white blowout
  const PALETTE_OKLCH = {
    skyZenith:     [0.57, 0.115, 244],
    skyMid:        [0.71, 0.078, 226],
    skyHorizon:    [0.80, 0.052, 82],
    fog:           [0.78, 0.046, 80],

    // 4 Kiln-fired clay brick variants
    terracotta:    [0.56, 0.148, 37],
    ochre:         [0.65, 0.130, 72],
    sienna:        [0.45, 0.105, 31],
    slate:         [0.50, 0.054, 218],

    // Roadbed, mortar, grass, wood, cloth, metal, water
    roadStone:     [0.53, 0.028, 84],
    roadSubBase:   [0.37, 0.032, 72],
    mortarSand:    [0.72, 0.064, 82],
    grassLush:     [0.51, 0.126, 139],
    earthLoam:     [0.35, 0.064, 62],
    woodTimber:    [0.53, 0.098, 59],
    woodDark:      [0.38, 0.074, 50],
    clothCream:    [0.75, 0.042, 84],
    clothIndigo:   [0.42, 0.094, 255],
    forgedIron:    [0.33, 0.022, 250],
    warmBrass:     [0.69, 0.126, 80],
    canalWater:    [0.54, 0.096, 216],
    lanternGlow:   [0.82, 0.135, 78],
    foliageDeep:   [0.47, 0.122, 141],
    foliageSun:    [0.61, 0.136, 132]
  };

  // Three.js RoomEnvironment compatible with r128 PMREMGenerator
  function createRoomEnvironment() {
    const envScene = new THREE.Scene();
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    boxGeo.deleteAttribute('uv');

    const roomMat = new THREE.MeshStandardMaterial({
      side: THREE.BackSide,
      color: oklchToHex(0.45, 0.02, 80),
      metalness: 0.0,
      roughness: 0.85
    });
    const room = new THREE.Mesh(boxGeo, roomMat);
    room.scale.set(30, 24, 30);
    envScene.add(room);

    function makePanel(L, C, h, intensity, pos, scl) {
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(oklchToHex(L, C, h)).multiplyScalar(intensity)
      });
      const mesh = new THREE.Mesh(boxGeo, mat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.scale.set(scl[0], scl[1], scl[2]);
      envScene.add(mesh);
    }

    makePanel(0.86, 0.07, 80, 3.2, [-9, 10, 7], [8, 0.2, 8]);
    makePanel(0.76, 0.09, 236, 2.2, [9, 8, -7], [9, 0.2, 9]);
    makePanel(0.80, 0.05, 75, 1.8, [0, 3, 14], [10, 5, 0.2]);
    makePanel(0.68, 0.07, 140, 1.1, [-14, -2, 0], [0.2, 5, 12]);
    makePanel(0.75, 0.08, 65, 1.5, [14, 2, 2], [0.2, 6, 8]);

    return envScene;
  }

  global.OKLCH = {
    toSRGB: oklchToSRGB,
    toHex: oklchToHex,
    toCSS: oklchToCSS,
    toNormRGB: oklchToNormRGB,
    PALETTE: PALETTE_OKLCH,
    createRoomEnvironment: createRoomEnvironment
  };
})(window);
