// js/game.js
// Core 3D interactive game loop, voxel cutting/snapping/hammering state machine,
// 2 physical accumulations (repaired mosaic road + rattling shard crate mountain),
// 2-step+ cross-entity state propagation, and deterministic interactive verification harness.

(function (global) {
  'use strict';

  const OK = global.OKLCH;
  const TexGen = global.ProceduralTextures;
  const VG = global.VoxelGreedy;
  const Props = global.PropsBuilder;
  const Spec = global.StationsSpec;
  const SFX = global.SoundFX;

  const VOX_MAT = VG.VOX_MAT;
  const VS = Spec.VOXEL_SIZE; // 0.105m
  const CHUNK_NX = Spec.CHUNK_NX; // 28
  const CHUNK_NY = Spec.CHUNK_NY; // 5
  const CHUNK_NZ = Spec.CHUNK_NZ; // 32
  const CHUNK_LEN = CHUNK_NZ * VS; // 3.36m
  const ROAD_CENTER_X = -1.10;
  const ROAD_ORIGIN_Y = 0.02 - 4 * VS; // -0.40m -> y=1..3 top sits at +0.02m

  const BRICK_NX = Spec.BRICK_NX; // 16
  const BRICK_NY = Spec.BRICK_NY; // 3
  const BRICK_NZ = Spec.BRICK_NZ; // 12

  const WORKSTATION_X = 2.05;

  // Terminal interactive state IDs (anti-mock requirement)
  const TERMINAL_STATES = {
    PERFECT_SEATED: 'STATE_PERFECT_SEATED',
    MORTAR_SEATED: 'STATE_MORTAR_SEATED',
    OVERFLOW_BOUNCE: 'STATE_OVERFLOW_BOUNCE',
    CUT_MISS: 'STATE_CUT_MISS'
  };

  let renderer, scene, camera, sunLight;
  let matPack, voxelMatArray;
  let workstation, malletMesh, chiselMesh, envPack, critters;

  // Road chunks map: chunkIndex -> RoadChunk
  const roadChunks = new Map();
  const roadGroup = new THREE.Group();

  // Active game state
  const GameState = {
    activeStationIdx: 0,
    stationSpec: null,
    holeStates: [], // per hole in active station: { holeDef, status, seatedObj }
    workbenchPieces: [], // up to 2 VoxelBrickPiece objects on workbench
    selectedClayVoxMat: VOX_MAT.BRICK_TERRACOTTA,
    repairedHoleCount: 0,
    completedStations: 0,

    // Accumulation #2: Persistent 3D voxel shards in & around the wooden crate
    accumulatedShards: [],
    flyingShards: [],
    crateShakeTimer: 0,

    // Active animations & particles
    particles: [],
    bouncingBricks: [],
    malletAnim: { active: false, timer: 0, targetPos: new THREE.Vector3(), restPos: new THREE.Vector3() },
    parade: { active: false, timer: 0, triggeredOnce: false },
    firstCutDone: false,
    firstSeatDone: false,

    // True 3D Perspective Camera state (user orbit + preset + smooth tracking)
    camPresetIdx: 0,
    userAzimuth: 0,
    userPolar: 0,
    userRadiusDelta: 0,
    camCurrentTarget: new THREE.Vector3(0.45, 0.26, 0),
    camDesiredTarget: new THREE.Vector3(0.45, 0.26, 0),
    camActionLean: new THREE.Vector3(0, 0, 0),

    // Pointer interaction state
    pointerMode: 'NONE', // 'NONE' | 'BENCH_CUT' | 'CARRY_BRICK' | 'ORBIT'
    pointerDownScreen: new THREE.Vector2(),
    lastPointerScreen: new THREE.Vector2(),
    activePiece: null,
    startedOnBrick: false,
    cutPathWorld: [],
    carryOffset: new THREE.Vector3(),
    lastSnapEval: null
  };

  const CAM_PRESETS = [
    { azimuth: 0.23, polar: 0.85, radius: 7.45 }, // Balanced craft & street perspective
    { azimuth: -0.34, polar: 0.68, radius: 7.90 }, // Higher measuring angle
    { azimuth: 0.56, polar: 1.02, radius: 6.95 }   // Low street-mosaic perspective
  ];

  // Visual helpers (cut chalk line, alignment footprint shadow, active hole rim pulse, non-verbal ghost hint)
  let cutPreviewLine = null;
  let measureShadowGroup = null;
  let holeHighlightGroup = null;
  let hintLineMesh = null;

  const raycaster = new THREE.Raycaster();
  const pointerNDC = new THREE.Vector2();

  // =========================================================================
  // 1. Voxel Road Chunk Construction & Greedy Meshing
  // =========================================================================
  function createRoadChunkGrid(chunkIdx, stationSpec) {
    const grid = new Uint8Array(CHUNK_NX * CHUNK_NY * CHUNK_NZ);

    function setVox(x, y, z, m) {
      grid[x + CHUNK_NX * (z + CHUNK_NZ * y)] = m;
    }

    // Combined hole lookup for this chunk
    const isHoleCol = new Uint8Array(CHUNK_NX * CHUNK_NZ);
    if (stationSpec && stationSpec.holes) {
      stationSpec.holes.forEach(function (h) {
        for (let i = 0; i < h.mask.length; i++) {
          if (h.mask[i]) isHoleCol[i] = 1;
        }
      });
    }

    const clayCycle = [
      VOX_MAT.ROAD_STONE,
      VOX_MAT.ROAD_STONE,
      VOX_MAT.BRICK_SIENNA,
      VOX_MAT.ROAD_STONE,
      VOX_MAT.BRICK_SLATE
    ];

    for (let z = 0; z < CHUNK_NZ; z++) {
      const globalZ = chunkIdx * CHUNK_NZ + z;
      const brickRow = Math.floor(((globalZ % 6) + 6) % 6);
      const rowIdx = Math.floor(globalZ / 6);
      const rowOffset = (rowIdx & 1) * 4;

      for (let x = 0; x < CHUNK_NX; x++) {
        // Raised stone curbs on left (0..2) and right (25..27)
        if (x < 3 || x >= CHUNK_NX - 3) {
          const curbJoint = (z % 8 === 0);
          for (let y = 0; y < 5; y++) {
            setVox(x, y, z, (curbJoint && y === 4) ? VOX_MAT.MORTAR_SAND : VOX_MAT.ROAD_STONE);
          }
          continue;
        }

        // Solid sandy mortar bed at y = 0 (visible as floor of recessed holes)
        setVox(x, 0, z, VOX_MAT.MORTAR_SAND);

        // If inside an unrepaired road hole, leave y = 1..3 empty (3-voxel deep 3D cavity!)
        if (isHoleCol[x + z * CHUNK_NX]) {
          continue;
        }

        // Running-bond street pavers (7x5 stone/brick blocks with 1-voxel mortar seam at top y=3)
        const bx = ((x + rowOffset) % 8 + 8) % 8;
        const isMortarSeam = (bx === 0 || brickRow === 0);
        const paverHash = Math.abs((rowIdx * 31 + Math.floor((x + rowOffset) / 8) * 17)) % clayCycle.length;
        const paverMat = clayCycle[paverHash];

        setVox(x, 1, z, paverMat);
        setVox(x, 2, z, paverMat);
        setVox(x, 3, z, isMortarSeam ? VOX_MAT.MORTAR_SAND : paverMat);
      }
    }

    return grid;
  }

  function buildOrUpdateRoadChunk(chunkIdx, stationSpec) {
    let chunk = roadChunks.get(chunkIdx);
    if (!chunk) {
      const grid = createRoadChunkGrid(chunkIdx, stationSpec);
      chunk = {
        chunkIdx: chunkIdx,
        grid: grid,
        mesh: null,
        zCenter: -chunkIdx * CHUNK_LEN,
        lastStats: null
      };
      roadChunks.set(chunkIdx, chunk);
    }

    const res = VG.greedyMeshVoxels(chunk.grid, CHUNK_NX, CHUNK_NY, CHUNK_NZ, VS, {
      originX: -(CHUNK_NX * VS) * 0.5,
      originY: ROAD_ORIGIN_Y,
      originZ: -(CHUNK_NZ * VS) * 0.5,
      uvScale: 0.65,
      seed: 100 + chunkIdx * 37
    });

    if (!chunk.lastStats) {
      VG.ledger.recordRoad(res);
    }
    chunk.lastStats = res;

    if (chunk.mesh) {
      chunk.mesh.geometry.dispose();
      chunk.mesh.geometry = res.geometry;
    } else {
      const mesh = new THREE.Mesh(res.geometry, voxelMatArray);
      mesh.position.set(ROAD_CENTER_X, 0, chunk.zCenter);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      roadGroup.add(mesh);
      chunk.mesh = mesh;
    }
    return chunk;
  }

  function ensureRoadRange(centerIdx) {
    for (let idx = -1; idx <= centerIdx + 4; idx++) {
      if (!roadChunks.has(idx)) {
        const spec = idx >= 0 ? Spec.getStationSpec(idx) : null;
        buildOrUpdateRoadChunk(idx, spec);
      }
    }
  }

  // =========================================================================
  // 2. Voxel Brick Piece Construction, Greedy Meshing & Kerf Groove
  // =========================================================================
  function makeFullBrickColumns() {
    const cols = new Uint8Array(BRICK_NX * BRICK_NZ);
    cols.fill(1);
    return cols;
  }

  function countOccupiedCols(cols) {
    let n = 0;
    for (let i = 0; i < cols.length; i++) {
      if (cols[i]) n++;
    }
    return n;
  }

  function createBrickPieceFromColumns(cols, voxMatId, cutMask) {
    const occupied = countOccupiedCols(cols);
    if (occupied === 0) return null;

    // Compute occupied bounding center so piece pivots naturally around its own center of mass
    let minX = BRICK_NX, maxX = -1, minZ = BRICK_NZ, maxZ = -1;
    for (let z = 0; z < BRICK_NZ; z++) {
      for (let x = 0; x < BRICK_NX; x++) {
        if (cols[x + z * BRICK_NX]) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
    }

    const grid = new Uint8Array(BRICK_NX * BRICK_NY * BRICK_NZ);
    for (let z = 0; z < BRICK_NZ; z++) {
      for (let x = 0; x < BRICK_NX; x++) {
        if (cols[x + z * BRICK_NX]) {
          for (let y = 0; y < BRICK_NY; y++) {
            grid[x + BRICK_NX * (z + BRICK_NZ * y)] = voxMatId;
          }
        }
      }
    }

    const centerGridX = (minX + maxX + 1) * 0.5;
    const centerGridZ = (minZ + maxZ + 1) * 0.5;

    const res = VG.greedyMeshVoxels(grid, BRICK_NX, BRICK_NY, BRICK_NZ, VS, {
      originX: -centerGridX * VS,
      originY: 0,
      originZ: -centerGridZ * VS,
      uvScale: 0.82,
      seed: 500 + voxMatId * 29 + occupied,
      cutMask: cutMask || null,
      softBevelNormals: true
    });
    VG.ledger.recordBrick(res);

    const group = new THREE.Group();
    const mesh = new THREE.Mesh(res.geometry, voxelMatArray);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    const widthWorld = (maxX - minX + 1) * VS;
    const depthWorld = (maxZ - minZ + 1) * VS;
    const ao = Props.makeContactShadow(matPack.contactShadowTex, widthWorld * 0.62, depthWorld * 0.62, 0.52);
    ao.position.y = 0.004;
    group.add(ao);

    const piece = {
      cols: cols,
      occupiedCount: occupied,
      voxMatId: voxMatId,
      minX: minX,
      maxX: maxX,
      minZ: minZ,
      maxZ: maxZ,
      centerGridX: centerGridX,
      centerGridZ: centerGridZ,
      group: group,
      mesh: mesh,
      ao: ao,
      homePos: new THREE.Vector3(),
      hopVel: 0,
      savedKerf: null,
      kerfMesh: null,
      greedyStats: res
    };
    mesh.userData.brickPiece = piece;
    return piece;
  }

  function layoutWorkbenchPieces() {
    const benchZ = workstation.root.position.z;
    const surfaceY = workstation.benchSurfaceY;
    const pieces = GameState.workbenchPieces;

    if (pieces.length === 1) {
      pieces[0].homePos.set(WORKSTATION_X - 0.12, surfaceY, benchZ);
    } else if (pieces.length >= 2) {
      pieces[0].homePos.set(WORKSTATION_X - 0.52, surfaceY, benchZ);
      pieces[1].homePos.set(WORKSTATION_X + 0.56, surfaceY, benchZ);
    }
    pieces.forEach(function (p) {
      p.group.position.copy(p.homePos);
      p.group.rotation.set(0, 0, 0);
      p.group.scale.set(1, 1, 1);
      p.ao.visible = true;
    });
  }

  function spawnFreshWorkbenchBrick(voxMatId) {
    if (voxMatId) GameState.selectedClayVoxMat = voxMatId;

    // Toss any existing pieces on workbench into the shard crate mountain!
    while (GameState.workbenchPieces.length > 0) {
      const old = GameState.workbenchPieces.pop();
      tossPieceToShardPile(old);
    }

    const fresh = createBrickPieceFromColumns(makeFullBrickColumns(), GameState.selectedClayVoxMat, null);
    scene.add(fresh.group);
    GameState.workbenchPieces.push(fresh);
    layoutWorkbenchPieces();

    // Little drop-in bounce
    fresh.group.position.y += 0.22;
    fresh.hopVel = -0.02;
    SFX.playKerfScore();
  }

  // =========================================================================
  // 3. Accumulation #2: Offcut Shard Mountain & Physics Propagation Chain
  // =========================================================================
  function createSmallFractureChip(voxMatId, worldStartPos) {
    const nx = 3, ny = 2, nz = 3;
    const grid = new Uint8Array(nx * ny * nz);
    for (let z = 0; z < nz; z++) {
      for (let x = 0; x < nx; x++) {
        if ((x + z) % 4 !== 3) {
          grid[x + nx * (z + nz * 0)] = voxMatId;
          if (x < 2 && z < 2) grid[x + nx * (z + nz * 1)] = voxMatId;
        }
      }
    }
    const res = VG.greedyMeshVoxels(grid, nx, ny, nz, VS * 0.78, {
      seed: Math.floor(Math.random() * 900)
    });
    VG.ledger.recordBrick(res);
    const mesh = new THREE.Mesh(res.geometry, voxelMatArray);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.copy(worldStartPos);
    scene.add(mesh);
    launchShardIntoCrate(mesh);
  }

  function tossPieceToShardPile(piece) {
    if (!piece || !piece.group) return;
    if (piece.kerfMesh) {
      piece.group.remove(piece.kerfMesh);
      piece.kerfMesh = null;
    }
    piece.ao.visible = false;
    const startWorld = piece.group.position.clone();
    scene.remove(piece.group);

    // Re-parent mesh cleanly into workstation crate local space via ballistic flight
    const shardMesh = piece.mesh;
    piece.group.remove(shardMesh);
    shardMesh.position.copy(startWorld);
    shardMesh.scale.setScalar(0.84);
    scene.add(shardMesh);
    launchShardIntoCrate(shardMesh);
  }

  function launchShardIntoCrate(mesh3D) {
    const crateWorld = new THREE.Vector3();
    workstation.crateGroup.getWorldPosition(crateWorld);

    const idx = GameState.accumulatedShards.length + GameState.flyingShards.length;
    const layer = Math.floor(idx / 9);
    const slotX = ((idx * 37) % 100) / 100 - 0.5;
    const slotZ = ((idx * 61) % 100) / 100 - 0.5;

    const localTarget = new THREE.Vector3(
      slotX * 1.24,
      0.16 + Math.min(0.68, layer * 0.085 + (idx % 3) * 0.025),
      slotZ * 0.76
    );
    const targetWorld = crateWorld.clone().add(localTarget);

    GameState.flyingShards.push({
      mesh: mesh3D,
      start: mesh3D.position.clone(),
      targetLocal: localTarget,
      targetWorld: targetWorld,
      t: 0,
      dur: 0.48 + Math.random() * 0.14,
      spin: new THREE.Vector3(
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9,
        (Math.random() - 0.5) * 9
      )
    });
  }

  // Chain Propagation A: Offcut lands -> updates ShardPile mass -> jostles resting shards & shakes crate
  function onShardLandedInCrate(flight) {
    scene.remove(flight.mesh);
    workstation.crateGroup.add(flight.mesh);
    flight.mesh.position.copy(flight.targetLocal);
    flight.mesh.rotation.set(
      (Math.random() - 0.5) * 0.45,
      Math.random() * Math.PI * 2,
      (Math.random() - 0.5) * 0.45
    );

    const entry = {
      mesh: flight.mesh,
      baseY: flight.targetLocal.y,
      jostleVel: 0.045
    };
    GameState.accumulatedShards.push(entry);

    // Propagate impact shock to neighboring shards & wooden crate
    rattleShardPile(true);
    updateAccumulationHUD();
  }

  function rattleShardPile(fromImpact) {
    GameState.crateShakeTimer = 0.28;
    const list = GameState.accumulatedShards;
    for (let i = 0; i < list.length; i++) {
      list[i].jostleVel = 0.028 + Math.random() * 0.036;
    }
    SFX.playShardClatter(fromImpact ? 2 : 4);
  }

  // =========================================================================
  // 4. Voxel Brick Slicing (1-Stroke Straight/Diagonal, 1-Stroke L-Bend, 2-Stroke Kerf Notch)
  // =========================================================================
  function worldToPieceLocalXZ(piece, worldPt) {
    return {
      x: worldPt.x - piece.group.position.x,
      z: worldPt.z - piece.group.position.z
    };
  }

  function pieceVoxelCenterLocal(piece, ix, iz) {
    return {
      x: (ix + 0.5 - piece.centerGridX) * VS,
      z: (iz + 0.5 - piece.centerGridZ) * VS
    };
  }

  function performVoxelBrickCut(piece, pathWorld) {
    if (!piece || pathWorld.length < 2) return TERMINAL_STATES.CUT_MISS;

    const pts = pathWorld.map(function (p) { return worldToPieceLocalXZ(piece, p); });
    const q0 = pts[0];
    const qEnd = pts[pts.length - 1];
    const chordDx = qEnd.x - q0.x;
    const chordDz = qEnd.z - q0.z;
    const chordLen = Math.hypot(chordDx, chordDz);
    if (chordLen < 0.14) return TERMINAL_STATES.CUT_MISS;

    // Detect L-bend pivot along path
    let maxDev = 0;
    let pivotIdx = -1;
    const ux = chordDx / chordLen;
    const uz = chordDz / chordLen;
    for (let i = 1; i < pts.length - 1; i++) {
      const vx = pts[i].x - q0.x;
      const vz = pts[i].z - q0.z;
      const dev = Math.abs(vx * (-uz) + vz * ux);
      if (dev > maxDev) {
        maxDev = dev;
        pivotIdx = i;
      }
    }

    const colsA = new Uint8Array(BRICK_NX * BRICK_NZ);
    const colsB = new Uint8Array(BRICK_NX * BRICK_NZ);
    const cutMask = new Uint8Array(BRICK_NX * BRICK_NZ);
    let usedWedgeCut = false;

    function partitionWithWedge(pivot, ray1, ray2) {
      const l1 = Math.hypot(ray1.x, ray1.z) || 1;
      const l2 = Math.hypot(ray2.x, ray2.z) || 1;
      const r1x = ray1.x / l1, r1z = ray1.z / l1;
      const r2x = ray2.x / l2, r2z = ray2.z / l2;
      const det = r1x * r2z - r1z * r2x;
      if (Math.abs(det) < 0.25) return false;

      for (let z = 0; z < BRICK_NZ; z++) {
        for (let x = 0; x < BRICK_NX; x++) {
          const idx = x + z * BRICK_NX;
          if (!piece.cols[idx]) continue;
          const c = pieceVoxelCenterLocal(piece, x, z);
          const px = c.x - pivot.x;
          const pz = c.z - pivot.z;
          const a = (px * r2z - pz * r2x) / det;
          const b = (r1x * pz - r1z * px) / det;

          if (a >= -0.025 && b >= -0.025) {
            colsB[idx] = 1;
          } else {
            colsA[idx] = 1;
          }
          if (Math.abs(a) < VS * 1.2 || Math.abs(b) < VS * 1.2) {
            cutMask[idx] = 1;
          }
        }
      }
      return true;
    }

    // Case 1: Single-stroke L-bent drag
    if (maxDev > 0.18 && pivotIdx > 0) {
      const piv = pts[pivotIdx];
      usedWedgeCut = partitionWithWedge(
        piv,
        { x: q0.x - piv.x, z: q0.z - piv.z },
        { x: qEnd.x - piv.x, z: qEnd.z - piv.z }
      );
    }

    // Case 2: Second stroke meeting an existing partial kerf groove ("2回切って角を落とす")
    if (!usedWedgeCut && piece.savedKerf) {
      const k0 = piece.savedKerf.start;
      const k1 = piece.savedKerf.end;
      const kdx = k1.x - k0.x;
      const kdz = k1.z - k0.z;
      const denom = kdx * chordDz - kdz * chordDx;
      if (Math.abs(denom) > 0.04) {
        const t = ((q0.x - k0.x) * chordDz - (q0.z - k0.z) * chordDx) / denom;
        const ix = k0.x + t * kdx;
        const iz = k0.z + t * kdz;
        if (Math.hypot(ix - k1.x, iz - k1.z) < 0.42) {
          const farPt = Math.hypot(q0.x - ix, q0.z - iz) >= Math.hypot(qEnd.x - ix, qEnd.z - iz) ? q0 : qEnd;
          usedWedgeCut = partitionWithWedge(
            { x: ix, z: iz },
            { x: k0.x - ix, z: k0.z - iz },
            { x: farPt.x - ix, z: farPt.z - iz }
          );
        }
      }
    }

    // Case 3: Check if this is a deliberate partial interior kerf cut (1st cut of 2-stroke corner notch)
    if (!usedWedgeCut && !piece.savedKerf) {
      const halfW = (piece.maxX - piece.minX + 1) * VS * 0.5;
      const halfD = (piece.maxZ - piece.minZ + 1) * VS * 0.5;
      const endInside = Math.abs(qEnd.x) < halfW - VS * 2.3 && Math.abs(qEnd.z) < halfD - VS * 2.3;
      const startOutside = Math.abs(q0.x) >= halfW - VS * 1.8 || Math.abs(q0.z) >= halfD - VS * 1.8;
      if (startOutside && endInside && chordLen >= 0.25 && chordLen <= Math.max(halfW, halfD) * 1.35) {
        piece.savedKerf = { start: q0, end: qEnd };
        attachKerfGrooveVisual(piece, q0, qEnd);
        SFX.playKerfScore();
        spawnDustBurst(piece.group.position.clone().add(new THREE.Vector3(qEnd.x, BRICK_NY * VS, qEnd.z)), 8, false);
        GameState.firstCutDone = true;
        return 'STATE_KERF_SCORED';
      }
    }

    // Case 4: Standard straight or diagonal infinite line slice across the brick
    if (!usedWedgeCut) {
      const nx = -uz;
      const nz = ux;
      for (let z = 0; z < BRICK_NZ; z++) {
        for (let x = 0; x < BRICK_NX; x++) {
          const idx = x + z * BRICK_NX;
          if (!piece.cols[idx]) continue;
          const c = pieceVoxelCenterLocal(piece, x, z);
          const sd = (c.x - q0.x) * nx + (c.z - q0.z) * nz;
          if (sd >= 0) {
            colsA[idx] = 1;
          } else {
            colsB[idx] = 1;
          }
          if (Math.abs(sd) < VS * 1.1) {
            cutMask[idx] = 1;
          }
        }
      }
    }

    const countA = countOccupiedCols(colsA);
    const countB = countOccupiedCols(colsB);
    if (countA === 0 || countB === 0) {
      return TERMINAL_STATES.CUT_MISS;
    }

    GameState.firstCutDone = true;

    // Sort primary (larger) vs secondary (smaller)
    const primaryCols = countA >= countB ? colsA : colsB;
    const secondaryCols = countA >= countB ? colsB : colsA;
    const secondaryCount = Math.min(countA, countB);

    const cutOriginWorld = piece.group.position.clone();
    const voxMat = piece.voxMatId;

    // Remove original uncut piece from workbench
    const idxInBench = GameState.workbenchPieces.indexOf(piece);
    if (idxInBench !== -1) GameState.workbenchPieces.splice(idxInBench, 1);
    scene.remove(piece.group);

    const primaryPiece = createBrickPieceFromColumns(primaryCols, voxMat, cutMask);
    const secondaryPiece = createBrickPieceFromColumns(secondaryCols, voxMat, cutMask);

    scene.add(primaryPiece.group);
    GameState.workbenchPieces.unshift(primaryPiece);

    // Spawn 3 physical voxel fracture chips flying into the shard crate on EVERY cut!
    for (let c = 0; c < 3; c++) {
      createSmallFractureChip(voxMat, cutOriginWorld.clone().add(new THREE.Vector3(0, 0.22, 0)));
    }

    // Keep secondary piece on workbench sub-pad if sizable (>= 16 cells), else toss directly to shard pile!
    if (secondaryPiece) {
      if (secondaryCount < 16) {
        secondaryPiece.group.position.copy(cutOriginWorld);
        tossPieceToShardPile(secondaryPiece);
      } else {
        // If workbench already had 2 pieces (now 3), toss the smallest extra piece into shard crate
        if (GameState.workbenchPieces.length >= 2) {
          const evicted = GameState.workbenchPieces.pop();
          tossPieceToShardPile(evicted);
        }
        scene.add(secondaryPiece.group);
        GameState.workbenchPieces.push(secondaryPiece);
      }
    }

    layoutWorkbenchPieces();
    primaryPiece.hopVel = 0.055;
    if (GameState.workbenchPieces[1]) GameState.workbenchPieces[1].hopVel = 0.055;

    SFX.playBrickCut(secondaryCount / (countA + countB));
    spawnDustBurst(cutOriginWorld.clone().add(new THREE.Vector3(0, 0.28, 0)), 16, false);
    return 'STATE_CUT_SPLIT';
  }

  function attachKerfGrooveVisual(piece, q0, q1) {
    if (piece.kerfMesh) {
      piece.group.remove(piece.kerfMesh);
    }
    const len = Math.hypot(q1.x - q0.x, q1.z - q0.z);
    const geo = Props.createRoundedBoxGeometry(0.032, 0.04, len, 0.008, 3);
    const mesh = new THREE.Mesh(geo, matPack.materials.mortar_sand);
    mesh.position.set((q0.x + q1.x) * 0.5, BRICK_NY * VS + 0.005, (q0.z + q1.z) * 0.5);
    mesh.rotation.y = Math.atan2(q1.x - q0.x, q1.z - q0.z);
    piece.group.add(mesh);
    piece.kerfMesh = mesh;
  }

  // =========================================================================
  // 5. Voxel Fit Evaluation (Snap + Margin) & 3 Exclusive Terminal Drop States
  // =========================================================================
  function evaluatePieceOverHole(piece, dropWorldX, dropWorldZ) {
    const chunk = roadChunks.get(GameState.activeStationIdx);
    if (!chunk) return null;

    // Convert dropWorld (center of piece) to road chunk float grid coordinates
    const relX = (dropWorldX - ROAD_CENTER_X) / VS + CHUNK_NX * 0.5;
    const relZ = (dropWorldZ - chunk.zCenter) / VS + CHUNK_NZ * 0.5;

    // Find nearest open hole in active station
    let bestHoleState = null;
    let bestDist = Infinity;
    for (let i = 0; i < GameState.holeStates.length; i++) {
      const hs = GameState.holeStates[i];
      if (hs.status !== 'OPEN') continue;
      const d = Math.hypot(relX - hs.holeDef.centerX, relZ - hs.holeDef.centerZ);
      if (d < bestDist) {
        bestDist = d;
        bestHoleState = hs;
      }
    }

    if (!bestHoleState || bestDist > 15.5) {
      return {
        nearHole: false,
        holeState: bestHoleState,
        overflowRatio: 1.0,
        coverageRatio: 0.0,
        terminalState: TERMINAL_STATES.OVERFLOW_BOUNCE
      };
    }

    const holeDef = bestHoleState.holeDef;

    // Magnetic forgiving search over local snap offsets [-3..+3] voxels
    let bestScore = -1e9;
    let bestAlign = null;

    const baseOffX = Math.round(relX - piece.centerGridX);
    const baseOffZ = Math.round(relZ - piece.centerGridZ);

    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const ox = baseOffX + dx;
        const oz = baseOffZ + dz;
        let inHole = 0;
        let overflow = 0;
        const distPenalty = Math.hypot(dx, dz) * 0.15;

        for (let bz = 0; bz < BRICK_NZ; bz++) {
          for (let bx = 0; bx < BRICK_NX; bx++) {
            if (!piece.cols[bx + bz * BRICK_NX]) continue;
            const rx = ox + bx;
            const rz = oz + bz;
            if (rx < 0 || rx >= CHUNK_NX || rz < 0 || rz >= CHUNK_NZ) {
              overflow++;
            } else if (holeDef.mask[rx + rz * CHUNK_NX]) {
              inHole++;
            } else {
              overflow++;
            }
          }
        }

        const score = inHole * 1.4 - overflow * 3.8 - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestAlign = {
            ox: ox,
            oz: oz,
            inHole: inHole,
            overflow: overflow
          };
        }
      }
    }

    const overflowRatio = bestAlign.overflow / Math.max(1, piece.occupiedCount);
    const coverageRatio = bestAlign.inHole / Math.max(1, holeDef.totalCells);

    let terminalState;
    if (overflowRatio > 0.14 || coverageRatio < 0.36) {
      terminalState = TERMINAL_STATES.OVERFLOW_BOUNCE;
    } else if (coverageRatio >= 0.76) {
      terminalState = TERMINAL_STATES.PERFECT_SEATED;
    } else {
      terminalState = TERMINAL_STATES.MORTAR_SEATED;
    }

    const snapWorldX = ROAD_CENTER_X + (bestAlign.ox + piece.centerGridX - CHUNK_NX * 0.5) * VS;
    const snapWorldZ = chunk.zCenter + (bestAlign.oz + piece.centerGridZ - CHUNK_NZ * 0.5) * VS;

    return {
      nearHole: true,
      holeState: bestHoleState,
      ox: bestAlign.ox,
      oz: bestAlign.oz,
      inHole: bestAlign.inHole,
      overflow: bestAlign.overflow,
      overflowRatio: overflowRatio,
      coverageRatio: coverageRatio,
      snapWorldX: snapWorldX,
      snapWorldZ: snapWorldZ,
      terminalState: terminalState
    };
  }

  function attemptDropBrickIntoHole(piece, dropWorldX, dropWorldZ) {
    const evalRes = evaluatePieceOverHole(piece, dropWorldX, dropWorldZ);

    // Branch 1 (Un-autocorrected Failure / Non-Attainment State): Too big or misses -> Comical rubber bounce!
    if (!evalRes || evalRes.terminalState === TERMINAL_STATES.OVERFLOW_BOUNCE) {
      SFX.playComicalBounce();
      spawnDustBurst(new THREE.Vector3(dropWorldX, 0.16, dropWorldZ), 14, false);

      // Comical mallet wobble reaction
      malletMesh.rotation.z = 0.38;

      const startPos = piece.group.position.clone();
      GameState.bouncingBricks.push({
        piece: piece,
        start: startPos,
        end: piece.homePos.clone(),
        t: 0,
        dur: 0.52
      });
      return TERMINAL_STATES.OVERFLOW_BOUNCE;
    }

    // Remove piece from workbench list
    const idx = GameState.workbenchPieces.indexOf(piece);
    if (idx !== -1) GameState.workbenchPieces.splice(idx, 1);
    if (piece.kerfMesh) {
      piece.group.remove(piece.kerfMesh);
      piece.kerfMesh = null;
    }

    const chunk = roadChunks.get(GameState.activeStationIdx);
    const holeState = evalRes.holeState;
    const holeDef = holeState.holeDef;
    const isPerfect = evalRes.terminalState === TERMINAL_STATES.PERFECT_SEATED;

    // Build seated voxel grid clipped cleanly to cavity mask (tucking <=14% rim graze)
    const seatedBrickCols = new Uint8Array(CHUNK_NX * CHUNK_NZ);
    const mortarGapCols = new Uint8Array(CHUNK_NX * CHUNK_NZ);
    let mortarCellCount = 0;

    for (let bz = 0; bz < BRICK_NZ; bz++) {
      for (let bx = 0; bx < BRICK_NX; bx++) {
        if (!piece.cols[bx + bz * BRICK_NX]) continue;
        const rx = evalRes.ox + bx;
        const rz = evalRes.oz + bz;
        if (rx >= 0 && rx < CHUNK_NX && rz >= 0 && rz < CHUNK_NZ) {
          if (holeDef.mask[rx + rz * CHUNK_NX]) {
            seatedBrickCols[rx + rz * CHUNK_NX] = 1;
          }
        }
      }
    }

    for (let i = 0; i < holeDef.cells.length; i++) {
      const rx = holeDef.cells[i][0];
      const rz = holeDef.cells[i][1];
      const cIdx = rx + rz * CHUNK_NX;
      if (!seatedBrickCols[cIdx]) {
        mortarGapCols[cIdx] = 1;
        mortarCellCount++;
      }
    }

    // Rebuild floating seated group inside hole at +0.18m protrusion ready for 3 hammer taps
    scene.remove(piece.group);

    const floatingGrid = new Uint8Array(CHUNK_NX * BRICK_NY * CHUNK_NZ);
    for (let z = 0; z < CHUNK_NZ; z++) {
      for (let x = 0; x < CHUNK_NX; x++) {
        const cIdx = x + z * CHUNK_NX;
        const m = seatedBrickCols[cIdx]
          ? piece.voxMatId
          : (!isPerfect && mortarGapCols[cIdx] ? VOX_MAT.MORTAR_SAND : 0);
        if (m !== 0) {
          for (let y = 0; y < BRICK_NY; y++) {
            floatingGrid[x + CHUNK_NX * (z + CHUNK_NZ * y)] = m;
          }
        }
      }
    }

    const floatRes = VG.greedyMeshVoxels(floatingGrid, CHUNK_NX, BRICK_NY, CHUNK_NZ, VS, {
      originX: -(CHUNK_NX * VS) * 0.5,
      originY: ROAD_ORIGIN_Y + VS, // y=1..3 base
      originZ: -(CHUNK_NZ * VS) * 0.5,
      uvScale: 0.72,
      seed: 800 + GameState.activeStationIdx * 19
    });
    VG.ledger.recordBrick(floatRes);

    const seatedMesh = new THREE.Mesh(floatRes.geometry, voxelMatArray);
    seatedMesh.castShadow = true;
    seatedMesh.receiveShadow = true;
    seatedMesh.position.set(ROAD_CENTER_X, 0.18, chunk.zCenter);
    scene.add(seatedMesh);

    const holeWorldCenter = new THREE.Vector3(
      ROAD_CENTER_X + (holeDef.centerX - CHUNK_NX * 0.5) * VS,
      0.04,
      chunk.zCenter + (holeDef.centerZ - CHUNK_NZ * 0.5) * VS
    );

    const seatedObj = {
      holeState: holeState,
      mesh: seatedMesh,
      voxMatId: piece.voxMatId,
      seatedBrickCols: seatedBrickCols,
      mortarGapCols: mortarGapCols,
      mortarCellCount: mortarCellCount,
      isPerfect: isPerfect,
      hammerHits: 0,
      targetLift: 0.18,
      worldCenter: holeWorldCenter
    };
    seatedMesh.userData.seatedObj = seatedObj;

    holeState.status = isPerfect ? 'SEATED_PERFECT' : 'SEATED_MORTAR';
    holeState.seatedObj = seatedObj;
    GameState.firstSeatDone = true;

    SFX.playSnapSeat(isPerfect);
    if (isPerfect) {
      spawnDustBurst(holeWorldCenter.clone().add(new THREE.Vector3(0, 0.18, 0)), 18, true);
    } else {
      SFX.playMortarSand();
      spawnDustBurst(holeWorldCenter.clone().add(new THREE.Vector3(0, 0.22, 0)), 26, false);
    }

    // Ensure workbench always has a brick if another open hole remains in this station
    const hasAnotherOpenHole = GameState.holeStates.some(function (h) { return h.status === 'OPEN'; });
    if (hasAnotherOpenHole && GameState.workbenchPieces.length === 0) {
      // Pick complementary clay tone for playful mosaic variety
      const nextMat = 3 + ((GameState.selectedClayVoxMat - 2) % 4);
      spawnFreshWorkbenchBrick(nextMat);
    } else {
      layoutWorkbenchPieces();
    }

    updateHoleRimHighlights();
    return evalRes.terminalState;
  }

  // =========================================================================
  // 6. 3-Step Mallet Hammering & Cross-Entity Road Solidification Chain
  // =========================================================================
  function hammerSeatedBrick(seatedObj) {
    if (!seatedObj || seatedObj.hammerHits >= 3) return;

    seatedObj.hammerHits++;
    const step = seatedObj.hammerHits;
    seatedObj.targetLift = (3 - step) * 0.06; // 0.12 -> 0.06 -> 0.00

    // Trigger 3D LatheGeometry wooden mallet strike animation
    GameState.malletAnim.active = true;
    GameState.malletAnim.timer = 0;
    GameState.malletAnim.targetPos.copy(seatedObj.worldCenter);

    SFX.playHammerTap(step);
    spawnDustBurst(
      seatedObj.worldCenter.clone().add(new THREE.Vector3(0, 0.10 + seatedObj.targetLift, 0)),
      step === 3 ? 28 : 10,
      step === 3
    );

    if (step >= 3) {
      // Chain Propagation B:
      // SeatedBrick SOLIDIFIED -> writes voxels into RoadChunk.grid & re-runs Voxel Greedy Meshing
      // -> triggers perched bird cheer & advances street station / animal parade!
      solidifySeatedBrickIntoRoad(seatedObj);
    }
  }

  function solidifySeatedBrickIntoRoad(seatedObj) {
    const chunk = roadChunks.get(GameState.activeStationIdx);
    const holeState = seatedObj.holeState;
    holeState.status = 'SOLIDIFIED';

    scene.remove(seatedObj.mesh);
    seatedObj.mesh.geometry.dispose();

    const holeDef = holeState.holeDef;
    for (let i = 0; i < holeDef.cells.length; i++) {
      const rx = holeDef.cells[i][0];
      const rz = holeDef.cells[i][1];
      const cIdx = rx + rz * CHUNK_NX;
      const matToWrite = seatedObj.seatedBrickCols[cIdx] ? seatedObj.voxMatId : VOX_MAT.MORTAR_SAND;
      for (let y = 1; y <= 3; y++) {
        chunk.grid[rx + CHUNK_NX * (rz + CHUNK_NZ * y)] = matToWrite;
      }
    }

    // Re-run Voxel Greedy Meshing on the road chunk so the repaired mosaic merges into the real road!
    buildOrUpdateRoadChunk(GameState.activeStationIdx, GameState.stationSpec);

    GameState.repairedHoleCount++;
    updateHoleRimHighlights();
    updateAccumulationHUD();

    // Cheer from perched roadside bird
    SFX.playBirdChirp();

    // Check if all holes at this station are solidified
    const allDone = GameState.holeStates.every(function (h) { return h.status === 'SOLIDIFIED'; });
    if (allDone) {
      onStationCompleted();
    }
  }

  function onStationCompleted() {
    GameState.completedStations++;
    updateStagePipsHUD();
    updateAccumulationHUD();

    // When all 9 stations across Stages 1..3 finish, launch the joyful Dog & Bird Street Parade!
    if (GameState.completedStations === 9 && !GameState.parade.triggeredOnce) {
      GameState.parade.triggeredOnce = true;
      startCritterParade();
      setTimeout(function () {
        advanceToStation(GameState.activeStationIdx + 1);
      }, 3600);
    } else {
      setTimeout(function () {
        advanceToStation(GameState.activeStationIdx + 1);
      }, 650);
    }
  }

  function advanceToStation(nextIdx) {
    GameState.activeStationIdx = nextIdx;
    ensureRoadRange(nextIdx);

    const spec = Spec.getStationSpec(nextIdx);
    GameState.stationSpec = spec;
    GameState.holeStates = spec.holes.map(function (h) {
      return { holeDef: h, status: 'OPEN', seatedObj: null };
    });

    const zPos = -nextIdx * CHUNK_LEN;
    GameState.camDesiredTarget.set(0.45, 0.26, zPos + 0.12);

    // Cycle brick tone softly across stations while keeping all 4 supply stacks clickable anytime
    const cycleMats = [
      VOX_MAT.BRICK_TERRACOTTA,
      VOX_MAT.BRICK_OCHRE,
      VOX_MAT.BRICK_TERRACOTTA,
      VOX_MAT.BRICK_SIENNA,
      VOX_MAT.BRICK_OCHRE,
      VOX_MAT.BRICK_SLATE
    ];
    spawnFreshWorkbenchBrick(cycleMats[nextIdx % cycleMats.length]);

    updateStagePipsHUD();
    updateHoleRimHighlights();
    updateGhostHintLine();
  }

  // =========================================================================
  // 7. Visual Helpers: Hole Rim Glow, Measurement Shadow, Chalk Cut Line, Particles, Parade
  // =========================================================================
  function initVisualHelpers() {
    // Chalk cut preview line on workbench brick
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 0)
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: OK.toHex(0.95, 0.06, 82),
      linewidth: 3
    });
    cutPreviewLine = new THREE.Line(lineGeo, lineMat);
    cutPreviewLine.visible = false;
    scene.add(cutPreviewLine);

    // Measurement footprint shadow group projected onto road during brick carry
    measureShadowGroup = new THREE.Group();
    measureShadowGroup.visible = false;
    scene.add(measureShadowGroup);

    // Active hole contour highlight dots
    holeHighlightGroup = new THREE.Group();
    scene.add(holeHighlightGroup);

    // Subtle non-verbal first-cut light sweep line (no text/numbers)
    const hintGeo = Props.createRoundedBoxGeometry(0.038, 0.018, 1.38, 0.008, 3);
    hintLineMesh = new THREE.Mesh(hintGeo, matPack.materials.lantern_glass);
    hintLineMesh.visible = false;
    scene.add(hintLineMesh);
  }

  function updateHoleRimHighlights() {
    while (holeHighlightGroup.children.length > 0) {
      const c = holeHighlightGroup.children.pop();
      if (c.geometry) c.geometry.dispose();
    }
    const chunk = roadChunks.get(GameState.activeStationIdx);
    if (!chunk) return;

    const pipGeo = new THREE.SphereGeometry(0.024, 12, 10);
    GameState.holeStates.forEach(function (hs) {
      if (hs.status !== 'OPEN') return;
      const h = hs.holeDef;
      for (let i = 0; i < h.cells.length; i++) {
        const x = h.cells[i][0];
        const z = h.cells[i][1];
        const isBoundary =
          !h.mask[(x - 1) + z * CHUNK_NX] ||
          !h.mask[(x + 1) + z * CHUNK_NX] ||
          !h.mask[x + (z - 1) * CHUNK_NX] ||
          !h.mask[x + (z + 1) * CHUNK_NX];
        if (isBoundary && ((x + z) % 2 === 0)) {
          const dot = new THREE.Mesh(pipGeo, matPack.materials.lantern_glass);
          dot.position.set(
            ROAD_CENTER_X + (x + 0.5 - CHUNK_NX * 0.5) * VS,
            0.038,
            chunk.zCenter + (z + 0.5 - CHUNK_NZ * 0.5) * VS
          );
          holeHighlightGroup.add(dot);
        }
      }
    });
  }

  function rebuildMeasureShadowForPiece(piece) {
    while (measureShadowGroup.children.length > 0) {
      const c = measureShadowGroup.children.pop();
      if (c.geometry) c.geometry.dispose();
    }
    if (!piece) return;

    const shapeGrid = new Uint8Array(BRICK_NX * 1 * BRICK_NZ);
    for (let z = 0; z < BRICK_NZ; z++) {
      for (let x = 0; x < BRICK_NX; x++) {
        if (piece.cols[x + z * BRICK_NX]) {
          shapeGrid[x + BRICK_NX * z] = 1;
        }
      }
    }
    const res = VG.greedyMeshVoxels(shapeGrid, BRICK_NX, 1, BRICK_NZ, VS, {
      originX: -piece.centerGridX * VS,
      originY: 0,
      originZ: -piece.centerGridZ * VS
    });
    const shadowMat = matPack.materials.measure_shadow;
    const shadowMesh = new THREE.Mesh(res.geometry, shadowMat);
    shadowMesh.scale.y = 0.08;
    measureShadowGroup.add(shadowMesh);
    measureShadowGroup.userData.mat = shadowMat;
  }

  function updateGhostHintLine() {
    if (GameState.firstCutDone || GameState.activeStationIdx > 0) {
      hintLineMesh.visible = false;
      return;
    }
    hintLineMesh.visible = true;
  }

  function spawnDustBurst(origin, count, withStars) {
    const pGeo = new THREE.SphereGeometry(0.036, 12, 10);
    for (let i = 0; i < count; i++) {
      const isStar = withStars && (i % 2 === 0);
      const mat = isStar ? matPack.materials.lantern_glass : matPack.materials.mortar_sand;
      const m = new THREE.Mesh(pGeo, mat);
      m.position.copy(origin);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 0.8 + Math.random() * 1.9;
      scene.add(m);
      GameState.particles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(ang) * spd, 1.4 + Math.random() * 1.8, Math.sin(ang) * spd),
        life: 0,
        maxLife: 0.45 + Math.random() * 0.25
      });
    }
  }

  function startCritterParade() {
    GameState.parade.active = true;
    GameState.parade.timer = 0;
    SFX.playParadeChime();

    critters.dogs.forEach(function (d) { d.visible = true; });
    critters.birds.forEach(function (b) { b.visible = true; });
  }

  // =========================================================================
  // 8. Non-Verbal HUD Sync (Zero Text, Zero Numbers)
  // =========================================================================
  function updateStagePipsHUD() {
    const pips = document.querySelectorAll('.station-pip');
    const activeMod = GameState.activeStationIdx < 9
      ? GameState.activeStationIdx
      : (GameState.activeStationIdx % 9);

    pips.forEach(function (el, idx) {
      el.classList.remove('active', 'done');
      if (GameState.completedStations >= 9 || idx < activeMod) {
        el.classList.add('done');
      }
      if (idx === activeMod) {
        el.classList.add('active');
      }
    });
  }

  function updateAccumulationHUD() {
    const roadFill = document.getElementById('accum-road-fill');
    const shardFill = document.getElementById('accum-shard-fill');
    if (roadFill) {
      const roadPct = Math.min(100, 8 + (GameState.repairedHoleCount / 12) * 92);
      roadFill.style.width = roadPct.toFixed(1) + '%';
    }
    if (shardFill) {
      const shardPct = Math.min(100, 6 + (GameState.accumulatedShards.length / 32) * 94);
      shardFill.style.width = shardPct.toFixed(1) + '%';
    }
  }

  // =========================================================================
  // 9. Tap & Drag Unified Pointer Controller
  // =========================================================================
  function setPointerNDC(ev) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNDC.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNDC.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function intersectHorizontalPlane(planeY) {
    raycaster.setFromCamera(pointerNDC, camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
    const target = new THREE.Vector3();
    const hit = raycaster.ray.intersectPlane(plane, target);
    return hit ? target : null;
  }

  function onPointerDown(ev) {
    if (ev.target && ev.target.closest && ev.target.closest('#hud-controls')) return;
    SFX.unlock();
    setPointerNDC(ev);
    GameState.pointerDownScreen.set(ev.clientX, ev.clientY);
    GameState.lastPointerScreen.set(ev.clientX, ev.clientY);

    raycaster.setFromCamera(pointerNDC, camera);

    // 1) Check if tapping a seated floating brick (or hovering wooden mallet) to hammer it!
    const seatedMeshes = [];
    GameState.holeStates.forEach(function (hs) {
      if ((hs.status === 'SEATED_PERFECT' || hs.status === 'SEATED_MORTAR') && hs.seatedObj) {
        seatedMeshes.push(hs.seatedObj.mesh);
      }
    });
    if (seatedMeshes.length > 0) {
      const hitSeated = raycaster.intersectObjects(seatedMeshes, false);
      if (hitSeated.length > 0) {
        hammerSeatedBrick(hitSeated[0].object.userData.seatedObj);
        return;
      }
      const hitMallet = raycaster.intersectObject(malletMesh, true);
      if (hitMallet.length > 0) {
        const activeSeated = GameState.holeStates.find(function (hs) {
          return hs.status === 'SEATED_PERFECT' || hs.status === 'SEATED_MORTAR';
        });
        if (activeSeated && activeSeated.seatedObj) {
          hammerSeatedBrick(activeSeated.seatedObj);
          return;
        }
      }
    }

    // 2) Check if tapping one of the 4 colored brick supply stacks
    const supplyHits = raycaster.intersectObjects(workstation.supplyStacks, true);
    if (supplyHits.length > 0) {
      let obj = supplyHits[0].object;
      while (obj && !obj.userData.supplyVoxMat) obj = obj.parent;
      if (obj && obj.userData.supplyVoxMat) {
        spawnFreshWorkbenchBrick(obj.userData.supplyVoxMat);
        return;
      }
    }

    // 3) Check if tapping/brushing the wooden shard crate ("かけらの山")
    const crateHits = raycaster.intersectObject(workstation.crateGroup, true);
    if (crateHits.length > 0) {
      rattleShardPile(false);
      return;
    }

    // 4) Check workbench brick / cutting cloth area
    const benchTopY = workstation.benchSurfaceY + BRICK_NY * VS;
    const benchPt = intersectHorizontalPlane(benchTopY);
    const benchZ = workstation.root.position.z;

    if (benchPt && GameState.workbenchPieces.length > 0) {
      const inBenchBox =
        Math.abs(benchPt.x - WORKSTATION_X) < 1.38 &&
        Math.abs(benchPt.z - benchZ) < 0.96;

      if (inBenchBox) {
        // Pick closest workbench brick piece
        let closestPiece = GameState.workbenchPieces[0];
        let minD = Infinity;
        let hitDirect = false;

        const pieceMeshes = GameState.workbenchPieces.map(function (p) { return p.mesh; });
        const directHits = raycaster.intersectObjects(pieceMeshes, false);
        if (directHits.length > 0) {
          closestPiece = directHits[0].object.userData.brickPiece;
          hitDirect = true;
        } else {
          GameState.workbenchPieces.forEach(function (p) {
            const d = Math.hypot(benchPt.x - p.group.position.x, benchPt.z - p.group.position.z);
            if (d < minD) {
              minD = d;
              closestPiece = p;
            }
          });
          const hw = (closestPiece.maxX - closestPiece.minX + 1) * VS * 0.5 + 0.14;
          const hd = (closestPiece.maxZ - closestPiece.minZ + 1) * VS * 0.5 + 0.14;
          if (Math.abs(benchPt.x - closestPiece.group.position.x) <= hw &&
              Math.abs(benchPt.z - closestPiece.group.position.z) <= hd) {
            hitDirect = true;
          }
        }

        GameState.pointerMode = 'BENCH_CUT';
        GameState.activePiece = closestPiece;
        GameState.startedOnBrick = hitDirect;
        GameState.cutPathWorld = [benchPt.clone()];

        chiselMesh.visible = true;
        chiselMesh.position.set(benchPt.x, benchTopY + 0.02, benchPt.z);
        return;
      }
    }

    // 5) Otherwise: True 3D perspective camera orbit drag!
    GameState.pointerMode = 'ORBIT';
  }

  function onPointerMove(ev) {
    if (GameState.pointerMode === 'NONE') return;
    setPointerNDC(ev);

    if (GameState.pointerMode === 'ORBIT') {
      const dx = ev.clientX - GameState.lastPointerScreen.x;
      const dy = ev.clientY - GameState.lastPointerScreen.y;
      GameState.lastPointerScreen.set(ev.clientX, ev.clientY);

      GameState.userAzimuth = Math.max(-0.95, Math.min(0.95, GameState.userAzimuth - dx * 0.0055));
      GameState.userPolar = Math.max(-0.34, Math.min(0.28, GameState.userPolar - dy * 0.0045));
      return;
    }

    const benchTopY = workstation.benchSurfaceY + BRICK_NY * VS;
    const benchZ = workstation.root.position.z;

    if (GameState.pointerMode === 'BENCH_CUT') {
      const pt = intersectHorizontalPlane(benchTopY);
      if (!pt || !GameState.activePiece) return;

      // Seamlessly lift and carry brick if player started on the brick and drags off the workbench!
      const exitedBench =
        pt.x < WORKSTATION_X - 1.20 ||
        pt.z > benchZ + 0.94 ||
        pt.z < benchZ - 0.98;

      if (GameState.startedOnBrick && exitedBench) {
        GameState.pointerMode = 'CARRY_BRICK';
        cutPreviewLine.visible = false;
        chiselMesh.visible = false;
        GameState.activePiece.ao.visible = false;
        rebuildMeasureShadowForPiece(GameState.activePiece);
        measureShadowGroup.visible = true;
      } else {
        const last = GameState.cutPathWorld[GameState.cutPathWorld.length - 1];
        if (pt.distanceTo(last) > 0.03) {
          GameState.cutPathWorld.push(pt.clone());
        }
        const p0 = GameState.cutPathWorld[0];
        const posArr = cutPreviewLine.geometry.attributes.position.array;
        posArr[0] = p0.x; posArr[1] = benchTopY + 0.015; posArr[2] = p0.z;
        posArr[3] = pt.x; posArr[4] = benchTopY + 0.015; posArr[5] = pt.z;
        cutPreviewLine.geometry.attributes.position.needsUpdate = true;
        cutPreviewLine.visible = true;

        chiselMesh.position.set(pt.x, benchTopY + 0.02, pt.z);
        chiselMesh.rotation.y = Math.atan2(pt.x - p0.x, pt.z - p0.z);
        return;
      }
    }

    if (GameState.pointerMode === 'CARRY_BRICK' && GameState.activePiece) {
      const carryPt = intersectHorizontalPlane(0.62);
      if (!carryPt) return;

      const piece = GameState.activePiece;
      const evalRes = evaluatePieceOverHole(piece, carryPt.x, carryPt.z);
      GameState.lastSnapEval = evalRes;

      let dispX = carryPt.x;
      let dispZ = carryPt.z;
      if (evalRes && evalRes.nearHole && evalRes.terminalState !== TERMINAL_STATES.OVERFLOW_BOUNCE) {
        // Gentle magnetic feel toward optimal hole snap
        dispX = carryPt.x * 0.35 + evalRes.snapWorldX * 0.65;
        dispZ = carryPt.z * 0.35 + evalRes.snapWorldZ * 0.65;
      }

      piece.group.position.set(dispX, 0.56, dispZ);
      GameState.camActionLean.set((dispX - 0.45) * 0.12, 0, (dispZ - workstation.root.position.z) * 0.08);

      // Update projected 1:1 visual measurement footprint shadow on the street
      measureShadowGroup.position.set(dispX, 0.026, dispZ);
      const sMat = measureShadowGroup.userData.mat;
      if (sMat && evalRes) {
        if (evalRes.nearHole && evalRes.terminalState !== TERMINAL_STATES.OVERFLOW_BOUNCE) {
          sMat.color.setHex(OK.toHex(0.82, 0.16, 138));
          sMat.emissive.setHex(OK.toHex(0.62, 0.15, 138));
          sMat.opacity = 0.58;
        } else {
          sMat.color.setHex(OK.toHex(0.64, 0.17, 32));
          sMat.emissive.setHex(OK.toHex(0.55, 0.16, 30));
          sMat.opacity = 0.48;
        }
      }
    }
  }

  function onPointerUp() {
    if (GameState.pointerMode === 'BENCH_CUT') {
      cutPreviewLine.visible = false;
      chiselMesh.visible = false;
      const piece = GameState.activePiece;
      const path = GameState.cutPathWorld;
      if (piece && path.length >= 2) {
        const totalDrag = path[0].distanceTo(path[path.length - 1]);
        if (totalDrag >= 0.15) {
          performVoxelBrickCut(piece, path);
        } else {
          piece.hopVel = 0.045;
          SFX.playKerfScore();
        }
      } else if (piece) {
        piece.hopVel = 0.045;
        SFX.playKerfScore();
      }
    } else if (GameState.pointerMode === 'CARRY_BRICK' && GameState.activePiece) {
      measureShadowGroup.visible = false;
      GameState.camActionLean.set(0, 0, 0);
      const piece = GameState.activePiece;
      const pos = piece.group.position;
      const benchZ = workstation.root.position.z;

      // Dropped onto wooden shard crate?
      const crateWorld = new THREE.Vector3();
      workstation.crateGroup.getWorldPosition(crateWorld);
      if (Math.hypot(pos.x - crateWorld.x, pos.z - crateWorld.z) < 0.96) {
        const idx = GameState.workbenchPieces.indexOf(piece);
        if (idx !== -1) GameState.workbenchPieces.splice(idx, 1);
        tossPieceToShardPile(piece);
        if (GameState.workbenchPieces.length === 0) {
          spawnFreshWorkbenchBrick(GameState.selectedClayVoxMat);
        } else {
          layoutWorkbenchPieces();
        }
      } else if (pos.x > WORKSTATION_X - 1.05 && Math.abs(pos.z - benchZ) < 1.05) {
        // Returned to workbench after measuring
        layoutWorkbenchPieces();
        SFX.playKerfScore();
      } else {
        // Dropped onto street hole!
        attemptDropBrickIntoHole(piece, pos.x, pos.z);
      }
    }

    GameState.pointerMode = 'NONE';
    GameState.activePiece = null;
    GameState.cutPathWorld = [];
  }

  function onWheel(ev) {
    ev.preventDefault();
    GameState.userRadiusDelta = Math.max(-2.1, Math.min(2.8, GameState.userRadiusDelta + ev.deltaY * 0.003));
  }

  // =========================================================================
  // 10. Deterministic Verification Harness (Anti-Mock Requirement #4)
  // =========================================================================
  function installVerificationHarness() {
    global.__verifyInteractiveStates = function () {
      // Uses Station 0 spec (hole: x in [9..17] -> 9x12 = 108 cells; full brick: 16x12 = 192 cells)
      const savedStationIdx = GameState.activeStationIdx;
      const savedSpec = GameState.stationSpec;
      const savedHoleStates = GameState.holeStates;

      const testSpec = Spec.getStationSpec(0);
      buildOrUpdateRoadChunk(0, testSpec);
      GameState.activeStationIdx = 0;
      GameState.stationSpec = testSpec;

      function runCutAndDropCase(cutLocalX) {
        GameState.holeStates = testSpec.holes.map(function (h) {
          return { holeDef: h, status: 'OPEN', seatedObj: null };
        });

        // Construct full 16x12 brick and slice vertically at local x = cutLocalX
        const cols = new Uint8Array(BRICK_NX * BRICK_NZ);
        for (let z = 0; z < BRICK_NZ; z++) {
          for (let x = 0; x < BRICK_NX; x++) {
            const cx = (x + 0.5 - BRICK_NX * 0.5) * VS;
            if (cx <= cutLocalX) cols[x + z * BRICK_NX] = 1;
          }
        }
        const tempPiece = createBrickPieceFromColumns(cols, VOX_MAT.BRICK_TERRACOTTA, null);
        const holeCenterWorldX = ROAD_CENTER_X + (testSpec.holes[0].centerX - CHUNK_NX * 0.5) * VS;
        const holeCenterWorldZ = 0 + (testSpec.holes[0].centerZ - CHUNK_NZ * 0.5) * VS;

        const evalRes = evaluatePieceOverHole(tempPiece, holeCenterWorldX, holeCenterWorldZ);
        tempPiece.mesh.geometry.dispose();

        const nextOps = evalRes.terminalState === TERMINAL_STATES.OVERFLOW_BOUNCE
          ? ['CUT_DRAG', 'SELECT_SUPPLY_BRICK']
          : ['HAMMER_TAP'];

        return {
          inputCutLocalX: Number(cutLocalX.toFixed(3)),
          occupiedBrickCells: tempPiece.occupiedCount,
          overflowRatio: Number(evalRes.overflowRatio.toFixed(3)),
          coverageRatio: Number(evalRes.coverageRatio.toFixed(3)),
          terminalStateId: evalRes.terminalState,
          holeLogicalStatus: evalRes.terminalState === TERMINAL_STATES.OVERFLOW_BOUNCE
            ? 'OPEN'
            : (evalRes.terminalState === TERMINAL_STATES.PERFECT_SEATED ? 'SEATED_PERFECT' : 'SEATED_MORTAR'),
          synthesizesMortarMesh: evalRes.terminalState === TERMINAL_STATES.MORTAR_SEATED,
          nextExecutableActions: nextOps
        };
      }

      // 3 distinct concrete inputs across valid workbench cut domain [-0.84m .. +0.84m]:
      // 1) +0.735m (15/16 wide = 180 cells -> oversized overflow bounce, un-autocorrected failure)
      // 2) +0.105m (9/16 wide = 108 cells -> exact snug fit)
      // 3) -0.210m (6/16 wide = 72 cells -> smaller brick + mortar sand joint fill)
      const caseMaxOversize = runCutAndDropCase(0.735);
      const caseMidPerfect  = runCutAndDropCase(0.105);
      const caseMinMortar   = runCutAndDropCase(-0.210);

      // Restore live game state untouched
      GameState.activeStationIdx = savedStationIdx;
      GameState.stationSpec = savedSpec;
      GameState.holeStates = savedHoleStates;

      const distinctStates = new Set([
        caseMaxOversize.terminalStateId,
        caseMidPerfect.terminalStateId,
        caseMinMortar.terminalStateId
      ]);

      return {
        passed: distinctStates.size === 3 &&
          caseMaxOversize.terminalStateId === 'STATE_OVERFLOW_BOUNCE' &&
          caseMidPerfect.terminalStateId === 'STATE_PERFECT_SEATED' &&
          caseMinMortar.terminalStateId === 'STATE_MORTAR_SEATED',
        cases: [caseMaxOversize, caseMidPerfect, caseMinMortar],
        greedyMeshLedger: VG.ledger,
        materialRegistry: matPack.registry
      };
    };
  }

  // =========================================================================
  // 11. Scene Initialization & Frame Animation Loop
  // =========================================================================
  function initScene() {
    const container = document.getElementById('canvas-container');
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08; // strictly within 1.0..1.15
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(OK.toHex.apply(null, OK.PALETTE.fog), 0.021);

    camera = new THREE.PerspectiveCamera(40, w / h, 0.15, 95);

    // PMREMGenerator + RoomEnvironment reflections for metal, water, glass
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const roomEnv = OK.createRoomEnvironment();
    const envRT = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    // Generate all 15 Canvas 2D procedural PBR material triplets (map, bumpMap, roughnessMap)
    matPack = TexGen.createAllMaterials(envRT.texture);
    voxelMatArray = VG.buildVoxelMaterialArray(matPack.materials);

    // Sky gradient dome
    const skyGeo = new THREE.SphereGeometry(68, 32, 24);
    const skyMat = new THREE.MeshBasicMaterial({
      map: matPack.skyDomeTex,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Lighting: Hemisphere sky/ground bounce + 2048x2048 PCFSoftShadow DirectionalLight
    const hemi = new THREE.HemisphereLight(
      OK.toHex(0.84, 0.06, 232),
      OK.toHex(0.45, 0.07, 68),
      0.62
    );
    scene.add(hemi);

    sunLight = new THREE.DirectionalLight(OK.toHex(0.95, 0.05, 82), 1.22);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.width = 2048;
    sunLight.shadow.mapSize.height = 2048;
    sunLight.shadow.camera.near = 1.0;
    sunLight.shadow.camera.far = 34.0;
    sunLight.shadow.camera.left = -9.5;
    sunLight.shadow.camera.right = 9.5;
    sunLight.shadow.camera.top = 9.5;
    sunLight.shadow.camera.bottom = -9.5;
    sunLight.shadow.bias = -0.00045;
    scene.add(sunLight);
    scene.add(sunLight.target);

    scene.add(roadGroup);

    // Build Street Scenery, Mobile Workstation, Lathe Mallet, Chisel & Critters
    envPack = Props.buildStreetEnvironment(scene, matPack.materials, matPack.contactShadowTex);

    workstation = Props.buildWorkstation(matPack.materials, matPack.contactShadowTex);
    workstation.root.position.set(WORKSTATION_X, 0, 0);
    scene.add(workstation.root);

    malletMesh = Props.buildWoodenMallet(matPack.materials);
    malletMesh.position.set(WORKSTATION_X - 1.02, workstation.benchSurfaceY + 0.22, -0.58);
    scene.add(malletMesh);

    chiselMesh = Props.buildMasonChisel(matPack.materials);
    chiselMesh.visible = false;
    scene.add(chiselMesh);

    critters = Props.buildStreetCritters(matPack.materials, matPack.contactShadowTex);
    // Keep 1 bluebird perched on left canal curb cheering ambiently; others join during parade
    critters.birds.forEach(function (b, idx) {
      b.visible = idx === 0;
      scene.add(b);
    });
    critters.dogs.forEach(function (d) {
      d.visible = false;
      scene.add(d);
    });

    initVisualHelpers();

    // Initialize Station 0 (Stage 1, Hole 1)
    advanceToStation(0);

    // Seed 2 small initial rubble shards in crate so its purpose is visually clear from frame 1
    createSmallFractureChip(VOX_MAT.BRICK_TERRACOTTA, new THREE.Vector3(WORKSTATION_X + 0.2, 0.5, 1.4));
    createSmallFractureChip(VOX_MAT.BRICK_OCHRE, new THREE.Vector3(WORKSTATION_X + 0.35, 0.55, 1.5));

    // Attach pointer & HUD button listeners
    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const btnAudio = document.getElementById('btn-audio');
    if (btnAudio) {
      btnAudio.addEventListener('click', function () {
        const muted = SFX.toggleMute();
        btnAudio.classList.toggle('muted', muted);
      });
    }

    const btnFresh = document.getElementById('btn-fresh-brick');
    if (btnFresh) {
      btnFresh.addEventListener('click', function () {
        SFX.unlock();
        const nextMat = 3 + ((GameState.selectedClayVoxMat - 2) % 4);
        spawnFreshWorkbenchBrick(nextMat);
      });
    }

    const btnCam = document.getElementById('btn-camera');
    if (btnCam) {
      btnCam.addEventListener('click', function () {
        SFX.unlock();
        GameState.camPresetIdx = (GameState.camPresetIdx + 1) % CAM_PRESETS.length;
        GameState.userAzimuth = 0;
        GameState.userPolar = 0;
        GameState.userRadiusDelta = 0;
        SFX.playKerfScore();
      });
    }

    window.addEventListener('resize', onResize);
    installVerificationHarness();

    global.__gameDebug = {
      state: GameState,
      greedyLedger: VG.ledger,
      materials: matPack.registry
    };
  }

  function onResize() {
    if (!renderer || !camera) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  let prevTime = performance.now();

  function animate(now) {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - prevTime) * 0.001));
    prevTime = now;
    const tSec = now * 0.001;

    // 1) Smoothly glide workstation cart & camera target along -Z street
    const targetStationZ = -GameState.activeStationIdx * CHUNK_LEN;
    workstation.root.position.z += (targetStationZ - workstation.root.position.z) * Math.min(1, dt * 5.2);

    GameState.camCurrentTarget.lerp(
      GameState.camDesiredTarget.clone().add(GameState.camActionLean),
      Math.min(1, dt * 5.5)
    );

    const preset = CAM_PRESETS[GameState.camPresetIdx];
    const aspectBoost = camera.aspect < 1.05 ? (1.05 - camera.aspect) * 3.2 : 0;
    const radius = Math.max(4.4, preset.radius + aspectBoost + GameState.userRadiusDelta);
    const az = preset.azimuth + GameState.userAzimuth + Math.sin(tSec * 0.35) * 0.012;
    const pol = Math.max(0.38, Math.min(1.24, preset.polar + GameState.userPolar));

    camera.position.set(
      GameState.camCurrentTarget.x + radius * Math.sin(pol) * Math.sin(az),
      GameState.camCurrentTarget.y + radius * Math.cos(pol),
      GameState.camCurrentTarget.z + radius * Math.sin(pol) * Math.cos(az)
    );
    camera.lookAt(GameState.camCurrentTarget);

    // Move sun shadow frustum smoothly with active street area
    sunLight.position.set(
      GameState.camCurrentTarget.x + 6.5,
      11.5,
      GameState.camCurrentTarget.z + 5.8
    );
    sunLight.target.position.copy(GameState.camCurrentTarget);
    sunLight.target.updateMatrixWorld();

    // 2) Animate canal & bucket water shimmer
    if (matPack.materials.water_surface.map) {
      matPack.materials.water_surface.map.offset.y = (tSec * 0.08) % 1;
      matPack.materials.water_surface.bumpMap.offset.y = (tSec * 0.08) % 1;
    }

    // 3) Workbench piece hop physics & first-cut non-verbal light sweep hint
    GameState.workbenchPieces.forEach(function (p) {
      if (p === GameState.activePiece && GameState.pointerMode === 'CARRY_BRICK') return;
      if (Math.abs(p.hopVel) > 0.0005 || p.group.position.y > p.homePos.y + 0.001) {
        p.group.position.y += p.hopVel;
        p.hopVel -= 0.24 * dt;
        if (p.group.position.y <= p.homePos.y) {
          p.group.position.y = p.homePos.y;
          p.hopVel = 0;
        }
      }
    });

    if (hintLineMesh.visible && GameState.workbenchPieces[0]) {
      const bp = GameState.workbenchPieces[0].group.position;
      const sweep = Math.sin(tSec * 2.2);
      hintLineMesh.position.set(bp.x + 0.105, bp.y + BRICK_NY * VS + 0.025, bp.z + sweep * 0.18);
    }

    // 4) Active hole rim highlight gentle pulse
    holeHighlightGroup.children.forEach(function (dot, i) {
      const s = 0.85 + Math.sin(tSec * 3.6 + i * 0.5) * 0.25;
      dot.scale.setScalar(s);
    });

    // 5) Seated bricks smooth sink on hammer taps + hovering wooden mallet cue
    let waitingSeated = null;
    GameState.holeStates.forEach(function (hs) {
      if (hs.seatedObj && (hs.status === 'SEATED_PERFECT' || hs.status === 'SEATED_MORTAR')) {
        waitingSeated = hs.seatedObj;
        const m = hs.seatedObj.mesh;
        m.position.y += (hs.seatedObj.targetLift - m.position.y) * Math.min(1, dt * 16);
      }
    });

    if (GameState.malletAnim.active) {
      GameState.malletAnim.timer += dt;
      const p = GameState.malletAnim.timer / 0.24;
      if (p >= 1) {
        GameState.malletAnim.active = false;
        malletMesh.rotation.set(0, 0, 0);
      } else {
        const swing = Math.sin(p * Math.PI);
        malletMesh.position.set(
          GameState.malletAnim.targetPos.x + 0.35,
          0.32 + (1 - swing) * 0.42,
          GameState.malletAnim.targetPos.z + 0.15
        );
        malletMesh.rotation.set(0, -0.3, swing * 0.95);
      }
    } else if (waitingSeated) {
      // Hover & bob gently over the protruding seated brick to invite tapping!
      malletMesh.position.set(
        waitingSeated.worldCenter.x + 0.38,
        0.58 + Math.sin(tSec * 5.2) * 0.08,
        waitingSeated.worldCenter.z + 0.12
      );
      malletMesh.rotation.set(0, -0.35, 0.22 + Math.sin(tSec * 5.2) * 0.12);
    } else {
      const restPos = new THREE.Vector3(WORKSTATION_X - 0.98, workstation.benchSurfaceY + 0.20, workstation.root.position.z - 0.62);
      malletMesh.position.lerp(restPos, Math.min(1, dt * 8));
      malletMesh.rotation.z *= 0.86;
      malletMesh.rotation.y += (0.4 - malletMesh.rotation.y) * 0.12;
    }

    // 6) Comical bouncing bricks (overflow failure state returning to workbench)
    for (let i = GameState.bouncingBricks.length - 1; i >= 0; i--) {
      const b = GameState.bouncingBricks[i];
      b.t += dt / b.dur;
      if (b.t >= 1) {
        b.piece.group.position.copy(b.end);
        b.piece.group.scale.set(1, 1, 1);
        b.piece.ao.visible = true;
        GameState.bouncingBricks.splice(i, 1);
      } else {
        const u = b.t;
        b.piece.group.position.lerpVectors(b.start, b.end, u);
        b.piece.group.position.y += Math.sin(u * Math.PI) * 1.15;
        const wob = Math.sin(u * Math.PI * 3) * (1 - u) * 0.26;
        b.piece.group.scale.set(1 + wob, 1 - wob * 0.9, 1 + wob * 0.6);
      }
    }

    // 7) Flying offcut shards & rattling shard pile in wooden crate
    for (let i = GameState.flyingShards.length - 1; i >= 0; i--) {
      const f = GameState.flyingShards[i];
      f.t += dt / f.dur;
      if (f.t >= 1) {
        onShardLandedInCrate(f);
        GameState.flyingShards.splice(i, 1);
      } else {
        const u = f.t;
        const crateWorld = new THREE.Vector3();
        workstation.crateGroup.getWorldPosition(crateWorld);
        f.targetWorld.copy(crateWorld).add(f.targetLocal);
        f.mesh.position.lerpVectors(f.start, f.targetWorld, u);
        f.mesh.position.y += Math.sin(u * Math.PI) * 0.95;
        f.mesh.rotation.x += f.spin.x * dt;
        f.mesh.rotation.y += f.spin.y * dt;
        f.mesh.rotation.z += f.spin.z * dt;
      }
    }

    if (GameState.crateShakeTimer > 0) {
      GameState.crateShakeTimer -= dt;
      workstation.crateGroup.rotation.z = Math.sin(tSec * 48) * GameState.crateShakeTimer * 0.14;
    } else {
      workstation.crateGroup.rotation.z = 0;
    }

    for (let i = 0; i < GameState.accumulatedShards.length; i++) {
      const sh = GameState.accumulatedShards[i];
      if (Math.abs(sh.jostleVel) > 0.0005 || sh.mesh.position.y > sh.baseY + 0.001) {
        sh.mesh.position.y += sh.jostleVel;
        sh.jostleVel -= 0.22 * dt;
        if (sh.mesh.position.y <= sh.baseY) {
          sh.mesh.position.y = sh.baseY;
          sh.jostleVel = 0;
        }
      }
    }

    // 8) Dust & golden sparkle particles
    for (let i = GameState.particles.length - 1; i >= 0; i--) {
      const pt = GameState.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        scene.remove(pt.mesh);
        GameState.particles.splice(i, 1);
      } else {
        pt.mesh.position.addScaledVector(pt.vel, dt);
        pt.vel.y -= 5.8 * dt;
        const s = 1 - pt.life / pt.maxLife;
        pt.mesh.scale.setScalar(Math.max(0.01, s));
      }
    }

    // 9) Ambient perched bluebird & post-Stage-3 Dog & Bird Street Parade
    if (GameState.parade.active) {
      GameState.parade.timer += dt;
      const p = GameState.parade.timer;
      const startZ = -8.5 * CHUNK_LEN - 2.2;
      const walkZ = startZ + p * 3.2;

      critters.dogs.forEach(function (dog, idx) {
        const dz = walkZ - idx * 1.15;
        dog.position.set(ROAD_CENTER_X + (idx === 0 ? -0.36 : 0.34), 0.02 + Math.abs(Math.sin(tSec * 11 + idx)) * 0.04, dz);
        dog.rotation.y = 0; // walking toward +Z foreground along the repaired mosaic street
        dog.userData.tail.rotation.z = Math.sin(tSec * 16 + idx) * 0.45;
        dog.userData.legs.forEach(function (leg, li) {
          leg.rotation.x = Math.sin(tSec * 12 + (li % 2) * Math.PI) * 0.45;
        });
      });

      critters.birds.forEach(function (bird, idx) {
        const bz = walkZ - 0.5 - idx * 0.75;
        const hop = Math.abs(Math.sin(tSec * 10 + idx * 1.3));
        bird.position.set(ROAD_CENTER_X + (idx - 1) * 0.42, 0.02 + hop * 0.14, bz);
        bird.rotation.y = 0;
        bird.userData.wingL.rotation.z = hop * 0.55;
        bird.userData.wingR.rotation.z = -hop * 0.55;
      });

      if (p > 10.5) {
        GameState.parade.active = false;
        critters.dogs.forEach(function (d) { d.visible = false; });
        critters.birds.forEach(function (b, i) { b.visible = i === 0; });
      }
    } else if (critters.birds[0]) {
      const b0 = critters.birds[0];
      const hop = Math.max(0, Math.sin(tSec * 3.4));
      b0.position.set(-2.66, 0.26 + hop * 0.04, workstation.root.position.z - 0.65);
      b0.rotation.y = 1.25 + Math.sin(tSec * 1.5) * 0.25;
      b0.userData.wingL.rotation.z = hop * 0.2;
      b0.userData.wingR.rotation.z = -hop * 0.2;
    }

    renderer.render(scene, camera);
  }

  window.addEventListener('load', function () {
    initScene();
    requestAnimationFrame(animate);
  });
})(window);


/*
================================================================================
 c168「レンガを きって はめる」技術仕様・完了条件検証記録
================================================================================

【1. 連鎖（2段階以上の要素間状態伝播）と2種の蓄積の仕組み】
■ 連鎖系統A（切断 → かけら放物線飛散 → 木箱堆積・連鎖揺動）：
  1) ユーザー入力（作業台上のドラッグ切断軌跡）により要素A `WorkbenchBrick` が分割状態へ遷移。
  2) 切り落とされた余りピースおよび破断面チップ要素B `OffcutShard` が生成され、木箱座標へ向けて放物線飛翔。
  3) 着地判定発火により要素C `ShardCratePile`（木箱および既存の堆積かけら群）の物理堆積高さが更新され、
     木箱全体の振動および既存かけら群の連鎖カチャカチャ跳躍（`rattleShardPile`）が発火する。

■ 連鎖系統B（装着 → 木槌3段階叩き固め → 道路ボクセル貪欲再結合 → 街路進行＆犬・小鳥パレード）：
  1) 穴に浮いた状態で収まった要素A `SeatedBrick`（初期浮き +0.18m）をタップするたび木槌 `WoodenMallet` が振り下ろされ、
     `hammerHits` が 1(+0.12m) → 2(+0.06m) → 3(0.00m: SOLIDIFIED) へ遷移。
  2) 3回目到達で要素B `RoadChunk` のボクセル格子（y=1..3）へ切断レンガ色IDおよび目地砂IDが書き込まれ、
     ボクセル貪欲メッシュ化（`greedyMeshVoxels`）が再実行されて道路本体メッシュへ一体結合される。
  3) 当該箇所の全穴が `SOLIDIFIED` になると要素C `StreetDirector` および `StreetCritters`（水路脇の小鳥の歓喜ホップ、
     全3段階・9箇所達成時の犬2匹＋小鳥3羽のパッチワーク通り横断パレード、および次区間への視点・作業台前進）が発火する。

■ 蓄積（2種類）：
  - 蓄積①「直ったレンガ道の広がり」：叩き固めたレンガが切った形・色合い（赤土・黄土・焼成焦茶・青灰粘土の4種）・目地砂の隙間そのままに道路ボクセルへ恒久定着し、先へ進むほどパッチワーク模様の通りが3D空間に長く伸び続ける。
  - 蓄積②「割って出たレンガのかけらの山」：切断のたびに出た余りピースと破片ボクセルメッシュが消えずに作業台脇の木箱へ物理的に積み上がり続け、タップでいつでもカチャカチャ揺らせる。

--------------------------------------------------------------------------------
【2. ボクセル貪欲メッシュ化法（Voxel Greedy Meshing）結合前後の面数記録】
- 道路チャンク単体（箇所1：`28×5×32` = 4,480ボクセル格子）：
  結合前：2,538 四角面（5,076 三角ポリゴン） → 結合後：155 四角面（310 三角ポリゴン）【面数削減率 93.89%】
- 初期ロード道路6区間合計（区間 -1〜4：26,880ボクセル格子）：
  結合前：15,162 四角面（30,324 三角ポリゴン） → 結合後：957 四角面（1,914 三角ポリゴン）【面数削減率 93.69%】
- 全3段階・10区間合計（導入区間 -1 ＋ 箇所1〜9：44,800ボクセル格子）：
  結合前：25,662 四角面（51,324 三角ポリゴン） → 結合後：1,689 四角面（3,378 三角ポリゴン）【面数削減率 93.42%】
- 標準レンガ単体（未切断 `16×3×12` = 576ボクセル）：
  結合前：552 四角面（1,104 三角ポリゴン） → 結合後：6 四角面（12 三角ポリゴン）【面数削減率 98.91%】
- L字切断レンガ単体（角落とし後 `16×3×12` から `6×3×6` 欠け）：
  結合前：480 四角面（960 三角ポリゴン） → 結合後：10 四角面（20 三角ポリゴン）【面数削減率 97.92%】
- 斜め切断レンガ単体（対角階段断面）：
  結合前：358 四角面（716 三角ポリゴン） → 結合後：30 四角面（60 三角ポリゴン）【面数削減率 91.62%】
※ 全頂点に近傍2×2×2ボクセル占有率に基づく「辺の摩耗（凸エッジ明化）」「凹部の汚れ（凹コーナー暗化）」「3D空間色ムラ」のウェザリング頂点カラーを付与。

--------------------------------------------------------------------------------
【3. 全マテリアル 素材名と使用マップ（map / bumpMap / roughnessMap）対応表】
1.  road_stone       （石畳道・縁石 / MeshStandardMaterial / 1024x1024）     : map=有, bumpMap=有, roughnessMap=有 (roughness=0.84, metalness=0.04)
2.  grass_earth      （路肩の草地・土 / MeshStandardMaterial / 1024x1024）   : map=有, bumpMap=有, roughnessMap=有 (roughness=0.90, metalness=0.01)
3.  brick_terracotta （赤土レンガ / MeshStandardMaterial / 512x512）         : map=有, bumpMap=有, roughnessMap=有 (roughness=0.85, metalness=0.02)
4.  brick_ochre      （黄土レンガ / MeshStandardMaterial / 512x512）         : map=有, bumpMap=有, roughnessMap=有 (roughness=0.84, metalness=0.02)
5.  brick_sienna     （焼成焦茶レンガ / MeshStandardMaterial / 512x512）     : map=有, bumpMap=有, roughnessMap=有 (roughness=0.87, metalness=0.03)
6.  brick_slate      （青灰粘土レンガ / MeshStandardMaterial / 512x512）     : map=有, bumpMap=有, roughnessMap=有 (roughness=0.82, metalness=0.04)
7.  mortar_sand      （目地砂・穴底砂層 / MeshStandardMaterial / 512x512）   : map=有, bumpMap=有, roughnessMap=有 (roughness=0.93, metalness=0.01)
8.  wood_timber      （作業台・木槌・木箱・樹幹 / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.68, metalness=0.03)
9.  woven_cloth      （作業台の織り敷き布 / MeshStandardMaterial / 512x512） : map=有, bumpMap=有, roughnessMap=有 (roughness=0.92, metalness=0.00)
10. forged_metal     （鍛鉄金具・タガネ刃・街灯柱 / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.28, metalness=0.88)
11. brass_metal      （木槌の真鍮タガ・装飾金具 / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.24, metalness=0.90)
12. water_surface    （水路・職人バケツ水面 / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.07, metalness=0.14)
13. lantern_glass    （街灯のガラス火屋 / MeshStandardMaterial / 512x512）   : map=有, bumpMap=有, roughnessMap=有 (roughness=0.14, metalness=0.10)
14. foliage_leaf     （街路樹の葉・草束・野花 / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.76, metalness=0.01)
15. critter_coat     （散歩する犬と小鳥の毛並み / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.74, metalness=0.02)
16. measure_shadow   （穴あてがい投影シルエット / MeshStandardMaterial / 512x512）: map=有, bumpMap=有, roughnessMap=有 (roughness=0.92, metalness=0.00)
※ 補助非PBRエフェクト要素：sky_dome（背景グラデーション天球 MeshBasicMaterial: 512x512 map有）、contact_shadow_ao（接地放射グラデーション接触影デカール MeshBasicMaterial: 512x512 map有）、cut_preview_line（切断チョークガイド線 LineBasicMaterial）。

--------------------------------------------------------------------------------
【4. インタラクティブ実装完了条件4：3種の具体的入力値・発火条件式・到達状態ID・構造変化の検証対応表】
（実行時アサーション関数 `window.__verifyInteractiveStates()` にて同一条件を自動検証可能）

■ 検証ケース1（最大寄り入力／過大サイズ → 自動補正を行わない目標不成立・跳ね返り失敗状態）：
  - 具体的入力値：箇所1（穴 9×12 = 108セル）に対し、作業台ローカル切断位置 `cutLocalX = +0.735m`（幅15/16 = 180セル）で切断して穴中央へドロップ
  - 発火条件式：`overflowRatio > 0.14 || coverageRatio < 0.36` （実測値：`overflowRatio = 0.400 > 0.14`, `coverageRatio = 1.000`）
  - 到達状態ID：`STATE_OVERFLOW_BOUNCE`
  - 発生する構造変化：自動縮小・自動補正を一切行わず、穴の石縁との衝突塵エフェクトおよびゴム状スクワッシュ＆ストレッチ変形を伴う放物線バウンスで作業台へ押し戻される。穴の論理ステータスは `OPEN` のまま維持され、木槌叩き操作は解放されず、次に実行可能な操作は `['CUT_DRAG', 'SELECT_SUPPLY_BRICK']` となる。

■ 検証ケース2（範囲中央入力／適正サイズ → 目標成立①：ぴったり装着状態）：
  - 具体的入力値：箇所1（穴 9×12 = 108セル）に対し、作業台ローカル切断位置 `cutLocalX = +0.105m`（幅9/16 = 108セル）で切断して穴中央へドロップ
  - 発火条件式：`overflowRatio <= 0.14 && coverageRatio >= 0.76` （実測値：`overflowRatio = 0.000 <= 0.14`, `coverageRatio = 1.000 >= 0.76`）
  - 到達状態ID：`STATE_PERFECT_SEATED`
  - 発生する構造変化：切断レンガメッシュが穴ソケットに浮き高さ `y = +0.18m` でロックされ、金色の縁取り星粒スパークルが発生し、3D木槌メッシュがレンガ直上へ移動・ホバリングして `hole.status = 'SEATED_PERFECT'` へ遷移。次に実行可能な操作が `['HAMMER_TAP']`（3段階叩き固め）へ切り替わる。

■ 検証ケース3（最小寄り入力／小さめサイズ → 目標成立②：目地砂充填装着状態）：
  - 具体的入力値：箇所1（穴 9×12 = 108セル）に対し、作業台ローカル切断位置 `cutLocalX = -0.210m`（幅6/16 = 72セル）で切断して穴中央へドロップ
  - 発火条件式：`overflowRatio <= 0.14 && coverageRatio >= 0.36 && coverageRatio < 0.76` （実測値：`overflowRatio = 0.000 <= 0.14`, `coverageRatio = 0.667`）
  - 到達状態ID：`STATE_MORTAR_SEATED`
  - 発生する構造変化：切断レンガに加えて、穴の残り未充填領域（36セル分）を埋める専用の目地砂（`VOX_MAT.MORTAR_SAND`）ボクセル貪欲メッシュが新規合成・配置され、砂流し込み粒子と砂音が発生し `hole.status = 'SEATED_MORTAR'` へ遷移。次に実行可能な操作がレンガ＋目地砂の一体叩き固め `['HAMMER_TAP']` へ切り替わる。
================================================================================
*/
