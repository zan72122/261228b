// js/stations.js
// Exact 3-stage progression from core spec:
// Stage 1: 小さい穴・3箇所 (Stations 0..2)
// Stage 2: 形の違う穴・3箇所 (Stations 3..5: diagonal, trapezoid, L-shape)
// Stage 3: 穴が2つ並ぶ・3組 (Stations 6..8: twin rectangles, complementary diagonal pair, L-hole + corner square)
// Plus endless bonus stations (9+) after the dog & bird parade.

(function (global) {
  'use strict';

  const CHUNK_NX = 28;
  const CHUNK_NY = 5;
  const CHUNK_NZ = 32;
  const VOXEL_SIZE = 0.105; // 2.94m wide x 3.36m long per station

  const BRICK_NX = 16;
  const BRICK_NY = 3;
  const BRICK_NZ = 12;

  function makeHoleMask(fillFn) {
    const cells = [];
    let minX = CHUNK_NX, maxX = -1, minZ = CHUNK_NZ, maxZ = -1;
    const mask = new Uint8Array(CHUNK_NX * CHUNK_NZ);
    for (let z = 4; z < CHUNK_NZ - 4; z++) {
      for (let x = 4; x < CHUNK_NX - 4; x++) {
        if (fillFn(x, z)) {
          mask[x + z * CHUNK_NX] = 1;
          cells.push([x, z]);
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }
    }
    return {
      mask: mask,
      cells: cells,
      totalCells: cells.length,
      minX: minX,
      maxX: maxX,
      minZ: minZ,
      maxZ: maxZ,
      centerX: (minX + maxX + 1) * 0.5,
      centerZ: (minZ + maxZ + 1) * 0.5
    };
  }

  function getStationSpec(stationIndex) {
    const patternIdx = stationIndex < 9 ? stationIndex : (3 + ((stationIndex - 9) % 6));
    const stageIndex = stationIndex < 3 ? 0 : stationIndex < 6 ? 1 : 2;

    switch (patternIdx) {
      // --- STAGE 1: 小さい穴・3箇所 ---
      case 0: // 1-1: Small vertical-cut rectangle (9 x 12 = 108 cells)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              return x >= 9 && x < 18 && z >= 10 && z < 22;
            })
          ],
          hintCut: { x1: 0.105, z1: -0.72, x2: 0.105, z2: 0.72 }
        };

      case 1: // 1-2: Narrow horizontal strip hole (16 x 7 = 112 cells)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              return x >= 6 && x < 22 && z >= 12 && z < 19;
            })
          ],
          hintCut: { x1: -0.92, z1: 0.08, x2: 0.92, z2: 0.08 }
        };

      case 2: // 1-3: Compact small square hole (10 x 9 = 90 cells)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              return x >= 9 && x < 19 && z >= 11 && z < 20;
            })
          ]
        };

      // --- STAGE 2: 形の違う穴・3箇所 ---
      case 3: // 2-1: Diagonal angled hole (right side sloped 45 deg)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              if (z < 10 || z >= 22 || x < 7) return false;
              const dz = z - 10;
              return x < 14 + Math.floor(dz * 0.58);
            })
          ]
        };

      case 4: // 2-2: Symmetric trapezoid hole (2 diagonal corner cuts)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              if (z < 10 || z >= 21) return false;
              const dz = z - 10;
              const inset = Math.floor((10 - dz) * 0.36);
              return x >= 6 + inset && x < 22 - inset;
            })
          ]
        };

      case 5: // 2-3: L-shaped corner-notched hole (14 x 12 minus top-right 6 x 6)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              if (x < 7 || x >= 21 || z < 10 || z >= 22) return false;
              if (x >= 15 && z < 16) return false;
              return true;
            })
          ]
        };

      // --- STAGE 3: 穴が2つ並ぶ・3組 ---
      case 6: // 3-1: Twin side-by-side rectangular holes (7 x 11 each, 2-voxel stone divider)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              return x >= 6 && x < 13 && z >= 10 && z < 21;
            }),
            makeHoleMask(function (x, z) {
              return x >= 15 && x < 22 && z >= 10 && z < 21;
            })
          ]
        };

      case 7: // 3-2: Complementary diagonal pair (1 diagonal brick cut fills both!)
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              if (x < 5 || z < 10 || z >= 22) return false;
              const diag = 9 + Math.floor((z - 10) * 0.55);
              return x < diag;
            }),
            makeHoleMask(function (x, z) {
              if (x >= 23 || z < 10 || z >= 22) return false;
              const diag = 12 + Math.floor((z - 10) * 0.55);
              return x >= diag;
            })
          ]
        };

      case 8: // 3-3: L-hole + 2-voxel divider + adjacent 6x6 corner square hole
      default:
        return {
          stationIndex: stationIndex,
          stageIndex: stageIndex,
          holes: [
            makeHoleMask(function (x, z) {
              if (x < 4 || x >= 16 || z < 10 || z >= 21) return false;
              if (x >= 10 && z < 16) return false;
              return true;
            }),
            makeHoleMask(function (x, z) {
              return x >= 18 && x < 24 && z >= 13 && z < 19;
            })
          ]
        };
    }
  }

  global.StationsSpec = {
    CHUNK_NX: CHUNK_NX,
    CHUNK_NY: CHUNK_NY,
    CHUNK_NZ: CHUNK_NZ,
    VOXEL_SIZE: VOXEL_SIZE,
    BRICK_NX: BRICK_NX,
    BRICK_NY: BRICK_NY,
    BRICK_NZ: BRICK_NZ,
    getStationSpec: getStationSpec
  };
})(window);
