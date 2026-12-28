/* ============================================================================
 * game.js
 * Main Interactive Controller, State Propagation Engine & Verification Suite
 * c146「せかいじゅの ねっこ」
 * ============================================================================ */
(function (global) {
  'use strict';

  function clampVal(v, minV, maxV) {
    return v < minV ? minV : (v > maxV ? maxV : v);
  }

  var world = null;
  var sound = null;
  var animFrameId = null;
  var clock = null;

  var gameState = {
    stage: 1, // 1: Shallow Loam, 2: Rocky Mid-Strata, 3: Deep Aquifer
    terminalState: 'STATE_PLAYING_EXPLORE',
    isGoalAchieved: false,
    isFailedDormant: false,
    canExtendRoot: true,
    moisture: 100.0,
    absorbedCount: 0,
    firstSpecialtyType: null, // 'AMBER' | 'AZURE' | 'BERRY'
    absorbedByType: {
      AMBER: 0,
      AZURE: 0,
      BERRY: 0,
      GREAT_LAKE: 0,
      HIDDEN_SPRING: 0
    },
    deepLakeAbsorbed: false,
    hiddenSpringAbsorbed: false,

    // L-system underground root hierarchy
    rootSegments: [],
    rootSegmentMap: {},
    nextSegId: 1,
    rootRadiusScale: 1.0,
    activeTips: [],
    selectedTipIndex: 0,

    // Rising water sap packets (drives Step-2 propagation: WaterPocket -> SapPacket -> WorldTree)
    sapPackets: [],
    continuousDroplets: [],

    // World Tree current L-system metrics
    treeGrammarId: 'SAPLING',
    treeIterations: 1,
    treeMaxHeight: 1.6,
    treeGrowAnim: 1.0,
    activeLeafCount: 0,
    activeFruitCounts: { STAR: 0, DEW: 0, APPLE: 0 },

    // Camera state (true 3D PerspectiveCamera with dynamic parallax & user orbit)
    cameraMode: 'ROOT_EXPLORE', // 'ROOT_EXPLORE' | 'TREE_PANORAMA'
    camAzimuth: 0.0,
    camElevation: 0.05,
    camFocusX: 0.0,
    camFocusY: -2.4,
    camDistance: 17.5,
    finaleRevealTimer: 0
  };

  var pointerState = {
    isDown: false,
    mode: 'NONE', // 'DRAG_ROOT' | 'ORBIT_CAMERA'
    pointerId: null,
    downClientX: 0,
    downClientY: 0,
    lastClientX: 0,
    lastClientY: 0,
    downWorld: new THREE.Vector3(),
    currentWorld: new THREE.Vector3(),
    movedPx: 0,
    lastBurstPos: new THREE.Vector3()
  };

  var raycaster = new THREE.Raycaster();
  var ndcVec = new THREE.Vector2();
  var interactionPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.15);
  var upAxis = new THREE.Vector3(0, 1, 0);
  var tempDummy = new THREE.Object3D();
  var tempVec = new THREE.Vector3();

  // Converts screen clientX/clientY into 3D point on the underground cross-section plane
  function screenToUndergroundWorld(clientX, clientY, outVec) {
    var rect = world.renderer.domElement.getBoundingClientRect();
    ndcVec.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    ndcVec.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    raycaster.setFromCamera(ndcVec, world.camera);
    var hit = raycaster.ray.intersectPlane(interactionPlane, outVec);
    if (!hit) {
      outVec.set(0, -3, 0.15);
    }
    return outVec;
  }

  // Tangential boulder collision resolver: "ぽよん" bounce + smooth slide around rounded rocks
  function resolveBoulderCollision(startPos, proposedEnd, rootRadius) {
    for (var i = 0; i < world.boulders.length; i++) {
      var b = world.boulders[i];
      var clearance = b.radius + rootRadius + 0.20;
      var toEnd = proposedEnd.clone().sub(b.center);
      var dist = toEnd.length();
      if (dist < clearance && dist > 0.0001) {
        var normal = toEnd.clone().divideScalar(dist);
        var moveVec = proposedEnd.clone().sub(startPos);
        var stepLen = moveVec.length();
        var radialComp = moveVec.dot(normal);
        var tangent = moveVec.clone().addScaledVector(normal, -radialComp);
        if (tangent.lengthSq() < 0.0004) {
          var sideSign = (startPos.x >= b.center.x) ? 1 : -1;
          tangent.set(sideSign, -0.45, 0.12);
        }
        tangent.normalize();
        var slidPoint = b.center.clone()
          .addScaledVector(normal, clearance + 0.05)
          .addScaledVector(tangent, stepLen * 0.68);
        slidPoint.z = clampVal(slidPoint.z, -2.4, 2.0);
        return {
          point: slidPoint,
          boulder: b
        };
      }
    }
    return null;
  }

  // Creates 3D tapered cylinder + joint sphere mesh for an L-system root segment
  function attachRootSegmentMesh(seg) {
    var segGroup = new THREE.Group();
    segGroup.position.copy(seg.start);

    var dir = seg.end.clone().sub(seg.start);
    var fullLen = Math.max(0.05, dir.length());
    seg.fullLength = fullLen;
    dir.normalize();
    segGroup.quaternion.setFromUnitVectors(upAxis, dir);

    var cyl = new THREE.Mesh(world.sharedGeoms.unitCylinder, world.materials.matRootWood);
    cyl.castShadow = true;
    cyl.receiveShadow = true;
    segGroup.add(cyl);

    var joint = new THREE.Mesh(world.sharedGeoms.jointSphere, world.materials.matRootWood);
    joint.position.set(0, 1.0, 0);
    segGroup.add(joint);

    seg.meshGroup = segGroup;
    seg.cylMesh = cyl;
    seg.jointMesh = joint;

    var g = Math.max(0.001, seg.growth);
    var rScale = seg.rBottom * gameState.rootRadiusScale;
    segGroup.scale.set(rScale, fullLen * g, rScale);
    joint.scale.set(0.92, (rScale / Math.max(0.05, fullLen * g)) * 0.92, 0.92);

    world.rootNetworkGroup.add(segGroup);
  }

  // Creates an interactive glowing root tip bud & selection torus
  function createActiveTip(seg, initialDir) {
    var budGroup = new THREE.Group();
    budGroup.position.copy(seg.growth >= 1 ? seg.end : seg.start);

    var budMesh = new THREE.Mesh(world.sharedGeoms.rootBud, world.materials.matRootBudTip);
    budGroup.add(budMesh);

    var haloMesh = new THREE.Mesh(world.sharedGeoms.tipHaloTorus, world.materials.matFruitStar);
    budGroup.add(haloMesh);

    world.rootNetworkGroup.add(budGroup);

    var tip = {
      id: 'TIP_' + (gameState.activeTips.length + 1),
      anchorSegId: seg.id,
      position: budGroup.position.clone(),
      heading: initialDir ? initialDir.clone().normalize() : new THREE.Vector3(0, -1, 0),
      order: seg.order || 0,
      budGroup: budGroup,
      budMesh: budMesh,
      haloMesh: haloMesh
    };
    gameState.activeTips.push(tip);
    return tip;
  }

  // Computes directional root distribution (left / center / right) from all grown L-system root segments
  function computeRootDirectionalMetrics() {
    var leftLen = 0.2;
    var centerLen = 0.2;
    var rightLen = 0.2;
    var totalLen = 0;

    for (var i = 0; i < gameState.rootSegments.length; i++) {
      var s = gameState.rootSegments[i];
      if (s.growth <= 0.1) continue;
      var len = (s.fullLength || 0.4) * s.growth;
      totalLen += len;
      var midX = (s.start.x + s.end.x) * 0.5;
      if (midX < -2.3) {
        leftLen += len;
      } else if (midX > 2.3) {
        rightLen += len;
      } else {
        centerLen += len;
      }
    }

    var sum = leftLen + centerLen + rightLen;
    return {
      totalLength: totalLen,
      leftRatio: leftLen / sum,
      centerRatio: centerLen / sum,
      rightRatio: rightLen / sum
    };
  }

  // Rebuilds the 3D L-System World Tree (trunk/branches + InstancedMesh leaves & 3 fruit types)
  function rebuildWorldTree3D() {
    while (world.worldTreeGroup.children.length > 0) {
      world.worldTreeGroup.remove(world.worldTreeGroup.children[0]);
    }

    if (gameState.isFailedDormant) {
      world.worldTreeGroup.visible = false;
      world.leafInstanced.count = 0;
      world.starFruitInstanced.count = 0;
      world.dewFruitInstanced.count = 0;
      world.appleFruitInstanced.count = 0;
      return;
    }
    world.worldTreeGroup.visible = true;

    var metrics = computeRootDirectionalMetrics();

    if (gameState.firstSpecialtyType === 'AMBER') {
      world.materials.matTreeBark.color.copy(OKLCH.color(0.78, 0.105, 68));
    } else if (gameState.firstSpecialtyType === 'BERRY') {
      world.materials.matTreeBark.color.copy(OKLCH.color(0.73, 0.095, 38));
    } else if (gameState.firstSpecialtyType === 'AZURE') {
      world.materials.matTreeBark.color.copy(OKLCH.color(0.75, 0.070, 80));
    } else {
      world.materials.matTreeBark.color.copy(OKLCH.color(0.76, 0.085, 60));
    }

    var treeData = LSystemPlant.generateWorldTree({
      absorbedCount: gameState.absorbedCount,
      deepLakeAbsorbed: gameState.deepLakeAbsorbed,
      firstWaterType: gameState.firstSpecialtyType || 'AZURE',
      leftRatio: metrics.leftRatio,
      centerRatio: metrics.centerRatio,
      rightRatio: metrics.rightRatio
    });

    gameState.treeGrammarId = treeData.grammarId;
    gameState.treeIterations = treeData.iterations;
    gameState.treeMaxHeight = treeData.maxHeight;
    gameState.treeGrowAnim = 0.72;

    for (var b = 0; b < treeData.branches.length; b++) {
      var br = treeData.branches[b];
      var bDir = br.end.clone().sub(br.start);
      var bLen = bDir.length();
      if (bLen < 0.02) continue;
      bDir.normalize();

      var cyl = new THREE.Mesh(world.sharedGeoms.unitCylinder, world.materials.matTreeBark);
      cyl.position.copy(br.start);
      cyl.quaternion.setFromUnitVectors(upAxis, bDir);
      cyl.scale.set(br.rBottom, bLen, br.rBottom);
      cyl.castShadow = true;
      cyl.receiveShadow = true;
      world.worldTreeGroup.add(cyl);

      var jnt = new THREE.Mesh(world.sharedGeoms.jointSphere, world.materials.matTreeBark);
      jnt.position.copy(br.end);
      jnt.scale.setScalar(br.rTop * 1.04);
      jnt.castShadow = true;
      world.worldTreeGroup.add(jnt);
    }

    // Populate InstancedMesh Leaves (up to 1200 instances)
    var fNodes = treeData.foliageNodes;
    var leavesPerNode = gameState.deepLakeAbsorbed ? 7 : (gameState.absorbedCount >= 2 ? 5 : 4);
    var leafIdx = 0;
    var maxLeaves = world.INSTANCE_COUNTS.LEAVES;

    for (var n = 0; n < fNodes.length && leafIdx < maxLeaves; n++) {
      var fn = fNodes[n];
      for (var k = 0; k < leavesPerNode && leafIdx < maxLeaves; k++) {
        var phi = k * 2.39996 + n * 0.77;
        var tilt = 0.55 + (k % 3) * 0.28;
        tempDummy.position.copy(fn.position);
        tempDummy.position.x += Math.cos(phi) * 0.16;
        tempDummy.position.y += ((k % 3) - 1) * 0.08;
        tempDummy.position.z += Math.sin(phi) * 0.16;
        tempDummy.rotation.set(tilt * Math.sin(phi), phi, tilt * Math.cos(phi));
        var lScale = (0.48 + (gameState.absorbedCount * 0.06) + (gameState.deepLakeAbsorbed ? 0.22 : 0)) * (0.85 + (k % 3) * 0.14);
        tempDummy.scale.set(lScale, lScale, lScale);
        tempDummy.updateMatrix();
        world.leafInstanced.setMatrixAt(leafIdx++, tempDummy.matrix);
      }
    }
    world.leafInstanced.count = leafIdx;
    world.leafInstanced.instanceMatrix.needsUpdate = true;
    gameState.activeLeafCount = leafIdx;

    // Populate 3 Fruit InstancedMeshes based on absorbed water types & order
    var hasStar = gameState.absorbedByType.AMBER > 0 || gameState.hiddenSpringAbsorbed || (gameState.deepLakeAbsorbed && gameState.firstSpecialtyType === 'AMBER');
    var hasDew = gameState.absorbedByType.AZURE > 0 || gameState.hiddenSpringAbsorbed || (gameState.deepLakeAbsorbed && gameState.firstSpecialtyType === 'AZURE');
    var hasApple = gameState.absorbedByType.BERRY > 0 || gameState.hiddenSpringAbsorbed || (gameState.deepLakeAbsorbed && gameState.firstSpecialtyType === 'BERRY');

    var starQuota = hasStar ? Math.min(world.INSTANCE_COUNTS.FRUIT_STAR, 10 + gameState.absorbedByType.AMBER * 24 + (gameState.deepLakeAbsorbed ? 48 : 0) + (gameState.hiddenSpringAbsorbed ? 22 : 0)) : 0;
    var dewQuota = hasDew ? Math.min(world.INSTANCE_COUNTS.FRUIT_DEW, 10 + gameState.absorbedByType.AZURE * 24 + (gameState.deepLakeAbsorbed ? 48 : 0) + (gameState.hiddenSpringAbsorbed ? 22 : 0)) : 0;
    var appleQuota = hasApple ? Math.min(world.INSTANCE_COUNTS.FRUIT_APPLE, 10 + gameState.absorbedByType.BERRY * 24 + (gameState.deepLakeAbsorbed ? 48 : 0) + (gameState.hiddenSpringAbsorbed ? 22 : 0)) : 0;

    if (gameState.absorbedCount < 2 && !gameState.firstSpecialtyType) {
      starQuota = Math.min(starQuota, 4);
      dewQuota = Math.min(dewQuota, 4);
      appleQuota = 0;
    }

    var starIdx = 0;
    var dewIdx = 0;
    var appleIdx = 0;

    if (fNodes.length > 0) {
      var totalSlots = Math.max(starQuota + dewQuota + appleQuota, 1);
      for (var fi = 0; fi < totalSlots * 3 && (starIdx < starQuota || dewIdx < dewQuota || appleIdx < appleQuota); fi++) {
        var node = fNodes[(fi * 7 + 3) % fNodes.length];
        var ang = fi * 1.91;
        var fx = node.position.x + Math.cos(ang) * 0.32;
        var fy = Math.max(0.95, node.position.y - 0.22);
        var fz = node.position.z + Math.sin(ang) * 0.32;

        if (fi % 3 === 0 && starIdx < starQuota) {
          var sScale = (gameState.firstSpecialtyType === 'AMBER' ? 1.18 : 0.88) * (gameState.deepLakeAbsorbed ? 1.15 : 0.92);
          tempDummy.position.set(fx, fy, fz);
          tempDummy.rotation.set(0.15, ang, Math.sin(fi) * 0.2);
          tempDummy.scale.setScalar(sScale);
          tempDummy.updateMatrix();
          world.starFruitInstanced.setMatrixAt(starIdx++, tempDummy.matrix);
        } else if (fi % 3 === 1 && dewIdx < dewQuota) {
          var dScale = (gameState.firstSpecialtyType === 'AZURE' ? 1.18 : 0.88) * (gameState.deepLakeAbsorbed ? 1.15 : 0.92);
          tempDummy.position.set(fx, fy, fz);
          tempDummy.rotation.set(0, ang, 0);
          tempDummy.scale.setScalar(dScale);
          tempDummy.updateMatrix();
          world.dewFruitInstanced.setMatrixAt(dewIdx++, tempDummy.matrix);
        } else if (appleIdx < appleQuota) {
          var aScale = (gameState.firstSpecialtyType === 'BERRY' ? 1.18 : 0.88) * (gameState.deepLakeAbsorbed ? 1.15 : 0.92);
          tempDummy.position.set(fx, fy, fz);
          tempDummy.rotation.set(0.1, ang, -0.1);
          tempDummy.scale.setScalar(aScale);
          tempDummy.updateMatrix();
          world.appleFruitInstanced.setMatrixAt(appleIdx++, tempDummy.matrix);
        }
      }
    }

    world.starFruitInstanced.count = starIdx;
    world.dewFruitInstanced.count = dewIdx;
    world.appleFruitInstanced.count = appleIdx;
    world.starFruitInstanced.instanceMatrix.needsUpdate = true;
    world.dewFruitInstanced.instanceMatrix.needsUpdate = true;
    world.appleFruitInstanced.instanceMatrix.needsUpdate = true;

    gameState.activeFruitCounts.STAR = starIdx;
    gameState.activeFruitCounts.DEW = dewIdx;
    gameState.activeFruitCounts.APPLE = appleIdx;

    updateSkyProgressionFromTree();
  }

  // Updates Stage 1 -> 2 -> 3 Sky Gradient, Perched Birds, Cloud Sea, Rainbow, and Exclusive Goal State ID
  function updateSkyProgressionFromTree() {
    var prevStage = gameState.stage;
    if (gameState.deepLakeAbsorbed || gameState.absorbedCount >= 3) {
      gameState.stage = 3;
    } else if (gameState.absorbedCount >= 1) {
      gameState.stage = 2;
    } else {
      gameState.stage = 1;
    }

    if (gameState.stage !== prevStage || gameState.deepLakeAbsorbed) {
      world.updateSkyStage(gameState.deepLakeAbsorbed ? 3 : gameState.stage);
    }

    world.birdsGroup.visible = (!gameState.isFailedDormant && (gameState.stage >= 2 || gameState.treeMaxHeight >= 3.2));
    world.cloudInstanced.visible = (!gameState.isFailedDormant && (gameState.deepLakeAbsorbed || gameState.treeMaxHeight >= 11.5));
    world.rainbowGroup.visible = (!gameState.isFailedDormant && gameState.deepLakeAbsorbed);

    if (gameState.deepLakeAbsorbed && !gameState.isFailedDormant) {
      var metrics = computeRootDirectionalMetrics();
      var wasGoal = gameState.isGoalAchieved;
      gameState.isGoalAchieved = true;

      if (gameState.firstSpecialtyType === 'AMBER' || (metrics.leftRatio - metrics.rightRatio >= 0.16 && metrics.leftRatio >= 0.42)) {
        gameState.terminalState = 'STATE_GOAL_AMBER_STAR_CANOPY';
      } else if (gameState.firstSpecialtyType === 'BERRY' || (metrics.rightRatio - metrics.leftRatio >= 0.16 && metrics.rightRatio >= 0.42)) {
        gameState.terminalState = 'STATE_GOAL_BERRY_RIGHT_CANOPY';
      } else {
        gameState.terminalState = 'STATE_GOAL_AZURE_SPIRE_CANOPY';
      }

      if (!wasGoal) {
        gameState.cameraMode = 'TREE_PANORAMA';
        gameState.finaleRevealTimer = 4.5;
        sound.playTreeBloom(true);
      }
    }
    syncHudGems();
  }

  function buildPathToTrunk(segId) {
    var pts = [];
    var curr = gameState.rootSegmentMap[segId];
    var guard = 0;
    while (curr && guard < 260) {
      pts.push(curr.end.clone());
      if (curr.parentId === -1) {
        pts.push(curr.start.clone());
        break;
      }
      curr = gameState.rootSegmentMap[curr.parentId];
      guard++;
    }
    pts.push(new THREE.Vector3(0, 0.25, 0));
    return pts;
  }

  // Triggers un-autocorrected Goal-Non-Achievement State
  function triggerDryDormantFailure() {
    if (gameState.isFailedDormant || gameState.isGoalAchieved) return;
    gameState.isFailedDormant = true;
    gameState.isGoalAchieved = false;
    gameState.canExtendRoot = false;
    gameState.terminalState = 'STATE_FAIL_UPROOTED_DRY_DORMANT';
    gameState.cameraMode = 'TREE_PANORAMA';
    pointerState.isDown = false;

    for (var i = 0; i < gameState.activeTips.length; i++) {
      gameState.activeTips[i].budGroup.visible = false;
    }

    world.dormantFailureGroup.visible = true;
    rebuildWorldTree3D();
    sound.playDrySleep();

    var resetBtn = document.getElementById('btn-replant');
    if (resetBtn) resetBtn.classList.add('pulse-attention');
    syncHudGems();
  }

  // Evaluates user drag input directly in conditional state-transition formulas
  function processRootDragInput(targetWorld, dragStartWorld) {
    if (!gameState.canExtendRoot || gameState.isFailedDormant) return;
    var tip = gameState.activeTips[gameState.selectedTipIndex];
    if (!tip) return;

    var dragDeltaY = targetWorld.y - dragStartWorld.y;

    // Branch Condition A: Reverse upward pull out of soil into dry sun before anchoring to water
    if (targetWorld.y >= 1.85 && dragDeltaY >= 1.35 && gameState.absorbedCount === 0) {
      triggerDryDormantFailure();
      return;
    }

    // Branch Condition B: Dragging into outer dry desert-sand pillars (|x| >= 11.9) drains moisture
    if (Math.abs(targetWorld.x) >= 11.9) {
      gameState.moisture = Math.max(0, gameState.moisture - 26.0);
      syncHudGems();
      if (gameState.moisture <= 0 && gameState.absorbedCount === 0) {
        triggerDryDormantFailure();
        return;
      }
    }

    // Branch Condition C: Valid underground soil exploration — extend L-system root toward pointer
    var anchorSeg = gameState.rootSegmentMap[tip.anchorSegId];
    if (anchorSeg && anchorSeg.growth < 0.72) {
      return;
    }

    var startPt = anchorSeg ? anchorSeg.end.clone() : tip.position.clone();
    var desiredVec = targetWorld.clone().sub(startPt);
    desiredVec.z = Math.sin(gameState.nextSegId * 0.7) * 0.16;

    var distToPointer = desiredVec.length();
    if (distToPointer < 0.36) return;

    var clampedDir = desiredVec.normalize();
    if (startPt.y > -0.6 && clampedDir.y > -0.15) {
      clampedDir.y = -0.35;
      clampedDir.normalize();
    }

    var burst = LSystemPlant.generateRootBurst({
      startPos: startPt,
      targetDir: clampedDir,
      baseRadius: 0.21,
      baseOrder: Math.min(2, tip.order),
      iterations: 2,
      stepLength: 0.38,
      parentSegId: anchorSeg ? anchorSeg.id : -1,
      nextIdBase: gameState.nextSegId,
      collideBoulderFn: resolveBoulderCollision
    });

    if (burst.segments.length > 0) {
      gameState.nextSegId = burst.nextIdCounter;
      var hitRock = false;
      for (var i = 0; i < burst.segments.length; i++) {
        var s = burst.segments[i];
        gameState.rootSegments.push(s);
        gameState.rootSegmentMap[s.id] = s;
        attachRootSegmentMesh(s);
        if (s.bouncedBoulder) {
          s.bouncedBoulder.bounceTimer = 1.0;
          hitRock = true;
        }
      }

      if (burst.mainEndSegment) {
        tip.anchorSegId = burst.mainEndSegment.id;
        tip.heading.copy(clampedDir);
      }

      gameState.moisture = Math.max(8, gameState.moisture - 0.9);
      syncHudGems();

      if (hitRock) {
        sound.playRockBounce();
      } else {
        sound.playRootStretch(Math.abs(startPt.y) / 26.0);
      }
    }
  }

  // Step-1 State Propagation: Checks if a grown L-system root segment touches a FULL WaterPocket
  function checkWaterPocketCollisions(seg) {
    var midX = (seg.start.x + seg.end.x) * 0.5;
    var midY = (seg.start.y + seg.end.y) * 0.5;

    for (var i = 0; i < world.waterPockets.length; i++) {
      var wp = world.waterPockets[i];
      if (wp.state !== 'FULL') continue;

      var hitR = wp.radius + 0.82;
      var hitRSq = hitR * hitR;
      var dxEnd = seg.end.x - wp.center.x;
      var dyEnd = seg.end.y - wp.center.y;
      var dxMid = midX - wp.center.x;
      var dyMid = midY - wp.center.y;

      if ((dxEnd * dxEnd + dyEnd * dyEnd) <= hitRSq || (dxMid * dxMid + dyMid * dyMid) <= hitRSq) {
        absorbWaterPocket(wp, seg);
      }
    }
  }

  function absorbWaterPocket(wp, triggerSeg) {
    wp.state = 'DRAINING';
    gameState.moisture = 100.0;
    gameState.absorbedCount++;

    if (!gameState.firstSpecialtyType && wp.stage === 2 && (wp.type === 'AMBER' || wp.type === 'AZURE' || wp.type === 'BERRY')) {
      gameState.firstSpecialtyType = wp.type;
    }

    if (wp.type === 'AMBER') gameState.absorbedByType.AMBER++;
    else if (wp.type === 'AZURE') gameState.absorbedByType.AZURE++;
    else if (wp.type === 'BERRY') gameState.absorbedByType.BERRY++;
    else if (wp.type === 'GREAT_LAKE') {
      gameState.absorbedByType.GREAT_LAKE++;
      gameState.deepLakeAbsorbed = true;
      if (!gameState.firstSpecialtyType) {
        var m = computeRootDirectionalMetrics();
        if (m.leftRatio > m.rightRatio + 0.12) gameState.firstSpecialtyType = 'AMBER';
        else if (m.rightRatio > m.leftRatio + 0.12) gameState.firstSpecialtyType = 'BERRY';
        else gameState.firstSpecialtyType = 'AZURE';
      }
    } else if (wp.type === 'HIDDEN_SPRING') {
      gameState.absorbedByType.HIDDEN_SPRING++;
      gameState.hiddenSpringAbsorbed = true;
    }

    gameState.rootRadiusScale = Math.min(1.85, 1.0 + gameState.absorbedCount * 0.12);
    for (var r = 0; r < gameState.rootSegments.length; r++) {
      var rs = gameState.rootSegments[r];
      if (rs.meshGroup && rs.growth > 0) {
        var sc = rs.rBottom * gameState.rootRadiusScale;
        rs.meshGroup.scale.x = sc;
        rs.meshGroup.scale.z = sc;
      }
    }

    var sapPath = buildPathToTrunk(triggerSeg.id);
    gameState.continuousDroplets.push({
      path: sapPath,
      waterType: wp.type
    });

    gameState.sapPackets.push({
      path: sapPath,
      progress: 0.0,
      speed: wp.isGreatLake ? 1.7 : 2.2,
      waterType: wp.type,
      isGreatLake: wp.isGreatLake
    });

    if (gameState.activeTips.length < 4 && !wp.isGreatLake) {
      var branchDir = new THREE.Vector3(wp.center.x <= 0 ? 0.65 : -0.65, -0.75, 0.1).normalize();
      var branchBurst = LSystemPlant.generateRootBurst({
        startPos: triggerSeg.end.clone(),
        targetDir: branchDir,
        baseRadius: 0.19,
        baseOrder: 1,
        iterations: 1,
        stepLength: 0.52,
        parentSegId: triggerSeg.id,
        nextIdBase: gameState.nextSegId,
        collideBoulderFn: resolveBoulderCollision
      });
      if (branchBurst.segments.length > 0) {
        gameState.nextSegId = branchBurst.nextIdCounter;
        branchBurst.segments.forEach(function (bs) {
          gameState.rootSegments.push(bs);
          gameState.rootSegmentMap[bs.id] = bs;
          attachRootSegmentMesh(bs);
        });
        if (branchBurst.mainEndSegment) {
          createActiveTip(branchBurst.mainEndSegment, branchDir);
        }
      }
    }

    sound.playWaterDrink(wp.isGreatLake);
    syncHudGems();
  }

  function syncHudGems() {
    for (var i = 0; i < world.waterPockets.length; i++) {
      var wp = world.waterPockets[i];
      var pip = document.getElementById('water-pip-' + i);
      if (!pip) continue;
      pip.className = 'water-pip' + (wp.state !== 'FULL' ? ' ' + wp.pipClass : '');
    }

    var fillEl = document.getElementById('moisture-aura-fill');
    if (fillEl) {
      var pct = gameState.isFailedDormant ? 0 : clampVal(gameState.moisture, 0, 100);
      fillEl.style.width = pct.toFixed(1) + '%';
      if (pct < 35) fillEl.classList.add('low-moisture');
      else fillEl.classList.remove('low-moisture');
    }

    var viewBtn = document.getElementById('btn-camera-toggle');
    if (viewBtn) {
      if (gameState.cameraMode === 'TREE_PANORAMA') viewBtn.classList.add('active-highlight');
      else viewBtn.classList.remove('active-highlight');
    }
  }

  function resetGame() {
    while (world.rootNetworkGroup.children.length > 0) {
      world.rootNetworkGroup.remove(world.rootNetworkGroup.children[0]);
    }

    gameState.stage = 1;
    gameState.terminalState = 'STATE_PLAYING_EXPLORE';
    gameState.isGoalAchieved = false;
    gameState.isFailedDormant = false;
    gameState.canExtendRoot = true;
    gameState.moisture = 100.0;
    gameState.absorbedCount = 0;
    gameState.firstSpecialtyType = null;
    gameState.absorbedByType = { AMBER: 0, AZURE: 0, BERRY: 0, GREAT_LAKE: 0, HIDDEN_SPRING: 0 };
    gameState.deepLakeAbsorbed = false;
    gameState.hiddenSpringAbsorbed = false;

    gameState.rootSegments = [];
    gameState.rootSegmentMap = {};
    gameState.nextSegId = 1;
    gameState.rootRadiusScale = 1.0;
    gameState.activeTips = [];
    gameState.selectedTipIndex = 0;
    gameState.sapPackets = [];
    gameState.continuousDroplets = [];

    gameState.cameraMode = 'ROOT_EXPLORE';
    gameState.camAzimuth = 0.0;
    gameState.camElevation = 0.05;
    gameState.camFocusX = 0.0;
    gameState.camFocusY = -2.2;
    gameState.camDistance = 17.0;
    gameState.finaleRevealTimer = 0;

    world.dormantFailureGroup.visible = false;
    world.cloudInstanced.visible = false;
    world.rainbowGroup.visible = false;
    world.birdsGroup.visible = false;
    world.sapDropletInstanced.count = 0;
    world.updateSkyStage(1);

    var resetBtn = document.getElementById('btn-replant');
    if (resetBtn) resetBtn.classList.remove('pulse-attention');

    for (var i = 0; i < world.waterPockets.length; i++) {
      var wp = world.waterPockets[i];
      wp.state = 'FULL';
      wp.fillLevel = 1.0;
      wp.waterMesh.visible = true;
      wp.rippleRing.visible = true;
      wp.waterMesh.scale.set(1.0, wp.isGreatLake ? 0.36 : 0.44, 0.64);
    }

    var initBurst = LSystemPlant.generateRootBurst({
      startPos: new THREE.Vector3(0, -0.18, 0.15),
      targetDir: new THREE.Vector3(0, -1, 0),
      baseRadius: 0.24,
      baseOrder: 0,
      iterations: 1,
      stepLength: 0.72,
      parentSegId: -1,
      nextIdBase: 1
    });

    gameState.nextSegId = initBurst.nextIdCounter;
    initBurst.segments.forEach(function (s) {
      s.growth = 1.0;
      gameState.rootSegments.push(s);
      gameState.rootSegmentMap[s.id] = s;
      attachRootSegmentMesh(s);
    });

    if (initBurst.mainEndSegment) {
      createActiveTip(initBurst.mainEndSegment, new THREE.Vector3(0, -1, 0));
    }

    rebuildWorldTree3D();
    syncHudGems();
  }

  function updateSimulation(dt, elapsed) {
    // 1. Animate sequential L-system root growth strictly from parent to tip!
    for (var i = 0; i < gameState.rootSegments.length; i++) {
      var seg = gameState.rootSegments[i];
      if (seg.growth >= 1.0) continue;

      var parentReady = (seg.parentId === -1);
      if (!parentReady) {
        var parentSeg = gameState.rootSegmentMap[seg.parentId];
        parentReady = (!parentSeg || parentSeg.growth >= 0.98);
      }

      if (parentReady) {
        seg.growth = Math.min(1.0, seg.growth + dt * 16.5);
        var rScale = seg.rBottom * gameState.rootRadiusScale;
        var curLen = Math.max(0.01, seg.fullLength * seg.growth);
        seg.meshGroup.scale.set(rScale, curLen, rScale);
        seg.jointMesh.scale.set(0.92, (rScale / curLen) * 0.92, 0.92);

        if (seg.growth >= 0.98) {
          checkWaterPocketCollisions(seg);
        }
      }
    }

    // 2. Update glowing active root tip buds & pulsing selection torus
    for (var t = 0; t < gameState.activeTips.length; t++) {
      var tip = gameState.activeTips[t];
      // Walk back up parent chain to show bud at the current furthest grown segment along this spine
      var trackSeg = gameState.rootSegmentMap[tip.anchorSegId];
      while (trackSeg && trackSeg.growth <= 0.001 && trackSeg.parentId !== -1) {
        var pSeg = gameState.rootSegmentMap[trackSeg.parentId];
        if (!pSeg) break;
        trackSeg = pSeg;
      }
      if (trackSeg) {
        tip.position.lerpVectors(trackSeg.start, trackSeg.end, trackSeg.growth);
        tip.budGroup.position.copy(tip.position);
      }
      var isSel = (t === gameState.selectedTipIndex) && gameState.canExtendRoot;
      var pulse = 1.0 + Math.sin(elapsed * 5.2 + t) * (isSel ? 0.20 : 0.08);
      tip.budMesh.scale.setScalar((isSel ? 1.25 : 0.92) * pulse);
      tip.haloMesh.visible = isSel;
      if (isSel) {
        tip.haloMesh.rotation.z = elapsed * 1.8;
        tip.haloMesh.scale.setScalar(0.95 + Math.sin(elapsed * 4.5) * 0.16);
      }
    }

    // 3. Animate boulder "poyon!" squash-and-stretch bounce
    for (var b = 0; b < world.boulders.length; b++) {
      var bld = world.boulders[b];
      if (bld.bounceTimer > 0) {
        bld.bounceTimer = Math.max(0, bld.bounceTimer - dt * 3.4);
        var wob = Math.sin(bld.bounceTimer * Math.PI * 3.0) * bld.bounceTimer * 0.18;
        bld.mesh.scale.set(1.0 + wob, 1.0 - wob * 0.85, 1.0 + wob * 0.5);
      } else {
        bld.mesh.scale.set(1, 1, 1);
      }
    }

    // 4. Animate water surface UV ripples & draining basins
    var wMap = world.textures.waterSurface.map;
    wMap.offset.x = (elapsed * 0.045) % 1.0;
    wMap.offset.y = (elapsed * 0.032) % 1.0;

    for (var w = 0; w < world.waterPockets.length; w++) {
      var wp = world.waterPockets[w];
      if (wp.state === 'DRAINING') {
        wp.fillLevel = Math.max(0.14, wp.fillLevel - dt * 1.25);
        var baseSY = wp.isGreatLake ? 0.36 : 0.44;
        wp.waterMesh.scale.set(wp.fillLevel, baseSY * wp.fillLevel, 0.64 * wp.fillLevel);
        if (wp.fillLevel <= 0.15) {
          wp.state = 'ABSORBED';
          wp.rippleRing.visible = false;
        }
      } else if (wp.state === 'FULL') {
        var rScaleW = 0.92 + Math.sin(elapsed * 2.6 + w) * 0.10;
        wp.rippleRing.scale.set(rScaleW, rScaleW, 1);
      }
    }

    // 5. Step-2 State Propagation: Advance SapPackets along root network into World Tree!
    for (var sp = gameState.sapPackets.length - 1; sp >= 0; sp--) {
      var pkt = gameState.sapPackets[sp];
      pkt.progress += dt * pkt.speed;
      if (pkt.progress >= 1.0) {
        gameState.sapPackets.splice(sp, 1);
        rebuildWorldTree3D();
        if (!pkt.isGreatLake) {
          sound.playTreeBloom(false);
        }
      }
    }

    // 6. Render luminous Sap Droplets flowing continuously up absorbed root paths
    var dropIdx = 0;
    var maxDrops = world.INSTANCE_COUNTS.SAP_DROPLETS;
    for (var pIdx = 0; pIdx < gameState.sapPackets.length && dropIdx < maxDrops; pIdx++) {
      var ap = gameState.sapPackets[pIdx];
      if (ap.path.length >= 2) {
        var fIdx = Math.min(ap.path.length - 2, Math.floor(ap.progress * (ap.path.length - 1)));
        var localT = (ap.progress * (ap.path.length - 1)) - fIdx;
        tempVec.lerpVectors(ap.path[fIdx], ap.path[fIdx + 1], localT);
        tempVec.z += 0.25;
        tempDummy.position.copy(tempVec);
        tempDummy.rotation.set(0, elapsed * 3, 0);
        tempDummy.scale.setScalar(0.85);
        tempDummy.updateMatrix();
        world.sapDropletInstanced.setMatrixAt(dropIdx++, tempDummy.matrix);
      }
    }
    for (var cd = 0; cd < gameState.continuousDroplets.length && dropIdx < maxDrops; cd++) {
      var stream = gameState.continuousDroplets[cd];
      if (stream.path.length < 2) continue;
      for (var d = 0; d < 6 && dropIdx < maxDrops; d++) {
        var cyc = ((elapsed * 0.36 + d / 6 + cd * 0.21) % 1.0);
        var sIdx = Math.min(stream.path.length - 2, Math.floor(cyc * (stream.path.length - 1)));
        var sT = (cyc * (stream.path.length - 1)) - sIdx;
        tempVec.lerpVectors(stream.path[sIdx], stream.path[sIdx + 1], sT);
        tempVec.z += 0.22;
        tempDummy.position.copy(tempVec);
        tempDummy.rotation.set(0, cyc * Math.PI * 2, 0);
        tempDummy.scale.setScalar(0.46);
        tempDummy.updateMatrix();
        world.sapDropletInstanced.setMatrixAt(dropIdx++, tempDummy.matrix);
      }
    }
    world.sapDropletInstanced.count = dropIdx;
    world.sapDropletInstanced.instanceMatrix.needsUpdate = true;

    // 7. Smooth pop-in & gentle breeze sway on World Tree + sleeping moles + birds + dormant bubbles
    if (gameState.treeGrowAnim < 1.0) {
      gameState.treeGrowAnim = Math.min(1.0, gameState.treeGrowAnim + dt * 1.8);
      var ease = 1 - Math.pow(1 - gameState.treeGrowAnim, 3);
      var sPop = 0.82 + 0.18 * ease;
      world.worldTreeGroup.scale.set(sPop, sPop, sPop);
    } else {
      world.worldTreeGroup.rotation.z = Math.sin(elapsed * 1.1) * 0.016;
    }

    for (var m = 0; m < world.sleepingMoles.length; m++) {
      var breath = 1.0 + Math.sin(elapsed * 2.1 + m * 1.5) * 0.055;
      world.sleepingMoles[m].scale.set(1.0, breath, 1.0);
    }

    if (world.birdsGroup.visible) {
      var birdOrbitY = Math.max(3.5, gameState.treeMaxHeight * 0.72);
      for (var bi = 0; bi < world.birds.length; bi++) {
        var bd = world.birds[bi];
        var ba = elapsed * 0.75 + bd.phase;
        var br = 3.2 + (bi % 2) * 1.8;
        bd.group.position.set(Math.cos(ba) * br, birdOrbitY + Math.sin(elapsed * 2.0 + bi) * 0.55, Math.sin(ba) * br * 0.7);
        bd.group.rotation.y = -ba + Math.PI * 0.5;
        var flap = Math.sin(elapsed * 11.0 + bi) * 0.45;
        bd.wingL.rotation.x = flap;
        bd.wingR.rotation.x = -flap;
      }
    }

    if (world.dormantFailureGroup.visible) {
      for (var sb = 0; sb < world.sleepBubbles.length; sb++) {
        var bub = world.sleepBubbles[sb];
        var bPhase = (elapsed * 0.65 + sb * 0.33) % 1.0;
        bub.position.y = 0.55 + bPhase * 1.5;
        bub.position.x = 0.32 + Math.sin(bPhase * Math.PI * 2 + sb) * 0.25;
        bub.scale.setScalar(Math.sin(bPhase * Math.PI) * 1.15);
      }
    }

    // 8. True 3D PerspectiveCamera Dynamic Framing & Parallax Orbit
    if (gameState.finaleRevealTimer > 0) {
      gameState.finaleRevealTimer = Math.max(0, gameState.finaleRevealTimer - dt);
    }

    var targetFocusX = 0;
    var targetFocusY = -2.5;
    var targetDist = 17.5;
    var targetAz = gameState.camAzimuth;
    var targetEl = gameState.camElevation;

    if (gameState.cameraMode === 'TREE_PANORAMA') {
      if (gameState.isFailedDormant) {
        targetFocusX = 0;
        targetFocusY = 0.7;
        targetDist = 10.5;
        targetEl = 0.16;
      } else {
        targetFocusX = 0;
        targetFocusY = Math.max(2.2, gameState.treeMaxHeight * 0.48);
        targetDist = Math.max(15.5, gameState.treeMaxHeight * 1.48 + 7.5);
        targetEl = 0.08 + Math.sin(elapsed * 0.35) * 0.03;
        if (!pointerState.isDown) {
          targetAz = Math.sin(elapsed * 0.28) * 0.34;
        }
      }
    } else {
      var selTip = gameState.activeTips[gameState.selectedTipIndex];
      if (selTip) {
        targetFocusX = selTip.position.x * 0.42;
        targetFocusY = Math.min(-1.8, selTip.position.y * 0.85 + 0.6);
        targetDist = 16.5 + Math.min(8.5, Math.abs(selTip.position.y) * 0.26);
        if (pointerState.mode === 'DRAG_ROOT') {
          gameState.camAzimuth = clampVal(-selTip.position.x * 0.036, -0.52, 0.52);
          targetAz = gameState.camAzimuth;
        }
      }
    }

    var lerpK = Math.min(1.0, dt * 4.2);
    gameState.camFocusX += (targetFocusX - gameState.camFocusX) * lerpK;
    gameState.camFocusY += (targetFocusY - gameState.camFocusY) * lerpK;
    gameState.camDistance += (targetDist - gameState.camDistance) * lerpK;

    var az = (gameState.cameraMode === 'TREE_PANORAMA' && !pointerState.isDown) ? targetAz : gameState.camAzimuth;
    var el = targetEl;
    var camX = gameState.camFocusX + Math.sin(az) * Math.cos(el) * gameState.camDistance;
    var camY = gameState.camFocusY + Math.sin(el) * gameState.camDistance;
    var camZ = Math.cos(az) * Math.cos(el) * gameState.camDistance;

    world.camera.position.lerp(tempVec.set(camX, camY, camZ), Math.min(1.0, dt * 5.5));
    world.camera.lookAt(gameState.camFocusX, gameState.camFocusY, 0);
  }

  function bindPointerControls(canvas) {
    canvas.addEventListener('pointerdown', function (ev) {
      sound.unlock();
      if (pointerState.isDown) return;

      pointerState.isDown = true;
      pointerState.pointerId = ev.pointerId;
      pointerState.downClientX = ev.clientX;
      pointerState.downClientY = ev.clientY;
      pointerState.lastClientX = ev.clientX;
      pointerState.lastClientY = ev.clientY;
      pointerState.movedPx = 0;

      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      }

      screenToUndergroundWorld(ev.clientX, ev.clientY, pointerState.downWorld);
      pointerState.currentWorld.copy(pointerState.downWorld);

      if (gameState.isFailedDormant) {
        if (pointerState.downWorld.distanceTo(new THREE.Vector3(0, 0.65, 0.15)) < 2.6) {
          resetGame();
        }
        pointerState.mode = 'ORBIT_CAMERA';
        return;
      }

      var bestIdx = -1;
      var bestDist = Infinity;
      for (var i = 0; i < gameState.activeTips.length; i++) {
        var d = gameState.activeTips[i].position.distanceTo(pointerState.downWorld);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }

      if (bestIdx !== -1 && (bestDist <= 4.8 || pointerState.downWorld.y < -0.1)) {
        if (bestDist <= 2.8 && bestIdx !== gameState.selectedTipIndex) {
          gameState.selectedTipIndex = bestIdx;
          sound.playTipSelect();
        }
        gameState.cameraMode = 'ROOT_EXPLORE';
        pointerState.mode = 'DRAG_ROOT';
        pointerState.lastBurstPos.copy(pointerState.downWorld);
      } else {
        pointerState.mode = 'ORBIT_CAMERA';
      }
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!pointerState.isDown || ev.pointerId !== pointerState.pointerId) return;

      var dxPx = ev.clientX - pointerState.lastClientX;
      var dyPx = ev.clientY - pointerState.lastClientY;
      pointerState.movedPx += Math.hypot(dxPx, dyPx);
      pointerState.lastClientX = ev.clientX;
      pointerState.lastClientY = ev.clientY;

      screenToUndergroundWorld(ev.clientX, ev.clientY, pointerState.currentWorld);

      if (pointerState.mode === 'DRAG_ROOT' && gameState.canExtendRoot) {
        processRootDragInput(pointerState.currentWorld, pointerState.downWorld);
      } else if (pointerState.mode === 'ORBIT_CAMERA') {
        gameState.camAzimuth = clampVal(gameState.camAzimuth - dxPx * 0.0055, -0.68, 0.68);
        gameState.camElevation = clampVal(gameState.camElevation + dyPx * 0.004, -0.24, 0.36);
      }
    });

    function onPointerEnd(ev) {
      if (!pointerState.isDown || ev.pointerId !== pointerState.pointerId) return;
      if (pointerState.movedPx < 14 && !gameState.isFailedDormant) {
        if (pointerState.downWorld.y > 1.0) {
          gameState.cameraMode = (gameState.cameraMode === 'TREE_PANORAMA') ? 'ROOT_EXPLORE' : 'TREE_PANORAMA';
          syncHudGems();
        } else {
          for (var i = 0; i < gameState.activeTips.length; i++) {
            if (gameState.activeTips[i].position.distanceTo(pointerState.downWorld) <= 2.6) {
              gameState.selectedTipIndex = i;
              gameState.cameraMode = 'ROOT_EXPLORE';
              sound.playTipSelect();
              break;
            }
          }
        }
      }
      pointerState.isDown = false;
      pointerState.mode = 'NONE';
    }

    canvas.addEventListener('pointerup', onPointerEnd);
    canvas.addEventListener('pointercancel', onPointerEnd);
  }

  function bindHudButtons() {
    var btnCam = document.getElementById('btn-camera-toggle');
    if (btnCam) {
      btnCam.addEventListener('click', function (ev) {
        ev.stopPropagation();
        sound.unlock();
        if (gameState.isFailedDormant) return;
        gameState.cameraMode = (gameState.cameraMode === 'TREE_PANORAMA') ? 'ROOT_EXPLORE' : 'TREE_PANORAMA';
        sound.playTipSelect();
        syncHudGems();
      });
    }

    var btnMute = document.getElementById('btn-sound-toggle');
    if (btnMute) {
      btnMute.addEventListener('click', function (ev) {
        ev.stopPropagation();
        sound.unlock();
        var isMuted = sound.toggleMute();
        var waveGroup = document.getElementById('svg-sound-waves');
        var muteSlash = document.getElementById('svg-sound-slash');
        if (waveGroup) waveGroup.style.display = isMuted ? 'none' : 'block';
        if (muteSlash) muteSlash.style.display = isMuted ? 'block' : 'none';
      });
    }

    var btnReplant = document.getElementById('btn-replant');
    if (btnReplant) {
      btnReplant.addEventListener('click', function (ev) {
        ev.stopPropagation();
        sound.unlock();
        resetGame();
        sound.playTipSelect();
      });
    }
  }

  /**
   * Deterministic Interactive State Verification Suite (`window.__verifyInteractiveStates()`)
   */
  function verifyInteractiveStates() {
    function stepSimFrames(frames) {
      for (var f = 0; f < frames; f++) {
        updateSimulation(0.05, f * 0.05);
      }
    }

    function driveRootAlongWaypoints(waypoints) {
      var startW = new THREE.Vector3(0, -1.0, 0.15);
      for (var w = 0; w < waypoints.length; w++) {
        var target = new THREE.Vector3(waypoints[w][0], waypoints[w][1], 0.15);
        for (var step = 0; step < 22; step++) {
          processRootDragInput(target, startW);
          stepSimFrames(10);
          if (gameState.isFailedDormant) break;
        }
      }
      stepSimFrames(30);
    }

    var results = [];

    // Case 1: Reverse Upward Drag out of soil -> Un-autocorrected Failure State
    resetGame();
    processRootDragInput(new THREE.Vector3(0, 2.6, 0.15), new THREE.Vector3(0, -1.0, 0.15));
    stepSimFrames(15);
    results.push({
      inputCase: 'CASE_1_REVERSE_UPWARD_DRAG',
      concreteInput: { downWorld: [0, -1.0], targetWorld: [0, +2.6], dragDeltaY: +3.6 },
      conditionFormula: '(targetWorld.y >= 1.85 && dragDeltaY >= 1.35 && absorbedCount === 0) || (moisture <= 0 && absorbedCount === 0)',
      arrivalStateId: gameState.terminalState,
      isGoalAchieved: gameState.isGoalAchieved,
      canExtendRoot: gameState.canExtendRoot,
      dormantPodVisible: world.dormantFailureGroup.visible,
      treeVisible: world.worldTreeGroup.visible
    });

    // Case 2: Leftward Amber Route -> Great Underground Lake
    resetGame();
    driveRootAlongWaypoints([
      [-3.5, -4.1],
      [-6.8, -8.2],
      [-7.1, -12.4],
      [-5.6, -16.8],
      [-2.8, -21.2],
      [0.0, -24.2]
    ]);
    results.push({
      inputCase: 'CASE_2_LEFT_AMBER_ROUTE',
      concreteInput: { routeWaypoints: [[-3.5, -4.1], [-7.1, -12.4], [0.0, -24.2]] },
      conditionFormula: "deepLakeAbsorbed && (firstSpecialtyType === 'AMBER' || leftRatio - rightRatio >= 0.16)",
      arrivalStateId: gameState.terminalState,
      isGoalAchieved: gameState.isGoalAchieved,
      treeGrammarId: gameState.treeGrammarId,
      starFruitCount: gameState.activeFruitCounts.STAR,
      rainbowVisible: world.rainbowGroup.visible
    });

    // Case 3: Central Azure Route -> Great Underground Lake
    resetGame();
    driveRootAlongWaypoints([
      [-2.1, -4.1],
      [-1.7, -8.0],
      [0.0, -13.1],
      [0.0, -16.8],
      [2.1, -21.0],
      [0.0, -24.2]
    ]);
    results.push({
      inputCase: 'CASE_3_CENTER_AZURE_ROUTE',
      concreteInput: { routeWaypoints: [[-2.1, -4.1], [0.0, -13.1], [0.0, -24.2]] },
      conditionFormula: "deepLakeAbsorbed && firstSpecialtyType === 'AZURE' && |leftRatio - rightRatio| < 0.16",
      arrivalStateId: gameState.terminalState,
      isGoalAchieved: gameState.isGoalAchieved,
      treeGrammarId: gameState.treeGrammarId,
      dewFruitCount: gameState.activeFruitCounts.DEW,
      rainbowVisible: world.rainbowGroup.visible
    });

    // Case 4: Rightward Berry Route -> Great Underground Lake
    resetGame();
    driveRootAlongWaypoints([
      [3.5, -4.4],
      [6.6, -8.2],
      [7.1, -12.5],
      [5.5, -16.8],
      [2.6, -21.2],
      [0.0, -24.2]
    ]);
    results.push({
      inputCase: 'CASE_4_RIGHT_BERRY_ROUTE',
      concreteInput: { routeWaypoints: [[3.5, -4.4], [7.1, -12.5], [0.0, -24.2]] },
      conditionFormula: "deepLakeAbsorbed && (firstSpecialtyType === 'BERRY' || rightRatio - leftRatio >= 0.16)",
      arrivalStateId: gameState.terminalState,
      isGoalAchieved: gameState.isGoalAchieved,
      treeGrammarId: gameState.treeGrammarId,
      appleFruitCount: gameState.activeFruitCounts.APPLE,
      rainbowVisible: world.rainbowGroup.visible
    });

    resetGame();

    var uniqueStates = {};
    results.forEach(function (r) { uniqueStates[r.arrivalStateId] = true; });
    var distinctCount = Object.keys(uniqueStates).length;
    var hasFail = results[0].arrivalStateId === 'STATE_FAIL_UPROOTED_DRY_DORMANT' && !results[0].canExtendRoot && results[0].dormantPodVisible;
    var hasGoals = results[1].isGoalAchieved && results[2].isGoalAchieved && results[3].isGoalAchieved;

    return {
      passed: (distinctCount === 4 && hasFail && hasGoals),
      distinctArrivalStateCount: distinctCount,
      results: results
    };
  }

  function startApp() {
    var canvas = document.getElementById('webgl-canvas');
    if (!canvas) return;

    sound = new SoundEngine();
    world = GameWorldBuilder.build(canvas);
    clock = new THREE.Clock();

    resetGame();
    bindPointerControls(canvas);
    bindHudButtons();

    window.addEventListener('resize', function () {
      var w = window.innerWidth;
      var h = window.innerHeight;
      world.camera.aspect = w / h;
      world.camera.updateProjectionMatrix();
      world.renderer.setSize(w, h);
    });

    if (animFrameId) cancelAnimationFrame(animFrameId);
    var elapsedTotal = 0;
    function animate() {
      animFrameId = requestAnimationFrame(animate);
      var dt = Math.min(0.05, clock.getDelta());
      elapsedTotal += dt;
      updateSimulation(dt, elapsedTotal);
      world.renderer.render(world.scene, world.camera);
    }
    animate();
  }

  global.__verifyInteractiveStates = verifyInteractiveStates;
  global.__getGameStateSnapshot = function () { return gameState; };

  window.addEventListener('load', startApp);
})(window);

/* ============================================================================
 * 【仕様明記 1】Lシステム植物法（L-system）の文法規則とInstancedMesh総インスタンス数
 * ----------------------------------------------------------------------------
 * ■ 世界樹の幹・枝（World Tree L-System）
 *   - 共通減衰率（太さの減衰率）: r_{d+1} = r_d × 0.72 （分岐深さ d ごとに 0.72 倍）
 *   - 反復回数（Iterations）:
 *       n = 1（双葉・初期苗） → n = 2（第1段階：浅層吸水後）
 *       → n = 3（第2段階：中層吸水後） → n = 4（第3段階：地底大水源到達フィナーレ）
 *   - 生成規則バリエーション（根の伸長方向比率と最初に吸った水源種別で選択）:
 *     1) SAPLING（初期〜若木）:
 *        初期記号: "FX"
 *        生成規則: X -> F/[+&XL]//[+&XL]//[+&XL]FX , F -> FF
 *        分岐角度: 27°（ロール角 120°）
 *     2) AMBER_LEFT（左広がり黄金樹冠：琥珀水優先または左方根優勢）:
 *        初期記号: "FX"
 *        生成規則: X -> F[++&XLF]/[+&XLF]//[-^XL]F[+XL] , F -> FF
 *        分岐角度: 29°（ロール角 132°）
 *     3) AZURE_SPIRE（雲突き塔状樹冠：青水優先または中央深根優勢）:
 *        初期記号: "FFX"
 *        生成規則: X -> F/[+&XL]//[+&XL]//[+&XL]FFXL , F -> FF
 *        分岐角度: 22°（黄金角ロール 137.5°）
 *     4) BERRY_RIGHT / BALANCED_UMBRELLA（右広がり／大傘樹冠：甘露水優先または左右均等根）:
 *        初期記号: "FX"
 *        生成規則: X -> F[--&XLF]/[-&XLF]//[+^XL]F[-XL] （均等時は X -> F/[++&XLF]//[++&XLF]//[++&XLF]L） , F -> FF
 *        分岐角度: 31°〜34°（ロール角 120°〜128°）
 *
 * ■ 地下の根ネットワーク（Underground Root L-System）
 *   - 初期記号（Axiom）: "R"
 *   - 生成規則（Production Rules）:
 *       R -> G[+r][-r]GR
 *       r -> G[+&g][-^g]
 *       g -> G
 *       G -> GG
 *   - 反復回数: 初期主根 n = 1、ドラッグ伸長バーストごと n = 2
 *   - 分岐角度: 28°（ロール角 112°）
 *   - 太さの減衰率: r_{k+1} = r_k × 0.76
 *   - 先端伸長アニメーション: 生成された分岐木構造（parentId -> child）に従い、
 *     親セグメントの growth が 1.0 に達した後にのみ子セグメントと先端成長芽が 0.0 -> 1.0 へ順次伸長する。
 *
 * ■ InstancedMesh 総インスタンス数
 *   - 世界樹の葉（leafInstanced）               : 1,200 インスタンス
 *   - 星形の光る実（starFruitInstanced）         :   120 インスタンス
 *   - ぷるぷる水滴の実（dewFruitInstanced）      :   120 インスタンス
 *   - まんまるリンゴ風の実（appleFruitInstanced）:   120 インスタンス
 *   ★ 葉＋実の総インスタンス数                  : 1,560 インスタンス（葉 1,200 ＋ 実 360）
 *   - （参考：環境密度向上用の補助 InstancedMesh）:
 *       草原の草束 180 ＋ 地中小石 90 ＋ 根内上昇水滴 96 ＋ 地底鉱石結晶 36 ＋ 雲海 24 ＝ 426 インスタンス
 *       シーン内全 InstancedMesh 合計            : 1,986 インスタンス
 *
 * ============================================================================
 * 【仕様明記 2】全マテリアルとプロシージャルマップ（map / bumpMap / roughnessMap）対応表
 * ----------------------------------------------------------------------------
 * No. | マテリアル名        | 対象オブジェクト               | 生成関数（解像度）                        | map | bumpMap | roughnessMap
 * ----|---------------------|--------------------------------|-------------------------------------------|-----|---------|-------------
 *  1  | matGroundMeadow     | 地上の草原島・遠景の丘         | generateGroundGrassTexture (1024×1024)    | 有  | 有      | 有
 *  2  | matStrataShallow    | 第1段階：浅いやわらか土層      | generateStrataSoilTexture#1 (1024×1024)   | 有  | 有      | 有
 *  3  | matStrataMid        | 第2段階：丸岩の中層赤土層      | generateStrataSoilTexture#2 (512×512)     | 有  | 有      | 有
 *  4  | matStrataDeep       | 第3段階：深層岩盤・最深床      | generateStrataSoilTexture#3 (512×512)     | 有  | 有      | 有
 *  5  | matDrySandBorder    | 外周乾燥砂柱・休眠種ボール     | generateStrataSoilTexture#4 (512×512)     | 有  | 有      | 有
 *  6  | matTreeBark         | 世界樹の幹・枝・根元フレア     | generateTreeBarkTexture (512×512)         | 有  | 有      | 有
 *  7  | matRootWood         | 地下Lシステム根ネットワーク    | generateRootWoodTexture (512×512)         | 有  | 有      | 有
 *  8  | matRootBudTip       | 根の先端成長芽（ぷっくり発光） | generateLuminousCrystalMetalTex (512×512) | 有  | 有      | 有
 *  9  | matBoulderStone     | 丸岩16個・水鉢7基・地中小石90個| generateBoulderStoneTexture (512×512)     | 有  | 有      | 有
 * 10  | matWaterAmber       | 陽だまり琥珀水面・波紋リング   | generateWaterSurfaceTexture (512×512)     | 有  | 有      | 有
 * 11  | matWaterAzure       | 澄んだ青水面・波紋リング       | generateWaterSurfaceTexture (512×512)     | 有  | 有      | 有
 * 12  | matWaterBerry       | ベリー色の甘露水面・波紋リング | generateWaterSurfaceTexture (512×512)     | 有  | 有      | 有
 * 13  | matWaterGreatLake   | 地底大水源・隠し小泉水面       | generateWaterSurfaceTexture (512×512)     | 有  | 有      | 有
 * 14  | matLeafCanopy       | 世界樹の葉1200枚・草束180個・虹| generateLeafCanopyTexture (512×512)       | 有  | 有      | 有
 * 15  | matFruitStar        | 星形の実120個・鉱石結晶・虹等  | generateLuminousCrystalMetalTex (512×512) | 有  | 有      | 有
 * 16  | matFruitDew         | 水滴の実120個・上昇水滴96個・虹| generateLuminousCrystalMetalTex (512×512) | 有  | 有      | 有
 * 17  | matFruitApple       | リンゴ風の実120個・鼻・虹      | generateLuminousCrystalMetalTex (512×512) | 有  | 有      | 有
 * 18  | matBrassMetal       | 根元真鍮リング・モグラ帽       | generateLuminousCrystalMetalTex (512×512) | 有  | 有      | 有
 * 19  | matPlushCloth       | 眠るぬいぐるみモグラ・鳥・雲海 | generateWovenPlushClothTexture (512×512)  | 有  | 有      | 有
 * (補助エフェクト用非PBRデカール/背景2種):
 * 20  | matContactShadow    | 各接地部の放射AO接触影デカール | generateContactShadowTexture (512×512)    | 有  | -(透過AO)| -(透過AO)
 * 21  | matSkyDome          | 空グラデーション天球ドーム     | createSkyGradientTexture (1024×512)       | 有  | -(天球) | -(天球)
 *
 * ============================================================================
 * 【仕様明記 3】インタラクティブ実装の完了条件（入力値・発火条件式・到達状態ID・構造変化）
 * ----------------------------------------------------------------------------
 * ■ 状態伝播ルール（3段階クロスエンティティ連鎖）:
 *   要素A（RootTip/RootSegment のドラッグ伸長完了 growth >= 0.98）
 *   → 要素B（WaterPocket との空間交差発火 state:'FULL'->'DRAINING' ＆ 上昇 SapPacket 生成）
 *   → 要素C（SapPacket が根元到達 progress >= 1.0 で WorldTree の L-System 再生成＆果実 InstancedMesh 分岐生成）
 *   → 要素D（WorldTree 樹高と水源達成度に応じ SkyEnvironment の鳥・雲海・虹アーチが出現）
 *
 * ■ 具体的入力値と排他的到達状態の対応（window.__verifyInteractiveStates() で自動検証可能）:
 *   1) 【目標不成立状態（自動補正なし・逆方向引き抜き／乾燥過負荷破綻）】
 *      - 具体的入力値: downWorld = (0, -1.0), targetWorld = (0, +2.6) [地上乾燥域への逆方向ドラッグ dragDeltaY = +3.6]
 *        （または外周乾燥砂域 |targetWorld.x| >= 11.9 への連続空振りドラッグで moisture <= 0）
 *      - 発火条件式: (targetWorld.y >= 1.85 && dragDeltaY >= 1.35 && absorbedCount === 0) || (moisture <= 0 && absorbedCount === 0)
 *      - 到達状態ID: "STATE_FAIL_UPROOTED_DRY_DORMANT"
 *      - 発生する構造変化: canExtendRoot = false となり根の成長芽リングが閉鎖・伸長操作不能化。地上の苗メッシュが非表示となり、
 *        丸まった休眠種ボールと睡眠バブル（dormantFailureGroup.visible = true）へ置換。自動復帰せず植え直しボタンのみ実行可能。
 *
 *   2) 【目標成立状態①（左方琥珀ルート・黄金左広がり星実世界樹）】
 *      - 具体的入力値: 左方ドラッグ経路 waypoints = [(-3.5, -4.1) -> (-7.1, -12.4)[琥珀水] -> (0.0, -24.2)[地底大水源]]
 *      - 発火条件式: deepLakeAbsorbed === true && (firstSpecialtyType === 'AMBER' || leftRatio - rightRatio >= 0.16)
 *      - 到達状態ID: "STATE_GOAL_AMBER_STAR_CANOPY"
 *      - 発生する構造変化: 世界樹が非対称左広がり文法 "AMBER_LEFT"（反復4回）で生成され、黄金樹皮色と星形の実（starFruitInstanced）が
 *        主冠を占有し、雲海・虹アーチ・周回する鳥が出現。
 *
 *   3) 【目標成立状態②（中央青水ルート・雲突き塔状水滴世界樹）】
 *      - 具体的入力値: 中央深部ドラッグ経路 waypoints = [(-2.1, -4.1) -> (0.0, -13.1)[青水] -> (0.0, -24.2)[地底大水源]]
 *      - 発火条件式: deepLakeAbsorbed === true && firstSpecialtyType === 'AZURE' && Math.abs(leftRatio - rightRatio) < 0.16
 *      - 到達状態ID: "STATE_GOAL_AZURE_SPIRE_CANOPY"
 *      - 発生する構造変化: 世界樹が狭角22°高塔文法 "AZURE_SPIRE"（反復4回）で垂直に高く生成され、水滴の実（dewFruitInstanced）が
 *        主冠に実り、雲海・虹アーチが出現。
 *
 *   4) 【目標成立状態③（右方甘露ルート・右広がりリンゴ実世界樹）】
 *      - 具体的入力値: 右方ドラッグ経路 waypoints = [(+3.5, -4.4) -> (+7.1, -12.5)[甘露水] -> (0.0, -24.2)[地底大水源]]
 *      - 発火条件式: deepLakeAbsorbed === true && (firstSpecialtyType === 'BERRY' || rightRatio - leftRatio >= 0.16)
 *      - 到達状態ID: "STATE_GOAL_BERRY_RIGHT_CANOPY"
 *      - 発生する構造変化: 世界樹が右広がり広角文法 "BERRY_RIGHT"（反復4回）で生成され、赤みの樹皮とまんまるリンゴ風の実
 *        （appleFruitInstanced）が主冠を彩り、雲海・虹アーチが出現。
 * ============================================================================ */
