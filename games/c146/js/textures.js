/* ============================================================================
 * textures.js
 * Runtime Canvas 2D Procedural Texture Suite (Path-Batched Fast Execution)
 * Generates map, bumpMap, and roughnessMap from the same procedural canvas
 * drawing for 8+ distinct material types (1024x1024 for ground & strata walls,
 * 512x512 for tree bark, root wood, boulder stone, water surface, leaf/canopy,
 * crystal/metal/fruit skin, and plush woven cloth), plus radial AO shadow.
 * ============================================================================ */
(function (global) {
  'use strict';

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /**
   * Derives synchronized bumpMap and roughnessMap canvases from the color & height canvas
   * so map / bumpMap / roughnessMap share exact spatial features.
   */
  function buildPbrTripleFromCanvases(colorCanvas, heightCanvas, roughBase, roughContrast, repeatX, repeatY) {
    var w = colorCanvas.width;
    var h = colorCanvas.height;

    var hCtx = heightCanvas.getContext('2d');
    var hData = hCtx.getImageData(0, 0, w, h);
    var src = hData.data;

    var roughCanvas = createCanvas(w, h);
    var rCtx = roughCanvas.getContext('2d');
    var rImg = rCtx.createImageData(w, h);
    var dst = rImg.data;

    var cScale = roughContrast / 255.0;
    var baseOffset = roughBase + 0.5 * roughContrast;
    for (var i = 0, len = src.length; i < len; i += 4) {
      var rVal = baseOffset - src[i] * cScale;
      var byteVal = rVal <= 0.05 ? 13 : (rVal >= 0.97 ? 247 : ((rVal * 255) | 0));
      dst[i] = byteVal;
      dst[i + 1] = byteVal;
      dst[i + 2] = byteVal;
      dst[i + 3] = 255;
    }
    rCtx.putImageData(rImg, 0, 0);

    function wrapTex(canvas, isColor) {
      var tex = new THREE.CanvasTexture(canvas);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX || 1, repeatY || 1);
      if (isColor) {
        tex.encoding = THREE.sRGBEncoding;
      }
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    }

    return {
      map: wrapTex(colorCanvas, true),
      bumpMap: wrapTex(heightCanvas, false),
      roughnessMap: wrapTex(roughCanvas, false)
    };
  }

  // 1. Ground Meadow Grass & Topsoil (1024x1024)
  function generateGroundGrassTexture() {
    var size = 1024;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(10461);

    var grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, OKLCH.css(0.56, 0.155, 142));
    grad.addColorStop(0.5, OKLCH.css(0.51, 0.148, 138));
    grad.addColorStop(1, OKLCH.css(0.47, 0.140, 146));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    htx.fillStyle = 'rgb(118,118,118)';
    htx.fillRect(0, 0, size, size);

    // Batched moss & soil mottling
    for (var bucket = 0; bucket < 4; bucket++) {
      var isMoss = bucket < 3;
      ctx.fillStyle = isMoss
        ? OKLCH.css(0.46 + bucket * 0.05, 0.15, 136 + bucket * 5, 0.26)
        : OKLCH.css(0.42, 0.08, 68, 0.22);
      var hLum = isMoss ? (135 + bucket * 10) : 90;
      htx.fillStyle = 'rgba(' + hLum + ',' + hLum + ',' + hLum + ',0.25)';
      ctx.beginPath();
      htx.beginPath();
      for (var i = 0; i < 65; i++) {
        var x = rng() * size;
        var y = rng() * size;
        var r = 16 + rng() * 42;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
        htx.moveTo(x + r, y);
        htx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      htx.fill();
    }

    // Batched layered grass blades (6 tone layers x 350 blades = 2100 rich blades in 6 draw calls!)
    for (var layer = 0; layer < 6; layer++) {
      var lVal = 0.45 + (layer / 5) * 0.23;
      ctx.strokeStyle = OKLCH.css(lVal, 0.16, 133 + layer * 3.5, 0.72);
      ctx.lineWidth = 2.2 + (layer % 3) * 0.7;
      var bh = Math.round(122 + (lVal - 0.45) * 420);
      htx.strokeStyle = 'rgba(' + bh + ',' + bh + ',' + bh + ',0.68)';
      htx.lineWidth = ctx.lineWidth;

      ctx.beginPath();
      htx.beginPath();
      for (var b = 0; b < 350; b++) {
        var bx = rng() * size;
        var by = rng() * size;
        var len = 12 + rng() * 22;
        var ang = -Math.PI * 0.5 + (rng() - 0.5) * 0.85;
        var ex = bx + Math.cos(ang) * len;
        var ey = by + Math.sin(ang) * len;
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo((bx + ex) * 0.5 + 3, (by + ey) * 0.5, ex, ey);
        htx.moveTo(bx, by);
        htx.lineTo(ex, ey);
      }
      ctx.stroke();
      htx.stroke();
    }

    // Batched clover blossoms
    ctx.fillStyle = OKLCH.css(0.87, 0.11, 94, 0.85);
    htx.fillStyle = 'rgba(224,224,224,0.8)';
    ctx.beginPath();
    htx.beginPath();
    for (var f = 0; f < 160; f++) {
      var fx = rng() * size;
      var fy = rng() * size;
      var fr = 2.5 + rng() * 3.2;
      ctx.moveTo(fx + fr, fy);
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      htx.moveTo(fx + fr, fy);
      htx.arc(fx, fy, fr, 0, Math.PI * 2);
    }
    ctx.fill();
    htx.fill();

    return buildPbrTripleFromCanvases(colC, hgtC, 0.78, 0.34, 2, 2);
  }

  // 2. Underground Strata Cutaway Wall & Soil (1024x1024 or 512x512)
  function generateStrataSoilTexture(baseL, baseC, baseHue, seedOffset, customSize) {
    var size = customSize || 1024;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(20400 + (seedOffset || 0));

    ctx.fillStyle = OKLCH.css(baseL, baseC, baseHue);
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(124,124,124)';
    htx.fillRect(0, 0, size, size);

    // Wavy sedimentary bands
    for (var band = 0; band < 24; band++) {
      var y0 = (band / 24) * size;
      var bandH = (16 + rng() * 28) * (size / 1024);
      var dL = (rng() - 0.5) * 0.11;
      ctx.fillStyle = OKLCH.css(Math.max(0.2, baseL + dL), baseC * (0.85 + rng() * 0.3), baseHue + (rng() - 0.5) * 14, 0.55);
      var hVal = Math.round(124 + dL * 420);
      htx.fillStyle = 'rgba(' + hVal + ',' + hVal + ',' + hVal + ',0.55)';

      ctx.beginPath();
      htx.beginPath();
      ctx.moveTo(0, y0);
      htx.moveTo(0, y0);
      for (var x = 0; x <= size; x += 32) {
        var wy = y0 + Math.sin((x / size) * Math.PI * 4 + band * 0.9) * 9;
        ctx.lineTo(x, wy);
        htx.lineTo(x, wy);
      }
      ctx.lineTo(size, y0 + bandH);
      ctx.lineTo(0, y0 + bandH);
      ctx.closePath();
      ctx.fill();

      htx.lineTo(size, y0 + bandH);
      htx.lineTo(0, y0 + bandH);
      htx.closePath();
      htx.fill();
    }

    // Batched mineral grains & soil pores (2 draw calls instead of 2600!)
    [true, false].forEach(function (bright) {
      ctx.fillStyle = bright
        ? OKLCH.css(Math.min(0.82, baseL + 0.12), baseC * 0.75, baseHue + 10, 0.52)
        : OKLCH.css(Math.max(0.16, baseL - 0.11), baseC * 0.9, baseHue - 8, 0.56);
      var gh = bright ? 186 : 68;
      htx.fillStyle = 'rgba(' + gh + ',' + gh + ',' + gh + ',0.6)';

      ctx.beginPath();
      htx.beginPath();
      for (var g = 0; g < 450; g++) {
        var gx = rng() * size;
        var gy = rng() * size;
        var gr = (2.0 + rng() * 5.8) * (size / 768);
        ctx.moveTo(gx + gr, gy);
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        htx.moveTo(gx + gr, gy);
        htx.arc(gx, gy, gr, 0, Math.PI * 2);
      }
      ctx.fill();
      htx.fill();
    });

    return buildPbrTripleFromCanvases(colC, hgtC, 0.86, 0.28, 2, 1);
  }

  // 3. World Tree Bark Wood Grain (512x512)
  function generateTreeBarkTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(3099);

    ctx.fillStyle = OKLCH.css(0.46, 0.095, 58);
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(122,122,122)';
    htx.fillRect(0, 0, size, size);

    for (var pass = 0; pass < 4; pass++) {
      var ridge = pass >= 2;
      var l = ridge ? (0.53 + (pass - 2) * 0.06) : (0.32 + pass * 0.05);
      ctx.strokeStyle = OKLCH.css(l, 0.095, 56 + pass * 3, 0.78);
      ctx.lineWidth = 3.4;
      var hv = ridge ? 192 : 54;
      htx.strokeStyle = 'rgba(' + hv + ',' + hv + ',' + hv + ',0.78)';
      htx.lineWidth = 3.4;

      ctx.beginPath();
      htx.beginPath();
      for (var i = 0; i < 48; i++) {
        var x = rng() * size;
        var phase = rng() * Math.PI * 2;
        for (var y = 0; y <= size; y += 32) {
          var ox = x + Math.sin((y / size) * Math.PI * 2 + phase) * 7;
          if (y === 0) { ctx.moveTo(ox, y); htx.moveTo(ox, y); }
          else { ctx.lineTo(ox, y); htx.lineTo(ox, y); }
        }
      }
      ctx.stroke();
      htx.stroke();
    }

    for (var k = 0; k < 6; k++) {
      var kx = 40 + rng() * (size - 80);
      var ky = 40 + rng() * (size - 80);
      var kr = 12 + rng() * 16;
      for (var r = kr; r > 3; r -= 4) {
        ctx.strokeStyle = OKLCH.css(0.35 + (r / kr) * 0.18, 0.09, 55, 0.65);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(kx, ky, r * 0.7, r * 1.35, 0, 0, Math.PI * 2);
        ctx.stroke();

        var kh = Math.round(80 + (r / kr) * 110);
        htx.strokeStyle = 'rgba(' + kh + ',' + kh + ',' + kh + ',0.65)';
        htx.lineWidth = 2;
        htx.beginPath();
        htx.ellipse(kx, ky, r * 0.7, r * 1.35, 0, 0, Math.PI * 2);
        htx.stroke();
      }
    }

    return buildPbrTripleFromCanvases(colC, hgtC, 0.72, 0.32, 1, 2);
  }

  // 4. Plump Warm Root Wood Texture (512x512)
  function generateRootWoodTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(4177);

    ctx.fillStyle = OKLCH.css(0.66, 0.115, 72);
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(138,138,138)';
    htx.fillRect(0, 0, size, size);

    for (var pass = 0; pass < 3; pass++) {
      var l = 0.59 + pass * 0.06;
      ctx.strokeStyle = OKLCH.css(l, 0.11, 70 + pass * 4, 0.55);
      ctx.lineWidth = 3.0;
      var sh = Math.round(108 + pass * 34);
      htx.strokeStyle = 'rgba(' + sh + ',' + sh + ',' + sh + ',0.5)';
      htx.lineWidth = 3.0;

      ctx.beginPath();
      htx.beginPath();
      for (var s = 0; s < 45; s++) {
        var sx = rng() * size;
        ctx.moveTo(sx, 0);
        ctx.bezierCurveTo(sx + 10, size * 0.33, sx - 10, size * 0.66, sx, size);
        htx.moveTo(sx, 0);
        htx.bezierCurveTo(sx + 10, size * 0.33, sx - 10, size * 0.66, sx, size);
      }
      ctx.stroke();
      htx.stroke();
    }

    for (var b = 0; b < 16; b++) {
      var by = (b / 16) * size;
      ctx.fillStyle = OKLCH.css(0.73, 0.10, 78, 0.18);
      ctx.fillRect(0, by, size, 8);
      htx.fillStyle = 'rgba(175,175,175,0.22)';
      htx.fillRect(0, by, size, 8);
    }

    return buildPbrTripleFromCanvases(colC, hgtC, 0.54, 0.25, 1, 2);
  }

  // 5. Rounded River Boulder Stone Texture (512x512)
  function generateBoulderStoneTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(5502);

    ctx.fillStyle = OKLCH.css(0.52, 0.028, 240);
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(132,132,132)';
    htx.fillRect(0, 0, size, size);

    for (var band = 0; band < 4; band++) {
      var pl = 0.40 + band * 0.08;
      ctx.fillStyle = OKLCH.css(pl, 0.03, 225 + band * 10, 0.34);
      var ph = Math.round(78 + band * 34);
      htx.fillStyle = 'rgba(' + ph + ',' + ph + ',' + ph + ',0.38)';
      ctx.beginPath();
      htx.beginPath();
      for (var p = 0; p < 60; p++) {
        var px = rng() * size;
        var py = rng() * size;
        var pr = 9 + rng() * 28;
        ctx.moveTo(px + pr, py);
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        htx.moveTo(px + pr, py);
        htx.arc(px, py, pr, 0, Math.PI * 2);
      }
      ctx.fill();
      htx.fill();
    }

    [true, false].forEach(function (isQuartz) {
      ctx.fillStyle = isQuartz ? OKLCH.css(0.76, 0.02, 85, 0.6) : OKLCH.css(0.32, 0.02, 250, 0.6);
      htx.fillStyle = isQuartz ? 'rgba(205,205,205,0.6)' : 'rgba(65,65,65,0.6)';
      ctx.beginPath();
      htx.beginPath();
      for (var q = 0; q < 450; q++) {
        var qx = rng() * size;
        var qy = rng() * size;
        var qr = 1.4 + rng() * 2.4;
        ctx.rect(qx, qy, qr, qr);
        htx.rect(qx, qy, qr, qr);
      }
      ctx.fill();
      htx.fill();
    });

    return buildPbrTripleFromCanvases(colC, hgtC, 0.66, 0.32, 1, 1);
  }

  // 6. Shimmering Caustic Water Surface Texture (512x512)
  function generateWaterSurfaceTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(6619);

    ctx.fillStyle = OKLCH.css(0.74, 0.09, 220);
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(112,112,112)';
    htx.fillRect(0, 0, size, size);

    ctx.strokeStyle = OKLCH.css(0.92, 0.05, 205, 0.34);
    ctx.lineWidth = 3.0;
    htx.strokeStyle = 'rgba(218,218,218,0.42)';
    htx.lineWidth = 4.2;

    ctx.beginPath();
    htx.beginPath();
    for (var w = 0; w < 64; w++) {
      var wx = rng() * size;
      var wy = rng() * size;
      var wr = 20 + rng() * 56;
      for (var ox = -size; ox <= size; ox += size) {
        for (var oy = -size; oy <= size; oy += size) {
          ctx.moveTo(wx + ox + wr, wy + oy);
          ctx.arc(wx + ox, wy + oy, wr, 0, Math.PI * 2);
          htx.moveTo(wx + ox + wr, wy + oy);
          htx.arc(wx + ox, wy + oy, wr, 0, Math.PI * 2);
        }
      }
    }
    ctx.stroke();
    htx.stroke();

    return buildPbrTripleFromCanvases(colC, hgtC, 0.12, 0.14, 2, 2);
  }

  // 7. Botanical Leaf Canopy Venation Texture (512x512)
  function generateLeafCanopyTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(7731);

    var grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, OKLCH.css(0.68, 0.175, 136));
    grad.addColorStop(0.6, OKLCH.css(0.58, 0.170, 142));
    grad.addColorStop(1, OKLCH.css(0.48, 0.150, 148));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    htx.fillStyle = 'rgb(126,126,126)';
    htx.fillRect(0, 0, size, size);

    ctx.fillStyle = OKLCH.css(0.65, 0.165, 138, 0.24);
    ctx.beginPath();
    for (var c = 0; c < 260; c++) {
      var cx = rng() * size;
      var cy = rng() * size;
      var cr = 5 + rng() * 13;
      ctx.moveTo(cx + cr, cy);
      ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    }
    ctx.fill();

    ctx.strokeStyle = OKLCH.css(0.78, 0.14, 126, 0.85);
    ctx.lineWidth = 7;
    htx.strokeStyle = 'rgba(225,225,225,0.9)';
    htx.lineWidth = 7;

    ctx.beginPath();
    htx.beginPath();
    ctx.moveTo(size * 0.5, size);
    ctx.lineTo(size * 0.5, 18);
    htx.moveTo(size * 0.5, size);
    htx.lineTo(size * 0.5, 18);
    ctx.stroke();
    htx.stroke();

    ctx.lineWidth = 3.2;
    htx.lineWidth = 3.2;
    ctx.beginPath();
    htx.beginPath();
    for (var v = 1; v <= 10; v++) {
      var vy = size - (v / 11) * (size - 30);
      var span = (1 - v / 13) * size * 0.44;
      [-1, 1].forEach(function (dir) {
        ctx.moveTo(size * 0.5, vy);
        ctx.quadraticCurveTo(size * 0.5 + dir * span * 0.55, vy - 18, size * 0.5 + dir * span, vy - 46);
        htx.moveTo(size * 0.5, vy);
        htx.quadraticCurveTo(size * 0.5 + dir * span * 0.55, vy - 18, size * 0.5 + dir * span, vy - 46);
      });
    }
    ctx.stroke();
    htx.stroke();

    return buildPbrTripleFromCanvases(colC, hgtC, 0.46, 0.24, 1, 1);
  }

  // 8. Brushed Metallic / Luminous Fruit & Crystal Sheen Texture (512x512)
  function generateLuminousCrystalMetalTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');
    var rng = mulberry32(8823);

    var grad = ctx.createLinearGradient(0, 0, size, size);
    grad.addColorStop(0, 'rgb(246,244,238)');
    grad.addColorStop(0.5, 'rgb(224,220,212)');
    grad.addColorStop(1, 'rgb(242,240,234)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    htx.fillStyle = 'rgb(136,136,136)';
    htx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1.8;
    htx.strokeStyle = 'rgba(176,176,176,0.34)';
    htx.lineWidth = 1.8;
    ctx.beginPath();
    htx.beginPath();
    for (var l = 0; l < 140; l++) {
      var ly = rng() * size;
      var dy = (rng() - 0.5) * 14;
      ctx.moveTo(0, ly);
      ctx.lineTo(size, ly + dy);
      htx.moveTo(0, ly);
      htx.lineTo(size, ly + dy);
    }
    ctx.stroke();
    htx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    htx.fillStyle = 'rgba(190,190,190,0.35)';
    ctx.beginPath();
    htx.beginPath();
    for (var d = 0; d < 120; d++) {
      var dx = rng() * size;
      var dy2 = rng() * size;
      var dr = 3 + rng() * 7;
      ctx.moveTo(dx + dr, dy2);
      ctx.arc(dx, dy2, dr, 0, Math.PI * 2);
      htx.moveTo(dx + dr, dy2);
      htx.arc(dx, dy2, dr, 0, Math.PI * 2);
    }
    ctx.fill();
    htx.fill();

    return buildPbrTripleFromCanvases(colC, hgtC, 0.22, 0.18, 1, 1);
  }

  // 9. Woven Plush Cloth Texture (512x512)
  function generateWovenPlushClothTexture() {
    var size = 512;
    var colC = createCanvas(size, size);
    var hgtC = createCanvas(size, size);
    var ctx = colC.getContext('2d');
    var htx = hgtC.getContext('2d');

    ctx.fillStyle = 'rgb(236,232,226)';
    ctx.fillRect(0, 0, size, size);
    htx.fillStyle = 'rgb(116,116,116)';
    htx.fillRect(0, 0, size, size);

    var step = 16;
    ctx.fillStyle = 'rgba(255,255,255,0.36)';
    htx.fillStyle = 'rgb(176,176,176)';
    ctx.beginPath();
    htx.beginPath();
    for (var y = 0; y < size; y += step) {
      for (var x = (y / step) % 2 === 0 ? 0 : step; x < size; x += step * 2) {
        ctx.rect(x + 1, y + 1, step - 2, step - 2);
        htx.rect(x + 1, y + 1, step - 2, step - 2);
      }
    }
    ctx.fill();
    htx.fill();

    return buildPbrTripleFromCanvases(colC, hgtC, 0.82, 0.22, 4, 4);
  }

  // 10. Radial Contact Shadow / Ambient Occlusion Decal Texture (512x512)
  function generateContactShadowTexture() {
    var size = 512;
    var c = createCanvas(size, size);
    var ctx = c.getContext('2d');
    var grad = ctx.createRadialGradient(size * 0.5, size * 0.5, size * 0.04, size * 0.5, size * 0.5, size * 0.49);
    grad.addColorStop(0.0, 'rgba(14, 10, 8, 0.68)');
    grad.addColorStop(0.45, 'rgba(18, 13, 10, 0.36)');
    grad.addColorStop(0.78, 'rgba(20, 15, 12, 0.10)');
    grad.addColorStop(1.0, 'rgba(20, 15, 12, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  function createAllProceduralTextures() {
    return {
      groundGrass: generateGroundGrassTexture(), // 1024x1024
      strataShallow: generateStrataSoilTexture(0.46, 0.095, 62, 11, 1024), // 1024x1024
      strataMid: generateStrataSoilTexture(0.37, 0.088, 46, 29, 512), // 512x512
      strataDeep: generateStrataSoilTexture(0.27, 0.055, 255, 47, 512), // 512x512
      strataDrySand: generateStrataSoilTexture(0.62, 0.11, 76, 83, 512), // 512x512
      treeBark: generateTreeBarkTexture(), // 512x512
      rootWood: generateRootWoodTexture(), // 512x512
      boulderStone: generateBoulderStoneTexture(), // 512x512
      waterSurface: generateWaterSurfaceTexture(), // 512x512
      leafCanopy: generateLeafCanopyTexture(), // 512x512
      crystalMetal: generateLuminousCrystalMetalTexture(), // 512x512
      plushCloth: generateWovenPlushClothTexture(), // 512x512
      contactShadow: generateContactShadowTexture() // 512x512
    };
  }

  global.ProceduralTextures = {
    createAll: createAllProceduralTextures
  };
})(window);
