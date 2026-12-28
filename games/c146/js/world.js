/* ============================================================================
 * world.js
 * True 3D Three.js World Builder for c146「せかいじゅの ねっこ」
 * - PerspectiveCamera with active user-driven 3D orbit/pan/zoom parallax
 * - ACESFilmicToneMapping (exposure 1.08), OKLCH palette, Sky Dome + FogExp2
 * - DirectionalLight 2048x2048 PCFSoftShadowMap + PMREMGenerator RoomEnvironment
 * - 19 PBR surface materials (ALL with procedural map / bumpMap / roughnessMap)
 * - High-subdivision (>=24 seg) Lathe, Beveled Extrude, and Sculpted geometries
 * - InstancedMesh: Leaves (1200), Fruits (360 = 120x3), Grass (180),
 *   Pebbles (90), Sap Droplets (96), Clouds (24), Crystals (36)
 * ============================================================================ */
(function (global) {
  'use strict';

  var INSTANCE_COUNTS = {
    LEAVES: 1200,
    FRUIT_STAR: 120,
    FRUIT_DEW: 120,
    FRUIT_APPLE: 120,
    GRASS_TUFTS: 180,
    PEBBLES: 90,
    SAP_DROPLETS: 96,
    CLOUDS: 24,
    CRYSTALS: 36
  };

  function createRoundedRectShape(w, h, r) {
    var shape = new THREE.Shape();
    var hw = w * 0.5;
    var hh = h * 0.5;
    r = Math.min(r, hw * 0.45, hh * 0.45);
    shape.moveTo(-hw + r, -hh);
    shape.lineTo(hw - r, -hh);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
    shape.lineTo(hw, hh - r);
    shape.quadraticCurveTo(hw, hh, hw - r, hh);
    shape.lineTo(-hw + r, hh);
    shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
    shape.lineTo(-hw, -hh + r);
    shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
    return shape;
  }

  // Creates a U-shaped 3D cutaway alcove footprint in X-Z so underground has real 3D depth
  function createCutawayStrataGeometry(width, depthZ, heightY, wallThickness) {
    var hw = width * 0.5;
    var hd = depthZ * 0.5;
    var innerW = hw - wallThickness;
    var innerFrontZ = hd;
    var innerBackZ = -hd + wallThickness * 1.15;
    var r = 0.7;

    var shape = new THREE.Shape();
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
    shape.lineTo(hw, hd - r);
    shape.quadraticCurveTo(hw, hd, hw - r, hd);
    shape.lineTo(innerW + 0.35, innerFrontZ);
    shape.quadraticCurveTo(innerW, innerFrontZ, innerW, innerFrontZ - 0.5);
    shape.lineTo(innerW, innerBackZ + 0.8);
    shape.quadraticCurveTo(innerW, innerBackZ, innerW - 0.8, innerBackZ);
    shape.lineTo(-innerW + 0.8, innerBackZ);
    shape.quadraticCurveTo(-innerW, innerBackZ, -innerW, innerBackZ + 0.8);
    shape.lineTo(-innerW, innerFrontZ - 0.5);
    shape.quadraticCurveTo(-innerW, innerFrontZ, -innerW - 0.35, innerFrontZ);
    shape.lineTo(-hw + r, hd);
    shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
    shape.lineTo(-hw, -hd + r);
    shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

    var geom = new THREE.ExtrudeGeometry(shape, {
      depth: heightY,
      bevelEnabled: true,
      bevelSegments: 5,
      steps: 1,
      bevelSize: 0.28,
      bevelThickness: 0.28,
      curveSegments: 24
    });
    // Rotate so extrusion runs vertically along Y, centered appropriately
    geom.rotateX(Math.PI * 0.5);
    // Normalize UV scale so 1024x1024 strata texture tiles cleanly
    var uv = geom.attributes.uv;
    for (var i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 0.06, uv.getY(i) * 0.06);
    }
    geom.computeVertexNormals();
    return geom;
  }

  // Sculpted organic rounded boulder (32x24 sphere displaced with smooth cosine harmonics)
  function createSculptedBoulderGeometry(radius, seed) {
    var geom = new THREE.SphereGeometry(radius, 32, 24);
    var pos = geom.attributes.position;
    var v = new THREE.Vector3();
    for (var i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      var nx = v.x / radius;
      var ny = v.y / radius;
      var nz = v.z / radius;
      var disp = 1.0
        + 0.11 * Math.sin(nx * 2.7 + seed * 1.3) * Math.cos(ny * 2.4 + seed * 0.7)
        + 0.08 * Math.cos(nz * 3.1 - seed * 1.1) * Math.sin(nx * 2.1 + ny * 1.9);
      // Slightly plump horizontal river-stone proportion
      v.x *= disp * 1.12;
      v.y *= disp * 0.88;
      v.z *= disp * 0.96;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geom.computeVertexNormals();
    return geom;
  }

  // Concave stone basin via LatheGeometry (32 radial segments)
  function createWaterBasinGeometry(rx, depth) {
    var pts = [];
    var steps = 14;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var r = t * (rx + 0.42);
      var y;
      if (t < 0.78) {
        var innerT = t / 0.78;
        y = -depth * Math.cos(innerT * Math.PI * 0.5);
      } else {
        var rimT = (t - 0.78) / 0.22;
        y = Math.sin(rimT * Math.PI) * 0.26 - rimT * 0.18;
      }
      pts.push(new THREE.Vector2(Math.max(0.001, r), y));
    }
    var geom = new THREE.LatheGeometry(pts, 32);
    geom.computeVertexNormals();
    return geom;
  }

  // 3D Star Fruit Geometry (5-point rounded star with smooth bevels, curveSegments 24)
  function createStarFruitGeometry() {
    var shape = new THREE.Shape();
    var spikes = 5;
    var outerR = 0.34;
    var innerR = 0.17;
    for (var i = 0; i < spikes * 2; i++) {
      var r = (i % 2 === 0) ? outerR : innerR;
      var a = (i / (spikes * 2)) * Math.PI * 2 - Math.PI * 0.5;
      var x = Math.cos(a) * r;
      var y = Math.sin(a) * r;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    var geom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelSegments: 5,
      steps: 1,
      bevelSize: 0.07,
      bevelThickness: 0.08,
      curveSegments: 24
    });
    geom.center();
    geom.computeVertexNormals();
    return geom;
  }

  // 3D Plump Teardrop Dew Fruit via LatheGeometry (28 radial segments)
  function createDewFruitGeometry() {
    var pts = [];
    var steps = 16;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps; // 0 bottom -> 1 top tip
      var angle = t * Math.PI;
      var r = Math.sin(angle) * (1.0 - 0.38 * t) * 0.30;
      var y = (t - 0.45) * 0.72;
      pts.push(new THREE.Vector2(Math.max(0.001, r), y));
    }
    var geom = new THREE.LatheGeometry(pts, 28);
    geom.computeVertexNormals();
    return geom;
  }

  // 3D Dimpled Apple Fruit via LatheGeometry (28 radial segments)
  function createAppleFruitGeometry() {
    var pts = [];
    var steps = 18;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var theta = t * Math.PI;
      var dimple = 1.0 - 0.18 * Math.pow(Math.cos(theta), 6);
      var r = Math.sin(theta) * (0.31 + 0.05 * Math.sin(theta * 2 - 0.4)) * dimple;
      var y = -Math.cos(theta) * 0.28 * dimple;
      pts.push(new THREE.Vector2(Math.max(0.001, r), y));
    }
    var geom = new THREE.LatheGeometry(pts, 28);
    geom.computeVertexNormals();
    return geom;
  }

  // Curved 3D Botanical Leaf Blade Geometry
  function createLeafBladeGeometry() {
    var shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.quadraticCurveTo(0.24, 0.25, 0.18, 0.62);
    shape.quadraticCurveTo(0.06, 0.86, 0, 0.96);
    shape.quadraticCurveTo(-0.06, 0.86, -0.18, 0.62);
    shape.quadraticCurveTo(-0.24, 0.25, 0, 0);

    var geom = new THREE.ExtrudeGeometry(shape, {
      depth: 0.025,
      bevelEnabled: true,
      bevelSegments: 3,
      steps: 1,
      bevelSize: 0.015,
      bevelThickness: 0.015,
      curveSegments: 24
    });
    // Add gentle natural arch along leaf length
    var pos = geom.attributes.position;
    for (var i = 0; i < pos.count; i++) {
      var y = pos.getY(i);
      var z = pos.getZ(i);
      pos.setZ(i, z - Math.pow(y, 1.8) * 0.18);
    }
    geom.computeVertexNormals();
    return geom;
  }

  // Flared Root Collar Buttress at ground level (LatheGeometry, 28 radial segments)
  function createRootCollarGeometry() {
    var pts = [];
    for (var i = 0; i <= 14; i++) {
      var t = i / 14;
      var r = 0.28 + Math.pow(1 - t, 2.2) * 0.72;
      var y = -0.35 + t * 0.95;
      pts.push(new THREE.Vector2(r, y));
    }
    var geom = new THREE.LatheGeometry(pts, 28);
    geom.computeVertexNormals();
    return geom;
  }

  // Plump Acorn-like Root Growth Bud Geometry (LatheGeometry, 24 segments)
  function createRootBudGeometry() {
    var pts = [];
    for (var i = 0; i <= 14; i++) {
      var t = i / 14;
      var r = Math.sin(t * Math.PI) * (0.28 + 0.08 * (1 - t));
      var y = (t - 0.5) * 0.62;
      pts.push(new THREE.Vector2(Math.max(0.001, r), y));
    }
    var geom = new THREE.LatheGeometry(pts, 24);
    geom.computeVertexNormals();
    return geom;
  }

  // Sky Dome vertical OKLCH gradient texture (1024x512)
  function createSkyGradientTexture(stageIndex) {
    var c = document.createElement('canvas');
    c.width = 1024;
    c.height = 512;
    var ctx = c.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, 0, 512);

    if (stageIndex >= 3) {
      // Finale: Radiant golden-cerulean sky above cloud sea
      grad.addColorStop(0.00, OKLCH.css(0.46, 0.145, 248));
      grad.addColorStop(0.32, OKLCH.css(0.64, 0.130, 228));
      grad.addColorStop(0.56, OKLCH.css(0.82, 0.095, 88));
      grad.addColorStop(0.75, OKLCH.css(0.72, 0.080, 65));
      grad.addColorStop(1.00, OKLCH.css(0.26, 0.045, 250));
    } else if (stageIndex === 2) {
      // Stage 2: Deep crisp sky blue with warm horizon
      grad.addColorStop(0.00, OKLCH.css(0.52, 0.140, 242));
      grad.addColorStop(0.38, OKLCH.css(0.70, 0.115, 224));
      grad.addColorStop(0.60, OKLCH.css(0.84, 0.065, 195));
      grad.addColorStop(1.00, OKLCH.css(0.28, 0.050, 55));
    } else {
      // Stage 1: Fresh morning meadow sky
      grad.addColorStop(0.00, OKLCH.css(0.58, 0.125, 236));
      grad.addColorStop(0.42, OKLCH.css(0.76, 0.095, 218));
      grad.addColorStop(0.62, OKLCH.css(0.86, 0.060, 110));
      grad.addColorStop(1.00, OKLCH.css(0.30, 0.055, 58));
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 512);

    var tex = new THREE.CanvasTexture(c);
    tex.encoding = THREE.sRGBEncoding;
    tex.needsUpdate = true;
    return tex;
  }

  function buildGameWorld(canvas) {
    var renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    var scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(OKLCH.hex(0.77, 0.055, 222), 0.0058);

    // PMREMGenerator + RoomEnvironment for PBR reflections on water, metal, crystal, and fruit
    var pmremGenerator = new THREE.PMREMGenerator(renderer);
    pmremGenerator.compileEquirectangularShader();
    var roomEnvScene = new THREE.RoomEnvironment();
    var envRenderTarget = pmremGenerator.fromScene(roomEnvScene, 0.04);
    scene.environment = envRenderTarget.texture;

    var camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 230);
    camera.position.set(0, -1.8, 17.5);
    camera.lookAt(0, -1.5, 0);

    // Generate all procedural PBR texture sets (map, bumpMap, roughnessMap)
    var tex = ProceduralTextures.createAll();

    // Registry of ALL materials (every PBR surface material carries map, bumpMap, roughnessMap)
    var materials = {
      matGroundMeadow: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.86, 0.07, 140),
        map: tex.groundGrass.map,
        bumpMap: tex.groundGrass.bumpMap,
        bumpScale: 0.08,
        roughnessMap: tex.groundGrass.roughnessMap,
        roughness: 0.82,
        metalness: 0.02
      }),
      matStrataShallow: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.82, 0.06, 65),
        map: tex.strataShallow.map,
        bumpMap: tex.strataShallow.bumpMap,
        bumpScale: 0.12,
        roughnessMap: tex.strataShallow.roughnessMap,
        roughness: 0.88,
        metalness: 0.02
      }),
      matStrataMid: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.80, 0.065, 48),
        map: tex.strataMid.map,
        bumpMap: tex.strataMid.bumpMap,
        bumpScale: 0.14,
        roughnessMap: tex.strataMid.roughnessMap,
        roughness: 0.86,
        metalness: 0.03
      }),
      matStrataDeep: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.76, 0.055, 255),
        map: tex.strataDeep.map,
        bumpMap: tex.strataDeep.bumpMap,
        bumpScale: 0.16,
        roughnessMap: tex.strataDeep.roughnessMap,
        roughness: 0.78,
        metalness: 0.08
      }),
      matDrySandBorder: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.78, 0.10, 74),
        map: tex.strataDrySand.map,
        bumpMap: tex.strataDrySand.bumpMap,
        bumpScale: 0.15,
        roughnessMap: tex.strataDrySand.roughnessMap,
        roughness: 0.94,
        metalness: 0.01
      }),
      matTreeBark: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.76, 0.085, 60),
        map: tex.treeBark.map,
        bumpMap: tex.treeBark.bumpMap,
        bumpScale: 0.11,
        roughnessMap: tex.treeBark.roughnessMap,
        roughness: 0.72,
        metalness: 0.04
      }),
      matRootWood: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.82, 0.095, 74),
        map: tex.rootWood.map,
        bumpMap: tex.rootWood.bumpMap,
        bumpScale: 0.07,
        roughnessMap: tex.rootWood.roughnessMap,
        roughness: 0.54,
        metalness: 0.05
      }),
      matRootBudTip: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.88, 0.15, 88),
        emissive: OKLCH.color(0.54, 0.14, 84),
        emissiveIntensity: 0.48,
        map: tex.crystalMetal.map,
        bumpMap: tex.crystalMetal.bumpMap,
        bumpScale: 0.03,
        roughnessMap: tex.crystalMetal.roughnessMap,
        roughness: 0.24,
        metalness: 0.08,
        clearcoat: 0.75,
        clearcoatRoughness: 0.18
      }),
      matBoulderStone: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.76, 0.03, 242),
        map: tex.boulderStone.map,
        bumpMap: tex.boulderStone.bumpMap,
        bumpScale: 0.12,
        roughnessMap: tex.boulderStone.roughnessMap,
        roughness: 0.68,
        metalness: 0.06
      }),
      matWaterAmber: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.76, 0.17, 78),
        emissive: OKLCH.color(0.46, 0.14, 75),
        emissiveIntensity: 0.36,
        map: tex.waterSurface.map,
        bumpMap: tex.waterSurface.bumpMap,
        bumpScale: 0.05,
        roughnessMap: tex.waterSurface.roughnessMap,
        roughness: 0.09,
        metalness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.89
      }),
      matWaterAzure: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.72, 0.16, 228),
        emissive: OKLCH.color(0.42, 0.13, 228),
        emissiveIntensity: 0.34,
        map: tex.waterSurface.map,
        bumpMap: tex.waterSurface.bumpMap,
        bumpScale: 0.05,
        roughnessMap: tex.waterSurface.roughnessMap,
        roughness: 0.08,
        metalness: 0.15,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.89
      }),
      matWaterBerry: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.68, 0.19, 355),
        emissive: OKLCH.color(0.40, 0.15, 355),
        emissiveIntensity: 0.36,
        map: tex.waterSurface.map,
        bumpMap: tex.waterSurface.bumpMap,
        bumpScale: 0.05,
        roughnessMap: tex.waterSurface.roughnessMap,
        roughness: 0.09,
        metalness: 0.14,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
        transparent: true,
        opacity: 0.89
      }),
      matWaterGreatLake: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.78, 0.15, 198),
        emissive: OKLCH.color(0.48, 0.14, 195),
        emissiveIntensity: 0.46,
        map: tex.waterSurface.map,
        bumpMap: tex.waterSurface.bumpMap,
        bumpScale: 0.06,
        roughnessMap: tex.waterSurface.roughnessMap,
        roughness: 0.06,
        metalness: 0.22,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        transparent: true,
        opacity: 0.92
      }),
      matLeafCanopy: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.84, 0.09, 138),
        map: tex.leafCanopy.map,
        bumpMap: tex.leafCanopy.bumpMap,
        bumpScale: 0.05,
        roughnessMap: tex.leafCanopy.roughnessMap,
        roughness: 0.46,
        metalness: 0.03,
        side: THREE.DoubleSide
      }),
      matFruitStar: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.84, 0.18, 84),
        emissive: OKLCH.color(0.52, 0.15, 82),
        emissiveIntensity: 0.44,
        map: tex.crystalMetal.map,
        bumpMap: tex.crystalMetal.bumpMap,
        bumpScale: 0.03,
        roughnessMap: tex.crystalMetal.roughnessMap,
        roughness: 0.18,
        metalness: 0.28,
        clearcoat: 0.88
      }),
      matFruitDew: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.76, 0.16, 224),
        emissive: OKLCH.color(0.44, 0.13, 224),
        emissiveIntensity: 0.36,
        map: tex.crystalMetal.map,
        bumpMap: tex.crystalMetal.bumpMap,
        bumpScale: 0.03,
        roughnessMap: tex.crystalMetal.roughnessMap,
        roughness: 0.12,
        metalness: 0.20,
        clearcoat: 1.0
      }),
      matFruitApple: new THREE.MeshPhysicalMaterial({
        color: OKLCH.color(0.64, 0.21, 22),
        emissive: OKLCH.color(0.32, 0.14, 18),
        emissiveIntensity: 0.25,
        map: tex.crystalMetal.map,
        bumpMap: tex.crystalMetal.bumpMap,
        bumpScale: 0.03,
        roughnessMap: tex.crystalMetal.roughnessMap,
        roughness: 0.20,
        metalness: 0.10,
        clearcoat: 0.92
      }),
      matBrassMetal: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.78, 0.14, 82),
        map: tex.crystalMetal.map,
        bumpMap: tex.crystalMetal.bumpMap,
        bumpScale: 0.04,
        roughnessMap: tex.crystalMetal.roughnessMap,
        roughness: 0.24,
        metalness: 0.88
      }),
      matPlushCloth: new THREE.MeshStandardMaterial({
        color: OKLCH.color(0.92, 0.02, 85),
        map: tex.plushCloth.map,
        bumpMap: tex.plushCloth.bumpMap,
        bumpScale: 0.06,
        roughnessMap: tex.plushCloth.roughnessMap,
        roughness: 0.82,
        metalness: 0.0
      }),
      matContactShadow: new THREE.MeshBasicMaterial({
        map: tex.contactShadow,
        transparent: true,
        depthWrite: false,
        opacity: 0.78
      }),
      matSkyDome: new THREE.MeshBasicMaterial({
        map: createSkyGradientTexture(1),
        side: THREE.BackSide,
        fog: false,
        depthWrite: false
      })
    };

    // Lighting: DirectionalLight with 2048x2048 PCFSoftShadowMap + warm earth/sky fill
    var sunLight = new THREE.DirectionalLight(OKLCH.color(0.96, 0.04, 84), 1.32);
    sunLight.position.set(14, 24, 18);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 78;
    sunLight.shadow.camera.left = -20;
    sunLight.shadow.camera.right = 20;
    sunLight.shadow.camera.top = 28;
    sunLight.shadow.camera.bottom = -30;
    sunLight.shadow.bias = -0.0005;
    scene.add(sunLight);

    var hemiLight = new THREE.HemisphereLight(
      OKLCH.color(0.86, 0.07, 225),
      OKLCH.color(0.50, 0.08, 62),
      0.68
    );
    scene.add(hemiLight);

    // Warm subterranean fill light so underground cutaway stays cheerful & rich in contrast
    var cavernLight = new THREE.PointLight(OKLCH.color(0.82, 0.10, 195), 0.75, 36, 1.5);
    cavernLight.position.set(0, -18, 9);
    scene.add(cavernLight);

    // Sky Dome
    var skyDome = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 24), materials.matSkyDome);
    scene.add(skyDome);

    // Helper for placing radial contact shadows (AO grounding patches)
    var contactShadowGeom = new THREE.CircleGeometry(1.0, 28);
    function addContactShadow(parent, x, y, z, rx, rz, rotX, opacityScale) {
      var m = materials.matContactShadow;
      if (opacityScale && opacityScale !== 1) {
        m = materials.matContactShadow.clone();
        m.opacity = 0.78 * opacityScale;
      }
      var disc = new THREE.Mesh(contactShadowGeom, m);
      disc.position.set(x, y, z);
      disc.rotation.x = rotX !== undefined ? rotX : -Math.PI * 0.5;
      disc.scale.set(rx, rz, 1);
      parent.add(disc);
      return disc;
    }

    // 1. Meadow Top Island & Distant Hills (for atmospheric fog depth)
    var environmentGroup = new THREE.Group();
    scene.add(environmentGroup);

    var meadowShape = createRoundedRectShape(27.0, 10.6, 1.8);
    var meadowGeom = new THREE.ExtrudeGeometry(meadowShape, {
      depth: 0.75,
      bevelEnabled: true,
      bevelSegments: 5,
      steps: 1,
      bevelSize: 0.32,
      bevelThickness: 0.28,
      curveSegments: 24
    });
    meadowGeom.rotateX(Math.PI * 0.5);
    var meadowUV = meadowGeom.attributes.uv;
    for (var mu = 0; mu < meadowUV.count; mu++) {
      meadowUV.setXY(mu, meadowUV.getX(mu) * 0.08, meadowUV.getY(mu) * 0.08);
    }
    meadowGeom.computeVertexNormals();

    var meadowMesh = new THREE.Mesh(meadowGeom, materials.matGroundMeadow);
    meadowMesh.position.set(0, 0.36, -0.5);
    meadowMesh.receiveShadow = true;
    meadowMesh.castShadow = true;
    environmentGroup.add(meadowMesh);

    // Distant rolling hills in background fog
    var hillCoords = [
      { x: -24, y: -2, z: -32, r: 16, sy: 0.55 },
      { x: 18, y: -3, z: -38, r: 20, sy: 0.52 },
      { x: -4, y: -4, z: -48, r: 26, sy: 0.48 }
    ];
    hillCoords.forEach(function (h) {
      var hill = new THREE.Mesh(new THREE.SphereGeometry(h.r, 28, 20), materials.matGroundMeadow);
      hill.position.set(h.x, h.y, h.z);
      hill.scale.set(1.3, h.sy, 0.8);
      hill.receiveShadow = true;
      environmentGroup.add(hill);
    });

    // Brushed Brass Sanctuary Ring & Tree Root Collar + Contact Shadow on Meadow
    var brassRing = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.11, 24, 36), materials.matBrassMetal);
    brassRing.rotation.x = Math.PI * 0.5;
    brassRing.position.set(0, 0.41, 0);
    brassRing.castShadow = true;
    brassRing.receiveShadow = true;
    environmentGroup.add(brassRing);

    var rootCollar = new THREE.Mesh(createRootCollarGeometry(), materials.matTreeBark);
    rootCollar.position.set(0, 0.35, 0);
    rootCollar.castShadow = true;
    rootCollar.receiveShadow = true;
    environmentGroup.add(rootCollar);
    addContactShadow(environmentGroup, 0, 0.39, 0, 2.3, 2.3, -Math.PI * 0.5, 1.0);

    // 2. Three 3D Cutaway Underground Strata Diorama Blocks
    // Stage 1: Shallow Loam (y = 0 to -7.5)
    var strata1Geom = createCutawayStrataGeometry(25.6, 9.6, 7.3, 1.9);
    var strata1Mesh = new THREE.Mesh(strata1Geom, materials.matStrataShallow);
    strata1Mesh.position.set(0, -0.1, -0.5);
    strata1Mesh.receiveShadow = true;
    strata1Mesh.castShadow = true;
    environmentGroup.add(strata1Mesh);

    // Stage 2: Rocky Terracotta Clay (y = -7.5 to -17.5)
    var strata2Geom = createCutawayStrataGeometry(25.8, 9.8, 9.8, 2.0);
    var strata2Mesh = new THREE.Mesh(strata2Geom, materials.matStrataMid);
    strata2Mesh.position.set(0, -7.6, -0.5);
    strata2Mesh.receiveShadow = true;
    strata2Mesh.castShadow = true;
    environmentGroup.add(strata2Mesh);

    // Stage 3: Deep Mineral Cavern Bedrock (y = -17.5 to -28.5)
    var strata3Geom = createCutawayStrataGeometry(26.0, 10.0, 11.0, 2.1);
    var strata3Mesh = new THREE.Mesh(strata3Geom, materials.matStrataDeep);
    strata3Mesh.position.set(0, -17.6, -0.5);
    strata3Mesh.receiveShadow = true;
    strata3Mesh.castShadow = true;
    environmentGroup.add(strata3Mesh);

    // Solid Cavern Floor Slab at y = -28.5
    var floorShape = createRoundedRectShape(26.4, 10.4, 1.5);
    var floorGeom = new THREE.ExtrudeGeometry(floorShape, {
      depth: 1.2,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.25,
      bevelThickness: 0.25,
      curveSegments: 24
    });
    floorGeom.rotateX(Math.PI * 0.5);
    var floorMesh = new THREE.Mesh(floorGeom, materials.matStrataDeep);
    floorMesh.position.set(0, -28.5, -0.5);
    floorMesh.receiveShadow = true;
    environmentGroup.add(floorMesh);

    // Outer Dry Desert-Sand Border Columns (|x| >= 12.2 visual warning zone for dry over-strain)
    [-13.4, 13.4].forEach(function (bx) {
      var dryCol = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 28.2, 24, 1), materials.matDrySandBorder);
      dryCol.position.set(bx, -14.1, 1.2);
      dryCol.castShadow = true;
      dryCol.receiveShadow = true;
      environmentGroup.add(dryCol);
    });

    // 3. Rounded Boulders (16 sculpted 3D collision boulders in Stage 2 & Stage 3)
    var boulderDefs = [
      // Stage 2 boulders requiring curvy detours
      { x: -3.4, y: -9.0, z: 0.1, r: 1.28 },
      { x: 0.2, y: -8.8, z: 0.2, r: 1.34 },
      { x: 3.8, y: -9.2, z: -0.1, r: 1.26 },
      { x: -8.6, y: -9.8, z: 0.2, r: 1.15 },
      { x: 8.8, y: -10.0, z: 0.1, r: 1.18 },
      { x: -4.2, y: -12.6, z: 0.2, r: 1.22 },
      { x: 4.1, y: -12.8, z: -0.1, r: 1.24 },
      { x: -2.2, y: -15.6, z: 0.1, r: 1.32 },
      { x: 2.5, y: -15.8, z: 0.2, r: 1.30 },
      { x: -7.4, y: -16.0, z: -0.1, r: 1.20 },
      { x: 7.5, y: -16.1, z: 0.1, r: 1.22 },
      // Stage 3 deep cavern arch boulders & hidden-spring guard rocks
      { x: -5.4, y: -19.2, z: 0.1, r: 1.42 },
      { x: -0.2, y: -19.0, z: 0.2, r: 1.46 },
      { x: 5.2, y: -19.3, z: -0.1, r: 1.40 },
      { x: -6.4, y: -22.2, z: 0.2, r: 1.18 },
      { x: 6.2, y: -22.6, z: 0.1, r: 1.24 }
    ];

    var boulders = [];
    boulderDefs.forEach(function (bd, idx) {
      var bGeom = createSculptedBoulderGeometry(bd.r, idx + 1.7);
      var bMesh = new THREE.Mesh(bGeom, materials.matBoulderStone);
      bMesh.position.set(bd.x, bd.y, bd.z);
      bMesh.castShadow = true;
      bMesh.receiveShadow = true;
      environmentGroup.add(bMesh);

      // Contact shadow on back strata wall & underneath boulder
      addContactShadow(environmentGroup, bd.x, bd.y, -2.55, bd.r * 1.45, bd.r * 1.25, 0, 0.85);

      boulders.push({
        id: idx,
        mesh: bMesh,
        center: new THREE.Vector3(bd.x, bd.y, bd.z),
        radius: bd.r,
        bounceTimer: 0
      });
    });

    // 4. Seven Underground 3D Water Pockets across the 3 Stages (exact Turn-1 counts: 2 + 3 + 2 = 7)
    var waterPocketDefs = [
      // Stage 1: Shallow soft soil (2 small puddles)
      { id: 'P1_SHALLOW_LEFT', stage: 1, type: 'AZURE', x: -3.5, y: -4.1, z: 0.2, rx: 1.32, matKey: 'matWaterAzure', pipClass: 'filled-azure' },
      { id: 'P2_SHALLOW_RIGHT', stage: 1, type: 'AMBER', x: 3.5, y: -4.4, z: 0.1, rx: 1.32, matKey: 'matWaterAmber', pipClass: 'filled-amber' },
      // Stage 2: Rocky mid-strata (3 distinct specialty colored pools: Amber left, Azure center, Berry right)
      { id: 'P3_MID_AMBER', stage: 2, type: 'AMBER', x: -7.1, y: -12.4, z: 0.2, rx: 1.56, matKey: 'matWaterAmber', pipClass: 'filled-amber' },
      { id: 'P4_MID_AZURE', stage: 2, type: 'AZURE', x: 0.0, y: -13.1, z: 0.1, rx: 1.58, matKey: 'matWaterAzure', pipClass: 'filled-azure' },
      { id: 'P5_MID_BERRY', stage: 2, type: 'BERRY', x: 7.1, y: -12.5, z: 0.2, rx: 1.56, matKey: 'matWaterBerry', pipClass: 'filled-berry' },
      // Stage 3: Deep cavern aquifer (1 great underground lake + 1 hidden small spring)
      { id: 'P6_DEEP_GREAT_LAKE', stage: 3, type: 'GREAT_LAKE', x: 0.0, y: -24.2, z: 0.2, rx: 3.85, isGreatLake: true, matKey: 'matWaterGreatLake', pipClass: 'filled-lake' },
      { id: 'P7_DEEP_HIDDEN_SPRING', stage: 3, type: 'HIDDEN_SPRING', x: -8.9, y: -21.8, z: 0.1, rx: 1.38, isHiddenSpring: true, matKey: 'matWaterGreatLake', pipClass: 'filled-lake' }
    ];

    var waterPockets = [];
    waterPocketDefs.forEach(function (wd, idx) {
      var pGroup = new THREE.Group();
      pGroup.position.set(wd.x, wd.y, wd.z);
      environmentGroup.add(pGroup);

      // Stone basin cradle (LatheGeometry, 32 segments)
      var basin = new THREE.Mesh(createWaterBasinGeometry(wd.rx, wd.isGreatLake ? 1.55 : 0.95), materials.matBoulderStone);
      basin.scale.set(1.0, 1.0, 0.68);
      basin.castShadow = true;
      basin.receiveShadow = true;
      pGroup.add(basin);

      addContactShadow(pGroup, 0, -0.2, -1.5, wd.rx * 1.35, 1.1, 0, 0.9);

      // 3D volumetric water pillow inside basin (32x24 sphere scaled smoothly)
      var waterGeom = new THREE.SphereGeometry(wd.rx * 0.92, 32, 24);
      var waterMesh = new THREE.Mesh(waterGeom, materials[wd.matKey]);
      waterMesh.scale.set(1.0, wd.isGreatLake ? 0.36 : 0.44, 0.64);
      waterMesh.position.y = 0.06;
      pGroup.add(waterMesh);

      // Shimmering ripple torus halo
      var rippleRing = new THREE.Mesh(
        new THREE.TorusGeometry(wd.rx * 0.72, 0.045, 20, 32),
        materials[wd.matKey]
      );
      rippleRing.rotation.x = Math.PI * 0.42;
      rippleRing.position.set(0, 0.24, 0.12);
      pGroup.add(rippleRing);

      waterPockets.push({
        index: idx,
        id: wd.id,
        stage: wd.stage,
        type: wd.type,
        isGreatLake: !!wd.isGreatLake,
        isHiddenSpring: !!wd.isHiddenSpring,
        pipClass: wd.pipClass,
        center: new THREE.Vector3(wd.x, wd.y, wd.z),
        radius: wd.rx,
        group: pGroup,
        waterMesh: waterMesh,
        rippleRing: rippleRing,
        state: 'FULL', // 'FULL' -> 'DRAINING' -> 'ABSORBED'
        fillLevel: 1.0
      });
    });

    // 5. Two Cute Sleeping Plush Toy-Mole Figurines in cozy side alcoves (zero worms/insects!)
    var sleepingMoles = [];
    [
      { x: -9.5, y: -6.2, z: -0.6, rotY: 0.35 },
      { x: 9.4, y: -19.6, z: -0.5, rotY: -0.4 }
    ].forEach(function (mc) {
      var moleGroup = new THREE.Group();
      moleGroup.position.set(mc.x, mc.y, mc.z);
      moleGroup.rotation.y = mc.rotY;
      environmentGroup.add(moleGroup);

      // Chubby plush body (24x24 sphere)
      var body = new THREE.Mesh(new THREE.SphereGeometry(0.68, 28, 24), materials.matPlushCloth);
      body.scale.set(1.05, 0.88, 0.95);
      body.castShadow = true;
      moleGroup.add(body);

      // Cozy brass miner helmet (28x20 hemisphere)
      var helmet = new THREE.Mesh(new THREE.SphereGeometry(0.52, 28, 20, 0, Math.PI * 2, 0, Math.PI * 0.52), materials.matBrassMetal);
      helmet.position.set(0, 0.34, 0.05);
      helmet.rotation.x = -0.18;
      helmet.castShadow = true;
      moleGroup.add(helmet);

      // Helmet brim torus
      var brim = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.06, 20, 28), materials.matBrassMetal);
      brim.rotation.x = Math.PI * 0.5 - 0.18;
      brim.position.set(0, 0.35, 0.05);
      moleGroup.add(brim);

      // Cute round pink nose (apple material)
      var nose = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 18), materials.matFruitApple);
      nose.position.set(0, 0.05, 0.64);
      moleGroup.add(nose);

      // Woven scarf torus
      var scarf = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.10, 20, 28), materials.matFruitStar);
      scarf.rotation.x = Math.PI * 0.5;
      scarf.position.set(0, -0.18, 0.02);
      moleGroup.add(scarf);

      addContactShadow(moleGroup, 0, -0.58, 0, 0.95, 0.85, -Math.PI * 0.5, 0.95);
      sleepingMoles.push(moleGroup);
    });

    // 6. InstancedMesh Decorations & Plant Elements
    var dummy = new THREE.Object3D();

    // 6a. Meadow Grass Tufts (180 instances)
    var grassBladeGeom = createLeafBladeGeometry();
    var grassInstanced = new THREE.InstancedMesh(grassBladeGeom, materials.matLeafCanopy, INSTANCE_COUNTS.GRASS_TUFTS);
    grassInstanced.castShadow = true;
    grassInstanced.receiveShadow = true;
    for (var gi = 0; gi < INSTANCE_COUNTS.GRASS_TUFTS; gi++) {
      var ga = (gi * 2.39996);
      var gr = 1.9 + ((gi * 37) % 100) / 100 * 10.2;
      var gx = Math.cos(ga) * gr;
      var gz = Math.sin(ga) * (gr * 0.34) - 0.4;
      dummy.position.set(gx, 0.36, gz);
      dummy.rotation.set((gi % 5 - 2) * 0.08, ga, (gi % 7 - 3) * 0.1);
      var gs = 0.42 + (gi % 6) * 0.09;
      dummy.scale.set(gs, gs * 0.9, gs);
      dummy.updateMatrix();
      grassInstanced.setMatrixAt(gi, dummy.matrix);
    }
    grassInstanced.instanceMatrix.needsUpdate = true;
    environmentGroup.add(grassInstanced);

    // 6b. Underground Decorative Pebbles (90 instances, 24x18 spheres)
    var pebbleGeom = new THREE.SphereGeometry(0.18, 24, 18);
    var pebbleInstanced = new THREE.InstancedMesh(pebbleGeom, materials.matBoulderStone, INSTANCE_COUNTS.PEBBLES);
    for (var pi = 0; pi < INSTANCE_COUNTS.PEBBLES; pi++) {
      var px = -10.2 + ((pi * 73) % 204) / 10.0;
      var py = -1.6 - ((pi * 41) % 255) / 10.0;
      var pz = -2.35 + ((pi * 19) % 20) / 15.0;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(pi * 0.5, pi * 0.9, pi * 0.3);
      var ps = 0.65 + (pi % 5) * 0.25;
      dummy.scale.set(ps * 1.2, ps * 0.85, ps * 0.9);
      dummy.updateMatrix();
      pebbleInstanced.setMatrixAt(pi, dummy.matrix);
    }
    pebbleInstanced.instanceMatrix.needsUpdate = true;
    environmentGroup.add(pebbleInstanced);

    // 6c. Deep Cavern Sparkling Crystals (36 instances, 24-seg faceted cones/cylinders)
    var crystalGeom = new THREE.CylinderGeometry(0.03, 0.20, 0.85, 24, 1);
    var crystalInstanced = new THREE.InstancedMesh(crystalGeom, materials.matFruitStar, INSTANCE_COUNTS.CRYSTALS);
    for (var ci = 0; ci < INSTANCE_COUNTS.CRYSTALS; ci++) {
      var clusterIdx = Math.floor(ci / 3);
      var cx = -10.0 + (clusterIdx * 1.85);
      var cy = -18.2 - (clusterIdx % 4) * 2.3;
      var cz = -2.1 + (ci % 3) * 0.25;
      dummy.position.set(cx + (ci % 3 - 1) * 0.18, cy, cz);
      dummy.rotation.set((ci % 3 - 1) * 0.32, ci * 1.1, (ci % 2 === 0 ? 1 : -1) * 0.28);
      var cs = 0.65 + (ci % 4) * 0.22;
      dummy.scale.set(cs, cs, cs);
      dummy.updateMatrix();
      crystalInstanced.setMatrixAt(ci, dummy.matrix);
    }
    crystalInstanced.instanceMatrix.needsUpdate = true;
    environmentGroup.add(crystalInstanced);

    // 6d. World Tree Leaves InstancedMesh (1200 instances) + 3x Fruit InstancedMeshes (120x3 = 360 instances)
    var leafGeom = createLeafBladeGeometry();
    var leafInstanced = new THREE.InstancedMesh(leafGeom, materials.matLeafCanopy, INSTANCE_COUNTS.LEAVES);
    leafInstanced.castShadow = true;
    leafInstanced.receiveShadow = true;
    leafInstanced.frustumCulled = false;
    leafInstanced.count = 0;
    scene.add(leafInstanced);

    var starFruitInstanced = new THREE.InstancedMesh(createStarFruitGeometry(), materials.matFruitStar, INSTANCE_COUNTS.FRUIT_STAR);
    starFruitInstanced.castShadow = true;
    starFruitInstanced.frustumCulled = false;
    starFruitInstanced.count = 0;
    scene.add(starFruitInstanced);

    var dewFruitInstanced = new THREE.InstancedMesh(createDewFruitGeometry(), materials.matFruitDew, INSTANCE_COUNTS.FRUIT_DEW);
    dewFruitInstanced.castShadow = true;
    dewFruitInstanced.frustumCulled = false;
    dewFruitInstanced.count = 0;
    scene.add(dewFruitInstanced);

    var appleFruitInstanced = new THREE.InstancedMesh(createAppleFruitGeometry(), materials.matFruitApple, INSTANCE_COUNTS.FRUIT_APPLE);
    appleFruitInstanced.castShadow = true;
    appleFruitInstanced.frustumCulled = false;
    appleFruitInstanced.count = 0;
    scene.add(appleFruitInstanced);

    // 6e. Flowing Luminous Sap Droplets inside Roots (96 instances)
    var sapDropletInstanced = new THREE.InstancedMesh(createDewFruitGeometry(), materials.matFruitDew, INSTANCE_COUNTS.SAP_DROPLETS);
    sapDropletInstanced.frustumCulled = false;
    sapDropletInstanced.count = 0;
    scene.add(sapDropletInstanced);

    // 6f. Sky Accumulations: Puffy 3D Cloud Sea Ring (24 instances), Perched Cute Birds, and 3D Rainbow Arch
    var skyDecorGroup = new THREE.Group();
    scene.add(skyDecorGroup);

    var cloudPuffGeom = new THREE.SphereGeometry(1.6, 28, 22);
    var cloudInstanced = new THREE.InstancedMesh(cloudPuffGeom, materials.matPlushCloth, INSTANCE_COUNTS.CLOUDS);
    cloudInstanced.frustumCulled = false;
    cloudInstanced.visible = false;
    for (var cli = 0; cli < INSTANCE_COUNTS.CLOUDS; cli++) {
      var ca = (cli / INSTANCE_COUNTS.CLOUDS) * Math.PI * 2;
      var cr = 9.5 + (cli % 3) * 3.2;
      dummy.position.set(Math.cos(ca) * cr, 12.8 + (cli % 4) * 1.1, Math.sin(ca) * cr * 0.65 - 2.0);
      dummy.rotation.set(0, ca, 0);
      dummy.scale.set(1.55 + (cli % 3) * 0.35, 0.72, 1.05);
      dummy.updateMatrix();
      cloudInstanced.setMatrixAt(cli, dummy.matrix);
    }
    cloudInstanced.instanceMatrix.needsUpdate = true;
    skyDecorGroup.add(cloudInstanced);

    // 3D Multi-band Rainbow Arch (appears in Stage 3 Finale)
    var rainbowGroup = new THREE.Group();
    rainbowGroup.position.set(0, 2.0, -10.5);
    rainbowGroup.visible = false;
    var rainbowSpecs = [
      { r: 19.5, mat: materials.matFruitApple },
      { r: 18.8, mat: materials.matFruitStar },
      { r: 18.1, mat: materials.matLeafCanopy },
      { r: 17.4, mat: materials.matFruitDew }
    ];
    rainbowSpecs.forEach(function (rb) {
      var arch = new THREE.Mesh(new THREE.TorusGeometry(rb.r, 0.34, 24, 48, Math.PI), rb.mat);
      rainbowGroup.add(arch);
    });
    skyDecorGroup.add(rainbowGroup);

    // Cute 3D Perched/Circling Birds (appear at Stage 2+)
    var birdsGroup = new THREE.Group();
    birdsGroup.visible = false;
    skyDecorGroup.add(birdsGroup);
    var birds = [];
    for (var bi = 0; bi < 4; bi++) {
      var bGrp = new THREE.Group();
      var bBody = new THREE.Mesh(new THREE.SphereGeometry(0.32, 24, 18), materials.matPlushCloth);
      bBody.scale.set(1.25, 0.92, 0.9);
      bGrp.add(bBody);
      var bWingL = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 16), materials.matFruitDew);
      bWingL.scale.set(0.35, 0.8, 1.35);
      bWingL.position.set(0, 0.06, 0.28);
      bGrp.add(bWingL);
      var bWingR = bWingL.clone();
      bWingR.position.z = -0.28;
      bGrp.add(bWingR);
      var bBeak = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.09, 0.22, 24), materials.matFruitStar);
      bBeak.rotation.z = -Math.PI * 0.5;
      bBeak.position.set(0.42, 0.02, 0);
      bGrp.add(bBeak);
      birdsGroup.add(bGrp);
      birds.push({ group: bGrp, wingL: bWingL, wingR: bWingR, phase: bi * 1.57 });
    }

    // 7. Dynamic Groups for L-System World Tree, Underground Roots, and Dormant Seed Pod (for Failure State)
    var worldTreeGroup = new THREE.Group();
    scene.add(worldTreeGroup);

    var rootNetworkGroup = new THREE.Group();
    scene.add(rootNetworkGroup);

    // Cute Curled Dormant Seed-Pod + Floating Sleepy Bubbles (shown ONLY on un-autocorrected Failure State)
    var dormantFailureGroup = new THREE.Group();
    dormantFailureGroup.position.set(0, 0.65, 0.3);
    dormantFailureGroup.visible = false;
    scene.add(dormantFailureGroup);

    var dormantSeedBall = new THREE.Mesh(new THREE.SphereGeometry(0.62, 28, 24), materials.matDrySandBorder);
    dormantSeedBall.scale.set(1.15, 0.86, 1.0);
    dormantSeedBall.castShadow = true;
    dormantFailureGroup.add(dormantSeedBall);

    var dormantLeafCap = new THREE.Mesh(createLeafBladeGeometry(), materials.matRootWood);
    dormantLeafCap.position.set(0, 0.45, 0);
    dormantLeafCap.rotation.z = 0.6;
    dormantFailureGroup.add(dormantLeafCap);

    var sleepBubbles = [];
    for (var sbi = 0; sbi < 3; sbi++) {
      var bub = new THREE.Mesh(new THREE.SphereGeometry(0.14 + sbi * 0.06, 24, 18), materials.matPlushCloth);
      bub.position.set(0.4 + sbi * 0.35, 0.65 + sbi * 0.48, 0.2);
      dormantFailureGroup.add(bub);
      sleepBubbles.push(bub);
    }

    // Shared high-segment geometries for dynamic L-system branches & roots
    var sharedGeoms = {
      unitCylinder: new THREE.CylinderGeometry(1, 1, 1, 24, 1),
      jointSphere: new THREE.SphereGeometry(1, 24, 18),
      rootBud: createRootBudGeometry(),
      tipHaloTorus: new THREE.TorusGeometry(0.52, 0.06, 20, 32)
    };
    // Shift unitCylinder so base sits at y=0 and top sits at y=1 for clean L-system bone placement
    sharedGeoms.unitCylinder.translate(0, 0.5, 0);

    return {
      renderer: renderer,
      scene: scene,
      camera: camera,
      textures: tex,
      materials: materials,
      sharedGeoms: sharedGeoms,
      INSTANCE_COUNTS: INSTANCE_COUNTS,
      sunLight: sunLight,
      cavernLight: cavernLight,
      skyDome: skyDome,
      updateSkyStage: function (stageNum) {
        if (materials.matSkyDome.map) materials.matSkyDome.map.dispose();
        materials.matSkyDome.map = createSkyGradientTexture(stageNum);
        materials.matSkyDome.needsUpdate = true;
      },
      boulders: boulders,
      waterPockets: waterPockets,
      sleepingMoles: sleepingMoles,
      leafInstanced: leafInstanced,
      starFruitInstanced: starFruitInstanced,
      dewFruitInstanced: dewFruitInstanced,
      appleFruitInstanced: appleFruitInstanced,
      sapDropletInstanced: sapDropletInstanced,
      cloudInstanced: cloudInstanced,
      rainbowGroup: rainbowGroup,
      birdsGroup: birdsGroup,
      birds: birds,
      worldTreeGroup: worldTreeGroup,
      rootNetworkGroup: rootNetworkGroup,
      dormantFailureGroup: dormantFailureGroup,
      sleepBubbles: sleepBubbles
    };
  }

  global.GameWorldBuilder = {
    INSTANCE_COUNTS: INSTANCE_COUNTS,
    build: buildGameWorld
  };
})(window);
