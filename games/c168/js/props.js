// js/props.js
// High-segment smoothed 3D geometry builders (RoundedBox, LatheGeometry, ExtrudeGeometry, 24+ seg spheres, InstancedMesh, AO contact shadows)

(function (global) {
  'use strict';

  const OK = global.OKLCH;

  // Analytically filleted RoundedBoxGeometry (watertight, continuous outward normals, preserved UVs)
  function createRoundedBoxGeometry(width, height, depth, radius, smoothness) {
    const segs = Math.max(3, smoothness || 5);
    const r = Math.min(radius, width * 0.48, height * 0.48, depth * 0.48);
    const geo = new THREE.BoxGeometry(width, height, depth, segs * 2 + 2, segs * 2 + 2, segs * 2 + 2);
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;

    const ix = Math.max(0.0001, width * 0.5 - r);
    const iy = Math.max(0.0001, height * 0.5 - r);
    const iz = Math.max(0.0001, depth * 0.5 - r);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);

      const cx = Math.max(-ix, Math.min(ix, x));
      const cy = Math.max(-iy, Math.min(iy, y));
      const cz = Math.max(-iz, Math.min(iz, z));

      let dx = x - cx;
      let dy = y - cy;
      let dz = z - cz;
      const len = Math.hypot(dx, dy, dz);

      if (len > 1e-6) {
        dx /= len;
        dy /= len;
        dz /= len;
        pos.setXYZ(i, cx + dx * r, cy + dy * r, cz + dz * r);
        norm.setXYZ(i, dx, dy, dz);
      }
    }

    pos.needsUpdate = true;
    norm.needsUpdate = true;
    geo.computeBoundingSphere();
    return geo;
  }

  // Paint uniform or gradient vertex color onto any BufferGeometry (for vertexColors: true materials)
  function paintGeometryColor(geo, r, g, b) {
    const count = geo.attributes.position.count;
    const cols = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      cols[i * 3] = r;
      cols[i * 3 + 1] = g;
      cols[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    return geo;
  }

  function makeContactShadow(shadowTex, rx, rz, opacity) {
    const geo = new THREE.PlaneGeometry(rx * 2, rz * 2);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: opacity !== undefined ? opacity : 0.65,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.008;
    mesh.renderOrder = 1;
    return mesh;
  }

  // Turned Hardwood Mallet (LatheGeometry 32 segments + Brass Torus bands)
  function buildWoodenMallet(materials) {
    const group = new THREE.Group();

    // Barrel mallet head via LatheGeometry
    const headPts = [
      new THREE.Vector2(0.00, -0.26),
      new THREE.Vector2(0.14, -0.26),
      new THREE.Vector2(0.175, -0.22),
      new THREE.Vector2(0.195, -0.10),
      new THREE.Vector2(0.202, 0.00),
      new THREE.Vector2(0.195, 0.10),
      new THREE.Vector2(0.175, 0.22),
      new THREE.Vector2(0.14, 0.26),
      new THREE.Vector2(0.00, 0.26)
    ];
    const headGeo = new THREE.LatheGeometry(headPts, 32);
    headGeo.rotateZ(Math.PI / 2);
    const headMesh = new THREE.Mesh(headGeo, materials.wood_timber);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    group.add(headMesh);

    // Twin turned brass reinforcing bands
    const bandGeo = new THREE.TorusGeometry(0.186, 0.018, 24, 32);
    bandGeo.rotateY(Math.PI / 2);
    const bandL = new THREE.Mesh(bandGeo, materials.brass_metal);
    bandL.position.x = -0.16;
    bandL.castShadow = true;
    const bandR = new THREE.Mesh(bandGeo, materials.brass_metal);
    bandR.position.x = 0.16;
    bandR.castShadow = true;
    group.add(bandL, bandR);

    // Turned ash handle via LatheGeometry
    const handlePts = [
      new THREE.Vector2(0.00, 0.00),
      new THREE.Vector2(0.048, 0.02),
      new THREE.Vector2(0.040, 0.24),
      new THREE.Vector2(0.044, 0.52),
      new THREE.Vector2(0.056, 0.68),
      new THREE.Vector2(0.042, 0.74),
      new THREE.Vector2(0.00, 0.75)
    ];
    const handleGeo = new THREE.LatheGeometry(handlePts, 28);
    const handleMesh = new THREE.Mesh(handleGeo, materials.wood_timber);
    handleMesh.position.y = 0.14;
    handleMesh.castShadow = true;
    group.add(handleMesh);

    // Forged iron top wedge cap
    const capGeo = new THREE.CylinderGeometry(0.045, 0.05, 0.04, 28);
    const capMesh = new THREE.Mesh(capGeo, materials.forged_metal);
    capMesh.position.y = -0.20;
    group.add(capMesh);

    return group;
  }

  // Mason's Bolster Chisel for live cut preview (LatheGeometry grip + Beveled ExtrudeGeometry iron blade)
  function buildMasonChisel(materials) {
    const group = new THREE.Group();

    // Beveled wide bolster blade
    const shape = new THREE.Shape();
    shape.moveTo(-0.18, 0.0);
    shape.lineTo(0.18, 0.0);
    shape.lineTo(0.09, 0.26);
    shape.lineTo(-0.09, 0.26);
    shape.closePath();

    const bladeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.024,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.008,
      bevelThickness: 0.008
    });
    bladeGeo.translate(0, 0, -0.012);
    const bladeMesh = new THREE.Mesh(bladeGeo, materials.forged_metal);
    bladeMesh.castShadow = true;
    group.add(bladeMesh);

    // Brass ferrule collar
    const collarGeo = new THREE.CylinderGeometry(0.052, 0.06, 0.055, 28);
    const collar = new THREE.Mesh(collarGeo, materials.brass_metal);
    collar.position.y = 0.28;
    group.add(collar);

    // Turned wooden grip
    const gripPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.05, 0.02),
      new THREE.Vector2(0.064, 0.16),
      new THREE.Vector2(0.055, 0.30),
      new THREE.Vector2(0.036, 0.34),
      new THREE.Vector2(0.0, 0.35)
    ];
    const gripGeo = new THREE.LatheGeometry(gripPts, 28);
    const grip = new THREE.Mesh(gripGeo, materials.wood_timber);
    grip.position.y = 0.30;
    grip.castShadow = true;
    group.add(grip);

    return group;
  }

  // Mason's Mobile Workstation: Workbench + Linen Cloth + 4-Color Supply Stack + Open Wooden Shard Crate + Water Bucket
  function buildWorkstation(materials, shadowTex) {
    const root = new THREE.Group();

    // 1. Workbench Table (center at local (0, 0, 0), tabletop surface at y = 0.62)
    const bench = new THREE.Group();
    const topGeo = createRoundedBoxGeometry(2.65, 0.13, 1.85, 0.035, 5);
    const topMesh = new THREE.Mesh(topGeo, materials.wood_timber);
    topMesh.position.y = 0.555;
    topMesh.castShadow = true;
    topMesh.receiveShadow = true;
    bench.add(topMesh);

    const legGeo = createRoundedBoxGeometry(0.14, 0.54, 0.14, 0.03, 4);
    const legOffsets = [
      [-1.12, 0.27, -0.74],
      [1.12, 0.27, -0.74],
      [-1.12, 0.27, 0.74],
      [1.12, 0.27, 0.74]
    ];
    legOffsets.forEach(function (p) {
      const leg = new THREE.Mesh(legGeo, materials.wood_timber);
      leg.position.set(p[0], p[1], p[2]);
      leg.castShadow = true;
      leg.receiveShadow = true;
      bench.add(leg);

      const legAO = makeContactShadow(shadowTex, 0.22, 0.22, 0.62);
      legAO.position.set(p[0], 0.008, p[2]);
      bench.add(legAO);
    });

    // Cross stretcher beams
    const beamGeo = createRoundedBoxGeometry(2.24, 0.08, 0.09, 0.02, 4);
    const beamF = new THREE.Mesh(beamGeo, materials.wood_timber);
    beamF.position.set(0, 0.16, 0.74);
    const beamB = new THREE.Mesh(beamGeo, materials.wood_timber);
    beamB.position.set(0, 0.16, -0.74);
    bench.add(beamF, beamB);

    // Table ground AO shadow
    const benchAO = makeContactShadow(shadowTex, 1.55, 1.15, 0.58);
    bench.add(benchAO);

    // Draped beveled woven workcloth on top of bench (surface at y = 0.64)
    const clothShape = new THREE.Shape();
    clothShape.moveTo(-1.16, -0.78);
    clothShape.lineTo(1.16, -0.78);
    clothShape.lineTo(1.16, 0.78);
    clothShape.lineTo(-1.16, 0.78);
    clothShape.closePath();
    const clothGeo = new THREE.ExtrudeGeometry(clothShape, {
      depth: 0.018,
      bevelEnabled: true,
      bevelSegments: 4,
      steps: 1,
      bevelSize: 0.016,
      bevelThickness: 0.008
    });
    clothGeo.rotateX(Math.PI / 2);
    const clothMesh = new THREE.Mesh(clothGeo, materials.woven_cloth);
    clothMesh.position.y = 0.642;
    clothMesh.receiveShadow = true;
    bench.add(clothMesh);

    // Brass corner studs on workcloth
    const studGeo = new THREE.SphereGeometry(0.028, 24, 24);
    [[-1.08, -0.70], [1.08, -0.70], [-1.08, 0.70], [1.08, 0.70]].forEach(function (xz) {
      const stud = new THREE.Mesh(studGeo, materials.brass_metal);
      stud.position.set(xz[0], 0.648, xz[1]);
      bench.add(stud);
    });

    root.add(bench);

    // 2. 4-Color Brick Supply Pallet (behind/right of bench at local (0.35, 0, -1.55))
    const palletGroup = new THREE.Group();
    palletGroup.position.set(0.25, 0, -1.58);

    const palletBase = new THREE.Mesh(
      createRoundedBoxGeometry(2.35, 0.10, 0.95, 0.025, 4),
      materials.wood_timber
    );
    palletBase.position.y = 0.05;
    palletBase.castShadow = true;
    palletBase.receiveShadow = true;
    palletGroup.add(palletBase);
    palletGroup.add(makeContactShadow(shadowTex, 1.35, 0.62, 0.60));

    const supplyStacks = [];
    const variantMats = [
      { voxId: 3, mat: materials.brick_terracotta },
      { voxId: 4, mat: materials.brick_ochre },
      { voxId: 5, mat: materials.brick_sienna },
      { voxId: 6, mat: materials.brick_slate }
    ];
    const sampleBrickGeo = paintGeometryColor(
      createRoundedBoxGeometry(0.46, 0.15, 0.34, 0.026, 4),
      1.0, 1.0, 1.0
    );

    variantMats.forEach(function (item, idx) {
      const stack = new THREE.Group();
      const sx = -0.82 + idx * 0.55;
      stack.position.set(sx, 0.10, 0);
      for (let layer = 0; layer < 3; layer++) {
        for (let row = 0; row < 2; row++) {
          const bMesh = new THREE.Mesh(sampleBrickGeo, item.mat);
          bMesh.position.set((layer % 2 === 0 ? 0 : 0.02), 0.075 + layer * 0.152, (row - 0.5) * 0.38);
          bMesh.rotation.y = (layer * 0.04 - 0.02);
          bMesh.castShadow = true;
          bMesh.receiveShadow = true;
          bMesh.userData.supplyVoxMat = item.voxId;
          stack.add(bMesh);
        }
      }
      stack.userData.supplyVoxMat = item.voxId;
      palletGroup.add(stack);
      supplyStacks.push(stack);
    });
    root.add(palletGroup);

    // 3. Open Slatted Wooden Shard Crate ("かけらの山" container at foreground local (0.28, 0, 1.56))
    const crateGroup = new THREE.Group();
    crateGroup.position.set(0.28, 0, 1.56);

    const crateFloor = new THREE.Mesh(
      createRoundedBoxGeometry(1.75, 0.08, 1.18, 0.02, 4),
      materials.wood_timber
    );
    crateFloor.position.y = 0.04;
    crateFloor.receiveShadow = true;
    crateFloor.castShadow = true;
    crateGroup.add(crateFloor);

    const crateLiner = new THREE.Mesh(
      createRoundedBoxGeometry(1.62, 0.03, 1.06, 0.01, 3),
      materials.woven_cloth
    );
    crateLiner.position.y = 0.085;
    crateLiner.receiveShadow = true;
    crateGroup.add(crateLiner);

    // Low open wooden walls so the growing shard pile inside is clearly visible from the camera
    const longWallGeo = createRoundedBoxGeometry(1.76, 0.24, 0.08, 0.02, 4);
    const shortWallGeo = createRoundedBoxGeometry(0.08, 0.24, 1.10, 0.02, 4);
    const wallB = new THREE.Mesh(longWallGeo, materials.wood_timber);
    wallB.position.set(0, 0.18, -0.55);
    const wallF = new THREE.Mesh(longWallGeo, materials.wood_timber);
    wallF.position.set(0, 0.15, 0.55);
    const wallL = new THREE.Mesh(shortWallGeo, materials.wood_timber);
    wallL.position.set(-0.84, 0.18, 0);
    const wallR = new THREE.Mesh(shortWallGeo, materials.wood_timber);
    wallR.position.set(0.84, 0.18, 0);
    [wallB, wallF, wallL, wallR].forEach(function (w) {
      w.castShadow = true;
      w.receiveShadow = true;
      crateGroup.add(w);
    });

    // Forged iron corner straps
    const strapGeo = createRoundedBoxGeometry(0.11, 0.26, 0.11, 0.015, 3);
    [[-0.84, -0.55], [0.84, -0.55], [-0.84, 0.55], [0.84, 0.55]].forEach(function (xz) {
      const st = new THREE.Mesh(strapGeo, materials.forged_metal);
      st.position.set(xz[0], 0.18, xz[1]);
      crateGroup.add(st);
    });

    crateGroup.add(makeContactShadow(shadowTex, 1.08, 0.78, 0.64));
    root.add(crateGroup);

    // 4. Mason's Water Bucket (LatheGeometry 32 segments + reflective water surface at local (-1.18, 0, 1.38))
    const bucketGroup = new THREE.Group();
    bucketGroup.position.set(-1.12, 0, 1.42);
    const bucketPts = [
      new THREE.Vector2(0.00, 0.00),
      new THREE.Vector2(0.22, 0.00),
      new THREE.Vector2(0.29, 0.46),
      new THREE.Vector2(0.31, 0.48),
      new THREE.Vector2(0.275, 0.48),
      new THREE.Vector2(0.26, 0.42),
      new THREE.Vector2(0.20, 0.04),
      new THREE.Vector2(0.00, 0.04)
    ];
    const bucketGeo = new THREE.LatheGeometry(bucketPts, 32);
    const bucketMesh = new THREE.Mesh(bucketGeo, materials.wood_timber);
    bucketMesh.castShadow = true;
    bucketMesh.receiveShadow = true;
    bucketGroup.add(bucketMesh);

    const hoop1 = new THREE.Mesh(new THREE.TorusGeometry(0.245, 0.012, 20, 32), materials.forged_metal);
    hoop1.rotation.x = Math.PI / 2;
    hoop1.position.y = 0.15;
    const hoop2 = new THREE.Mesh(new THREE.TorusGeometry(0.278, 0.012, 20, 32), materials.forged_metal);
    hoop2.rotation.x = Math.PI / 2;
    hoop2.position.y = 0.36;
    bucketGroup.add(hoop1, hoop2);

    const waterDisc = new THREE.Mesh(new THREE.CircleGeometry(0.262, 32), materials.water_surface);
    waterDisc.rotation.x = -Math.PI / 2;
    waterDisc.position.y = 0.40;
    bucketGroup.add(waterDisc);
    bucketGroup.add(makeContactShadow(shadowTex, 0.36, 0.36, 0.58));
    root.add(bucketGroup);

    return {
      root: root,
      bench: bench,
      supplyStacks: supplyStacks,
      crateGroup: crateGroup,
      waterDisc: waterDisc,
      benchSurfaceY: 0.645
    };
  }

  // Street Environment: Grass Verges, Reflective Canal, Streetlamps, Trees & 4 High-Density InstancedMesh Layers
  function buildStreetEnvironment(scene, materials, shadowTex) {
    const envGroup = new THREE.Group();

    // Left & right grassy verges extending deep along -Z
    const grassLeft = new THREE.Mesh(new THREE.PlaneGeometry(18, 120), materials.grass_earth);
    grassLeft.rotation.x = -Math.PI / 2;
    grassLeft.position.set(-12.2, 0.0, -36);
    grassLeft.receiveShadow = true;

    const grassRight = new THREE.Mesh(new THREE.PlaneGeometry(22, 120), materials.grass_earth);
    grassRight.rotation.x = -Math.PI / 2;
    grassRight.position.set(11.3, 0.0, -36);
    grassRight.receiveShadow = true;
    envGroup.add(grassLeft, grassRight);

    // Roadside stone-lined Water Canal along left side (x = -3.15)
    const canalBed = new THREE.Mesh(
      paintGeometryColor(createRoundedBoxGeometry(1.15, 0.16, 110, 0.03, 3), 0.72, 0.70, 0.66),
      materials.road_stone
    );
    canalBed.position.set(-3.18, -0.02, -36);
    canalBed.receiveShadow = true;
    envGroup.add(canalBed);

    const canalRimL = new THREE.Mesh(
      paintGeometryColor(createRoundedBoxGeometry(0.24, 0.28, 110, 0.04, 4), 0.96, 0.95, 0.92),
      materials.road_stone
    );
    canalRimL.position.set(-3.72, 0.12, -36);
    canalRimL.castShadow = true;
    canalRimL.receiveShadow = true;
    const canalRimR = new THREE.Mesh(
      paintGeometryColor(createRoundedBoxGeometry(0.24, 0.28, 110, 0.04, 4), 0.96, 0.95, 0.92),
      materials.road_stone
    );
    canalRimR.position.set(-2.66, 0.12, -36);
    canalRimR.castShadow = true;
    canalRimR.receiveShadow = true;
    envGroup.add(canalRimL, canalRimR);

    const canalWater = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 110), materials.water_surface);
    canalWater.rotation.x = -Math.PI / 2;
    canalWater.position.set(-3.19, 0.15, -36);
    envGroup.add(canalWater);

    // Streetlamps along left verge (LatheGeometry 28-segment post + glowing glass lantern)
    const postPts = [
      new THREE.Vector2(0.00, 0.00),
      new THREE.Vector2(0.18, 0.00),
      new THREE.Vector2(0.16, 0.18),
      new THREE.Vector2(0.10, 0.32),
      new THREE.Vector2(0.065, 1.85),
      new THREE.Vector2(0.09, 1.95),
      new THREE.Vector2(0.055, 2.05),
      new THREE.Vector2(0.15, 2.12),
      new THREE.Vector2(0.00, 2.14)
    ];
    const lampPostGeo = new THREE.LatheGeometry(postPts, 28);
    const lampGlassGeo = new THREE.SphereGeometry(0.19, 28, 24);
    const lampCapGeo = new THREE.ConeGeometry(0.23, 0.18, 28);

    const streetLamps = [];
    for (let i = 0; i < 9; i++) {
      const lz = 2.0 - i * 7.2;
      const lamp = new THREE.Group();
      lamp.position.set(-4.25, 0, lz);

      const post = new THREE.Mesh(lampPostGeo, materials.forged_metal);
      post.castShadow = true;
      post.receiveShadow = true;
      lamp.add(post);

      const globe = new THREE.Mesh(lampGlassGeo, materials.lantern_glass);
      globe.position.y = 2.28;
      lamp.add(globe);

      const cap = new THREE.Mesh(lampCapGeo, materials.brass_metal);
      cap.position.y = 2.50;
      cap.castShadow = true;
      lamp.add(cap);

      lamp.add(makeContactShadow(shadowTex, 0.38, 0.38, 0.58));
      envGroup.add(lamp);
      streetLamps.push(lamp);
    }

    // Stylized Leafy Trees along both verges (LatheGeometry trunk + 28-segment foliage clusters)
    const trunkPts = [
      new THREE.Vector2(0.00, 0.00),
      new THREE.Vector2(0.26, 0.00),
      new THREE.Vector2(0.19, 0.45),
      new THREE.Vector2(0.15, 1.45),
      new THREE.Vector2(0.11, 1.95),
      new THREE.Vector2(0.00, 2.00)
    ];
    const trunkGeo = new THREE.LatheGeometry(trunkPts, 24);
    const crownGeo = paintGeometryColor(new THREE.SphereGeometry(0.82, 28, 24), 1.0, 1.0, 1.0);

    const treeCoords = [
      [-6.2, -1.5, 1.05], [-6.8, -9.2, 1.18], [-5.9, -17.5, 0.96], [-6.6, -25.5, 1.12],
      [-6.1, -34.0, 1.08], [6.2, -4.5, 1.10], [6.8, -13.0, 1.22], [6.4, -22.5, 1.00],
      [6.7, -31.5, 1.15]
    ];
    treeCoords.forEach(function (tc) {
      const tree = new THREE.Group();
      tree.position.set(tc[0], 0, tc[1]);
      tree.scale.setScalar(tc[2]);

      const trunk = new THREE.Mesh(trunkGeo, materials.wood_timber);
      trunk.castShadow = true;
      trunk.receiveShadow = true;
      tree.add(trunk);

      const offsets = [[0, 2.35, 0, 1.0], [-0.46, 2.05, 0.32, 0.74], [0.48, 2.10, -0.26, 0.78], [0.05, 2.75, 0.18, 0.72]];
      offsets.forEach(function (o) {
        const puff = new THREE.Mesh(crownGeo, materials.foliage_leaf);
        puff.position.set(o[0], o[1], o[2]);
        puff.scale.setScalar(o[3]);
        puff.castShadow = true;
        puff.receiveShadow = true;
        tree.add(puff);
      });

      tree.add(makeContactShadow(shadowTex, 1.15, 1.15, 0.55));
      envGroup.add(tree);
    });

    // InstancedMesh #1: 280 Roadside Grass Tufts
    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(-0.045, 0);
    bladeShape.quadraticCurveTo(0.03, 0.14, 0.015, 0.28);
    bladeShape.quadraticCurveTo(-0.02, 0.15, 0.045, 0);
    bladeShape.closePath();
    const bladeGeo = paintGeometryColor(new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.01, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.006, bevelThickness: 0.006
    }), 1.0, 1.0, 1.0);

    const grassInst = new THREE.InstancedMesh(bladeGeo, materials.foliage_leaf, 280);
    grassInst.castShadow = true;
    grassInst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const colTmp = new THREE.Color();
    for (let i = 0; i < 280; i++) {
      const leftSide = i % 2 === 0;
      const gx = leftSide ? (-4.0 - (i * 37 % 100) * 0.045) : (0.55 + (i * 53 % 100) * 0.055);
      // Leave clear lane for mobile workstation around x = 0.6..3.4? Grass bends gently below cart
      const gz = 4.5 - (i / 280) * 52.0;
      dummy.position.set(leftSide ? gx : (gx + 3.1), 0, gz);
      dummy.rotation.set((i % 5 - 2) * 0.08, (i * 1.7) % (Math.PI * 2), (i % 7 - 3) * 0.07);
      const sc = 0.75 + (i * 19 % 10) * 0.07;
      dummy.scale.set(sc, sc * (0.9 + (i % 4) * 0.15), sc);
      dummy.updateMatrix();
      grassInst.setMatrixAt(i, dummy.matrix);
      const rgb = OK.toNormRGB(0.54 + (i % 5) * 0.025, 0.13, 134 + (i % 7) * 2.5);
      colTmp.setRGB(rgb[0], rgb[1], rgb[2]);
      grassInst.setColorAt(i, colTmp);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
    envGroup.add(grassInst);

    // InstancedMesh #2: 160 Smooth Roadside River Pebbles (24-seg spheres)
    const pebbleGeo = paintGeometryColor(new THREE.SphereGeometry(0.075, 24, 20), 1.0, 1.0, 1.0);
    const pebbleInst = new THREE.InstancedMesh(pebbleGeo, materials.road_stone, 160);
    pebbleInst.castShadow = true;
    pebbleInst.receiveShadow = true;
    for (let i = 0; i < 160; i++) {
      const leftSide = i % 2 === 0;
      const px = leftSide ? (-2.52 - (i % 6) * 0.04) : (0.42 + (i % 8) * 0.06);
      const pz = 4.0 - (i / 160) * 48.0;
      dummy.position.set(px, 0.025, pz);
      dummy.rotation.set(i * 0.4, i * 1.1, 0);
      dummy.scale.set(0.8 + (i % 5) * 0.14, 0.48 + (i % 3) * 0.1, 0.75 + (i % 4) * 0.15);
      dummy.updateMatrix();
      pebbleInst.setMatrixAt(i, dummy.matrix);
      const shade = 0.85 + (i % 6) * 0.05;
      colTmp.setRGB(shade, shade * 0.98, shade * 0.95);
      pebbleInst.setColorAt(i, colTmp);
    }
    pebbleInst.instanceMatrix.needsUpdate = true;
    if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
    envGroup.add(pebbleInst);

    // InstancedMesh #3: 96 Roadside Wildflowers (24-seg blossoms)
    const flowerGeo = paintGeometryColor(new THREE.SphereGeometry(0.058, 24, 20), 1.0, 1.0, 1.0);
    const flowerInst = new THREE.InstancedMesh(flowerGeo, materials.foliage_leaf, 96);
    const flowerHues = [78, 42, 330, 95];
    for (let i = 0; i < 96; i++) {
      const leftSide = i % 3 !== 0;
      const fx = leftSide ? (-4.1 - (i * 29 % 80) * 0.03) : (3.75 + (i * 31 % 80) * 0.035);
      const fz = 3.8 - (i / 96) * 46.0;
      dummy.position.set(fx, 0.14 + (i % 3) * 0.03, fz);
      dummy.rotation.set(0, i * 0.9, 0);
      dummy.scale.set(1.1, 0.75, 1.1);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(i, dummy.matrix);
      const rgb = OK.toNormRGB(0.76, 0.14, flowerHues[i % flowerHues.length]);
      colTmp.setRGB(rgb[0], rgb[1], rgb[2]);
      flowerInst.setColorAt(i, colTmp);
    }
    flowerInst.instanceMatrix.needsUpdate = true;
    if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
    envGroup.add(flowerInst);

    scene.add(envGroup);
    return {
      envGroup: envGroup,
      canalWater: canalWater,
      streetLamps: streetLamps
    };
  }

  // Cute 28-segment Dogs (2) & Songbirds (3) for ambient cheering & post-Stage-3 street parade
  function buildStreetCritters(materials, shadowTex) {
    function makeColoredSphere(r, L, C, h, sx, sy, sz) {
      const geo = new THREE.SphereGeometry(r, 28, 24);
      if (sx || sy || sz) geo.scale(sx || 1, sy || 1, sz || 1);
      const rgb = OK.toNormRGB(L, C, h);
      paintGeometryColor(geo, rgb[0], rgb[1], rgb[2]);
      const mesh = new THREE.Mesh(geo, materials.critter_coat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }

    function buildDog(coatHue, coatL, coatC, earL) {
      const dog = new THREE.Group();
      const body = makeColoredSphere(0.19, coatL, coatC, coatHue, 0.95, 0.88, 1.38);
      body.position.set(0, 0.24, 0);
      dog.add(body);

      const head = makeColoredSphere(0.145, coatL + 0.03, coatC, coatHue, 1.0, 0.96, 1.02);
      head.position.set(0, 0.38, 0.22);
      dog.add(head);

      const snout = makeColoredSphere(0.068, 0.84, 0.03, 82, 0.9, 0.8, 1.15);
      snout.position.set(0, 0.35, 0.34);
      dog.add(snout);

      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 24, 20), materials.forged_metal);
      nose.position.set(0, 0.37, 0.405);
      dog.add(nose);

      // Eyes
      [-0.058, 0.058].forEach(function (ex) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.022, 24, 20), materials.forged_metal);
        eye.position.set(ex, 0.41, 0.335);
        dog.add(eye);
      });

      // Rounded floppy/perky ears
      [-0.10, 0.10].forEach(function (ex) {
        const ear = makeColoredSphere(0.062, earL, coatC * 0.9, coatHue, 0.65, 1.25, 0.75);
        ear.position.set(ex, 0.48, 0.20);
        ear.rotation.z = ex < 0 ? 0.28 : -0.28;
        dog.add(ear);
      });

      // Wagging tail
      const tail = makeColoredSphere(0.055, coatL + 0.05, coatC, coatHue, 0.6, 1.5, 0.6);
      tail.position.set(0, 0.35, -0.25);
      tail.rotation.x = -0.55;
      dog.add(tail);

      // 4 legs
      const legs = [];
      [[-0.09, 0.14], [0.09, 0.14], [-0.09, -0.14], [0.09, -0.14]].forEach(function (xz) {
        const leg = makeColoredSphere(0.055, coatL - 0.04, coatC, coatHue, 0.7, 1.65, 0.7);
        leg.position.set(xz[0], 0.10, xz[1]);
        dog.add(leg);
        legs.push(leg);
      });

      dog.add(makeContactShadow(shadowTex, 0.24, 0.32, 0.52));
      dog.userData = { tail: tail, legs: legs, head: head };
      return dog;
    }

    function buildBird(hue, L, C) {
      const bird = new THREE.Group();
      const body = makeColoredSphere(0.095, L, C, hue, 0.92, 0.95, 1.22);
      body.position.y = 0.12;
      bird.add(body);

      const head = makeColoredSphere(0.072, L + 0.04, C, hue, 1.0, 1.0, 1.0);
      head.position.set(0, 0.20, 0.07);
      bird.add(head);

      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.065, 24), materials.brass_metal);
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.195, 0.155);
      bird.add(beak);

      [-0.042, 0.042].forEach(function (ex) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 24, 20), materials.forged_metal);
        eye.position.set(ex, 0.215, 0.125);
        bird.add(eye);
      });

      const wingL = makeColoredSphere(0.065, L - 0.05, C * 1.05, hue, 0.38, 0.78, 1.2);
      wingL.position.set(-0.088, 0.13, -0.01);
      const wingR = makeColoredSphere(0.065, L - 0.05, C * 1.05, hue, 0.38, 0.78, 1.2);
      wingR.position.set(0.088, 0.13, -0.01);
      bird.add(wingL, wingR);

      bird.add(makeContactShadow(shadowTex, 0.13, 0.15, 0.45));
      bird.userData = { wingL: wingL, wingR: wingR };
      return bird;
    }

    const dogs = [
      buildDog(58, 0.63, 0.13, 0.48),  // Shiba tan dog
      buildDog(42, 0.74, 0.05, 0.36)   // Cream & dark-eared terrier
    ];
    const birds = [
      buildBird(232, 0.58, 0.13),      // Bluebird
      buildBird(82, 0.72, 0.14),       // Sunny goldfinch
      buildBird(34, 0.56, 0.14)        // Terracotta robin
    ];

    return { dogs: dogs, birds: birds };
  }

  global.PropsBuilder = {
    createRoundedBoxGeometry: createRoundedBoxGeometry,
    paintGeometryColor: paintGeometryColor,
    makeContactShadow: makeContactShadow,
    buildWoodenMallet: buildWoodenMallet,
    buildMasonChisel: buildMasonChisel,
    buildWorkstation: buildWorkstation,
    buildStreetEnvironment: buildStreetEnvironment,
    buildStreetCritters: buildStreetCritters
  };
})(window);
