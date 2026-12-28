/* ============================================================================
 * color_env.js
 * Perceptual OKLCH color space utility & Three.js RoomEnvironment PBR studio
 * ============================================================================ */
(function (global) {
  'use strict';

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function linearToSrgb(c) {
    c = clamp01(c);
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1.0 / 2.4) - 0.055;
  }

  /**
   * Converts OKLCH (L in [0..1], C in [0..0.4], hDeg in [0..360]) to sRGB {r,g,b} in [0..1]
   */
  function oklchToRgb(L, C, hDeg) {
    var hRad = (hDeg * Math.PI) / 180.0;
    var a = C * Math.cos(hRad);
    var b = C * Math.sin(hRad);

    var l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    var m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    var s_ = L - 0.0894841775 * a - 1.2914855480 * b;

    var l = l_ * l_ * l_;
    var m = m_ * m_ * m_;
    var s = s_ * s_ * s_;

    var rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    var gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    var bLin = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    return {
      r: linearToSrgb(rLin),
      g: linearToSrgb(gLin),
      b: linearToSrgb(bLin)
    };
  }

  function oklchCss(L, C, hDeg, alpha) {
    var rgb = oklchToRgb(L, C, hDeg);
    var R = Math.round(rgb.r * 255);
    var G = Math.round(rgb.g * 255);
    var B = Math.round(rgb.b * 255);
    if (typeof alpha === 'number') {
      return 'rgba(' + R + ',' + G + ',' + B + ',' + alpha.toFixed(3) + ')';
    }
    return 'rgb(' + R + ',' + G + ',' + B + ')';
  }

  function oklchColor(L, C, hDeg) {
    var rgb = oklchToRgb(L, C, hDeg);
    var col = new THREE.Color();
    col.setRGB(rgb.r, rgb.g, rgb.b);
    return col;
  }

  function oklchHex(L, C, hDeg) {
    var rgb = oklchToRgb(L, C, hDeg);
    return ((Math.round(rgb.r * 255) << 16) | (Math.round(rgb.g * 255) << 8) | Math.round(rgb.b * 255));
  }

  var NativeRoomEnv = (typeof THREE !== 'undefined' && typeof THREE.RoomEnvironment === 'function')
    ? THREE.RoomEnvironment
    : null;

  /**
   * RoomEnvironment implementation compatible with Three.js r128 PMREMGenerator
   * Provides realistic area-lit studio reflections for water, crystal, metal, and wet bark.
   */
  function buildStudioRoomEnvironment() {
    if (NativeRoomEnv) {
      return new NativeRoomEnv();
    }
    var scene = new THREE.Scene();
    var geometry = new THREE.BoxGeometry();
    geometry.deleteAttribute('uv');

    var roomMaterial = new THREE.MeshStandardMaterial({
      side: THREE.BackSide,
      color: oklchColor(0.55, 0.03, 230),
      roughness: 0.85,
      metalness: 0.0
    });

    var room = new THREE.Mesh(geometry, roomMaterial);
    room.scale.set(30, 26, 30);
    scene.add(room);

    function addAreaPanel(x, y, z, sx, sy, sz, L, C, h, intensity) {
      var col = oklchColor(L, C, h);
      var mat = new THREE.MeshBasicMaterial({
        color: col.clone().multiplyScalar(intensity)
      });
      var panel = new THREE.Mesh(geometry, mat);
      panel.position.set(x, y, z);
      panel.scale.set(sx, sy, sz);
      scene.add(panel);
    }

    addAreaPanel(0, 12.2, 0, 14.0, 0.25, 14.0, 0.94, 0.05, 85, 4.5);
    addAreaPanel(-13.5, 4.5, 6.0, 0.25, 7.5, 7.5, 0.88, 0.11, 75, 3.4);
    addAreaPanel(13.5, 5.0, -4.0, 0.25, 8.0, 9.0, 0.84, 0.09, 235, 3.0);
    addAreaPanel(0, 3.0, 14.2, 9.0, 5.0, 0.25, 0.92, 0.04, 150, 2.8);
    addAreaPanel(0, -11.8, 0, 16.0, 0.25, 16.0, 0.58, 0.09, 60, 1.5);

    var mainLight = new THREE.PointLight(0xfff6e0, 2.2, 45, 2);
    mainLight.position.set(-4, 9, 6);
    scene.add(mainLight);

    return scene;
  }

  if (typeof THREE !== 'undefined' && !THREE.RoomEnvironment) {
    THREE.RoomEnvironment = buildStudioRoomEnvironment;
  }

  global.OKLCH = {
    toRgb: oklchToRgb,
    css: oklchCss,
    color: oklchColor,
    hex: oklchHex
  };
  global.createRoomEnvironment = buildStudioRoomEnvironment;
})(window);
