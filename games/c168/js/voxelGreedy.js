// js/voxelGreedy.js
// True 3D Voxel Greedy Meshing + Per-Vertex Procedural Weathering (Edge Wear, Cavity Dirt & Color Mottling)
// Tracks exact raw exposed face counts vs greedy-merged face counts.

(function (global) {
  'use strict';

  // Material ID constants inside voxel grids
  const VOX_MAT = {
    EMPTY: 0,
    ROAD_STONE: 1,
    MORTAR_SAND: 2,
    BRICK_TERRACOTTA: 3,
    BRICK_OCHRE: 4,
    BRICK_SIENNA: 5,
    BRICK_SLATE: 6
  };

  // Ordered material array matching materialGroupIndex = matId - 1
  function buildVoxelMaterialArray(mats) {
    return [
      mats.road_stone,        // 1 -> group 0
      mats.mortar_sand,       // 2 -> group 1
      mats.brick_terracotta,  // 3 -> group 2
      mats.brick_ochre,       // 4 -> group 3
      mats.brick_sienna,      // 5 -> group 4
      mats.brick_slate        // 6 -> group 5
    ];
  }

  // Fast deterministic 3D spatial hash for weathering color mottling
  function hash3(ix, iy, iz, seed) {
    let n = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ ((seed || 0) * 2654435761);
    n = (n << 13) ^ n;
    return (((n * (n * n * 15731 + 789221) + 1376312589) & 0x7fffffff) / 2147483647);
  }

  // Evaluates edge wear (convex exposed ridge) & cavity dirt (concave corner / recessed crease) at grid vertex (vx, vy, vz)
  function evalVertexWeathering(grid, nx, ny, nz, vx, vy, vz, seed, isCutInterior) {
    let occupiedNeighbors = 0;
    for (let dy = -1; dy <= 0; dy++) {
      const cy = vy + dy;
      if (cy < 0 || cy >= ny) continue;
      for (let dz = -1; dz <= 0; dz++) {
        const cz = vz + dz;
        if (cz < 0 || cz >= nz) continue;
        for (let dx = -1; dx <= 0; dx++) {
          const cx = vx + dx;
          if (cx < 0 || cx >= nx) continue;
          if (grid[cx + nx * (cz + nz * cy)] !== 0) {
            occupiedNeighbors++;
          }
        }
      }
    }

    // Convex outer edges/corners (1..3 occupied out of 8) get bleached mineral abrasion
    let edgeWear = 0;
    if (occupiedNeighbors <= 2) {
      edgeWear = 0.14;
    } else if (occupiedNeighbors === 3) {
      edgeWear = 0.08;
    }

    // Concave inner creases/hole floors (6..7 occupied out of 8, or low y=1 floor joint) get damp grime
    let cavityDirt = 0;
    if (occupiedNeighbors >= 6) {
      cavityDirt = 0.24;
    } else if (occupiedNeighbors === 5) {
      cavityDirt = 0.13;
    }
    if (vy <= 1 && occupiedNeighbors >= 4) {
      cavityDirt = Math.max(cavityDirt, 0.20);
    }

    // Spatial color mottling
    const mottle = (hash3(vx, vy, vz, seed) - 0.5) * 0.11;
    const freshCutBoost = isCutInterior ? 0.06 : 0;

    const r = Math.max(0.45, Math.min(1.22, 1.0 + edgeWear * 1.05 - cavityDirt * 0.92 + mottle + freshCutBoost));
    const g = Math.max(0.44, Math.min(1.20, 1.0 + edgeWear * 1.00 - cavityDirt * 0.95 + mottle * 0.9 + freshCutBoost * 0.85));
    const b = Math.max(0.42, Math.min(1.18, 1.0 + edgeWear * 0.90 - cavityDirt * 1.02 + mottle * 0.8 + freshCutBoost * 0.70));
    return [r, g, b];
  }

  /**
   * 3D Voxel Greedy Meshing
   * Merges maximal coplanar adjacent rectangles sharing the same material ID across all 6 face directions.
   * Returns { geometry, rawQuads, mergedQuads, rawTriangles, mergedTriangles }
   */
  function greedyMeshVoxels(grid, nx, ny, nz, voxelSize, opts) {
    const options = opts || {};
    const originX = options.originX !== undefined ? options.originX : -(nx * voxelSize) * 0.5;
    const originY = options.originY !== undefined ? options.originY : 0;
    const originZ = options.originZ !== undefined ? options.originZ : -(nz * voxelSize) * 0.5;
    const uvScale = options.uvScale || 0.72;
    const seed = options.seed || 42;
    const cutMask = options.cutMask || null; // optional Uint8Array(nx*nz) marking newly cut columns

    function cellAt(x, y, z) {
      if (x < 0 || x >= nx || y < 0 || y >= ny || z < 0 || z >= nz) return 0;
      return grid[x + nx * (z + nz * y)];
    }

    let rawQuads = 0;
    let mergedQuads = 0;

    // Buckets per material ID (1..6) so BufferGeometry groups draw cleanly in few draw calls
    const buckets = {};
    function getBucket(matId) {
      if (!buckets[matId]) {
        buckets[matId] = { pos: [], norm: [], uv: [], col: [], idx: [], vertCount: 0 };
      }
      return buckets[matId];
    }

    function emitQuad(matId, cornersGrid, normal, uSpan, vSpan, u0, v0) {
      mergedQuads++;
      const b = getBucket(matId);
      const base = b.vertCount;

      for (let c = 0; c < 4; c++) {
        const gv = cornersGrid[c];
        const wx = originX + gv[0] * voxelSize;
        const wy = originY + gv[1] * voxelSize;
        const wz = originZ + gv[2] * voxelSize;

        // Slight micro-chamfer pull on outermost top brick corners for smoother silhouette shading
        let nxOut = normal[0];
        let nyOut = normal[1];
        let nzOut = normal[2];
        if (options.softBevelNormals) {
          const cx = gv[0] - nx * 0.5;
          const cz = gv[2] - nz * 0.5;
          const len = Math.hypot(cx, cz) || 1;
          nxOut += (cx / len) * 0.14;
          nyOut += (gv[1] >= ny ? 0.16 : -0.05);
          nzOut += (cz / len) * 0.14;
          const nLen = Math.hypot(nxOut, nyOut, nzOut) || 1;
          nxOut /= nLen;
          nyOut /= nLen;
          nzOut /= nLen;
        }

        b.pos.push(wx, wy, wz);
        b.norm.push(nxOut, nyOut, nzOut);

        let isCutCol = false;
        if (cutMask) {
          const tx = Math.min(nx - 1, Math.max(0, gv[0]));
          const tz = Math.min(nz - 1, Math.max(0, gv[2]));
          isCutCol = cutMask[tx + tz * nx] > 0;
        }
        const rgb = evalVertexWeathering(grid, nx, ny, nz, gv[0], gv[1], gv[2], seed, isCutCol);
        b.col.push(rgb[0], rgb[1], rgb[2]);
      }

      const uu0 = u0 * voxelSize * uvScale;
      const vv0 = v0 * voxelSize * uvScale;
      const uu1 = (u0 + uSpan) * voxelSize * uvScale;
      const vv1 = (v0 + vSpan) * voxelSize * uvScale;

      b.uv.push(
        uu0, vv0,
        uu0, vv1,
        uu1, vv1,
        uu1, vv0
      );

      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      b.vertCount += 4;
    }

    // Greedy 2D rectangle merge helper over a mask of size (dimU x dimV)
    function runSliceGreedy(dimU, dimV, mask, emitRect) {
      for (let v = 0; v < dimV; v++) {
        for (let u = 0; u < dimU; ) {
          const m = mask[u + v * dimU];
          if (m === 0) {
            u++;
            continue;
          }
          // Compute maximal width w
          let w = 1;
          while (u + w < dimU && mask[u + w + v * dimU] === m) {
            w++;
          }
          // Compute maximal height h
          let h = 1;
          outer: while (v + h < dimV) {
            for (let k = 0; k < w; k++) {
              if (mask[u + k + (v + h) * dimU] !== m) {
                break outer;
              }
            }
            h++;
          }
          emitRect(m, u, v, w, h);
          // Clear merged cells
          for (let dv = 0; dv < h; dv++) {
            const row = (v + dv) * dimU;
            for (let du = 0; du < w; du++) {
              mask[u + du + row] = 0;
            }
          }
          u += w;
        }
      }
    }

    // 1) +Y and -Y slices (U = X [0..nx), V = Z [0..nz))
    const maskXZ = new Int16Array(nx * nz);
    for (let y = 0; y < ny; y++) {
      // +Y face at plane y + 1
      maskXZ.fill(0);
      for (let z = 0; z < nz; z++) {
        for (let x = 0; x < nx; x++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x, y + 1, z) === 0) {
            maskXZ[x + z * nx] = m;
            rawQuads++;
          }
        }
      }
      const py = y + 1;
      runSliceGreedy(nx, nz, maskXZ, function (matId, x0, z0, w, h) {
        emitQuad(
          matId,
          [[x0, py, z0], [x0, py, z0 + h], [x0 + w, py, z0 + h], [x0 + w, py, z0]],
          [0, 1, 0], w, h, x0, z0
        );
      });

      // -Y face at plane y
      maskXZ.fill(0);
      for (let z = 0; z < nz; z++) {
        for (let x = 0; x < nx; x++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x, y - 1, z) === 0) {
            maskXZ[x + z * nx] = m;
            rawQuads++;
          }
        }
      }
      runSliceGreedy(nx, nz, maskXZ, function (matId, x0, z0, w, h) {
        emitQuad(
          matId,
          [[x0, y, z0], [x0 + w, y, z0], [x0 + w, y, z0 + h], [x0, y, z0 + h]],
          [0, -1, 0], w, h, x0, z0
        );
      });
    }

    // 2) +Z and -Z slices (U = X [0..nx), V = Y [0..ny))
    const maskXY = new Int16Array(nx * ny);
    for (let z = 0; z < nz; z++) {
      // +Z face at plane z + 1
      maskXY.fill(0);
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x, y, z + 1) === 0) {
            maskXY[x + y * nx] = m;
            rawQuads++;
          }
        }
      }
      const pz = z + 1;
      runSliceGreedy(nx, ny, maskXY, function (matId, x0, y0, w, h) {
        emitQuad(
          matId,
          [[x0, y0, pz], [x0 + w, y0, pz], [x0 + w, y0 + h, pz], [x0, y0 + h, pz]],
          [0, 0, 1], w, h, x0, y0
        );
      });

      // -Z face at plane z
      maskXY.fill(0);
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x, y, z - 1) === 0) {
            maskXY[x + y * nx] = m;
            rawQuads++;
          }
        }
      }
      runSliceGreedy(nx, ny, maskXY, function (matId, x0, y0, w, h) {
        emitQuad(
          matId,
          [[x0 + w, y0, z], [x0, y0, z], [x0, y0 + h, z], [x0 + w, y0 + h, z]],
          [0, 0, -1], w, h, x0, y0
        );
      });
    }

    // 3) +X and -X slices (U = Z [0..nz), V = Y [0..ny))
    const maskZY = new Int16Array(nz * ny);
    for (let x = 0; x < nx; x++) {
      // +X face at plane x + 1
      maskZY.fill(0);
      for (let y = 0; y < ny; y++) {
        for (let z = 0; z < nz; z++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x + 1, y, z) === 0) {
            maskZY[z + y * nz] = m;
            rawQuads++;
          }
        }
      }
      const px = x + 1;
      runSliceGreedy(nz, ny, maskZY, function (matId, z0, y0, w, h) {
        emitQuad(
          matId,
          [[px, y0, z0 + w], [px, y0, z0], [px, y0 + h, z0], [px, y0 + h, z0 + w]],
          [1, 0, 0], w, h, z0, y0
        );
      });

      // -X face at plane x
      maskZY.fill(0);
      for (let y = 0; y < ny; y++) {
        for (let z = 0; z < nz; z++) {
          const m = cellAt(x, y, z);
          if (m !== 0 && cellAt(x - 1, y, z) === 0) {
            maskZY[z + y * nz] = m;
            rawQuads++;
          }
        }
      }
      runSliceGreedy(nz, ny, maskZY, function (matId, z0, y0, w, h) {
        emitQuad(
          matId,
          [[x, y0, z0], [x, y0, z0 + w], [x, y0 + h, z0 + w], [x, y0 + h, z0]],
          [-1, 0, 0], w, h, z0, y0
        );
      });
    }

    // Assemble multi-group BufferGeometry
    const allPos = [];
    const allNorm = [];
    const allUv = [];
    const allCol = [];
    const allIdx = [];
    const geometry = new THREE.BufferGeometry();

    let vertOffset = 0;
    let indexOffset = 0;
    const matKeys = Object.keys(buckets).map(Number).sort(function (a, b) { return a - b; });

    for (let i = 0; i < matKeys.length; i++) {
      const mId = matKeys[i];
      const b = buckets[mId];
      for (let k = 0; k < b.pos.length; k++) allPos.push(b.pos[k]);
      for (let k = 0; k < b.norm.length; k++) allNorm.push(b.norm[k]);
      for (let k = 0; k < b.uv.length; k++) allUv.push(b.uv[k]);
      for (let k = 0; k < b.col.length; k++) allCol.push(b.col[k]);
      for (let k = 0; k < b.idx.length; k++) allIdx.push(b.idx[k] + vertOffset);

      geometry.addGroup(indexOffset, b.idx.length, mId - 1);
      vertOffset += b.vertCount;
      indexOffset += b.idx.length;
    }

    geometry.setAttribute('position', new THREE.Float32BufferAttribute(allPos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(allNorm, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(allUv, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(allCol, 3));
    geometry.setIndex(allIdx);
    geometry.computeBoundingSphere();

    return {
      geometry: geometry,
      rawQuads: rawQuads,
      mergedQuads: mergedQuads,
      rawTriangles: rawQuads * 2,
      mergedTriangles: mergedQuads * 2
    };
  }

  // Global stats ledger for inspection & trailing comment verification
  const GreedyStatsLedger = {
    roadRawQuads: 0,
    roadMergedQuads: 0,
    brickRawQuads: 0,
    brickMergedQuads: 0,
    recordRoad(res) {
      this.roadRawQuads += res.rawQuads;
      this.roadMergedQuads += res.mergedQuads;
    },
    recordBrick(res) {
      this.brickRawQuads += res.rawQuads;
      this.brickMergedQuads += res.mergedQuads;
    }
  };

  global.VoxelGreedy = {
    VOX_MAT: VOX_MAT,
    buildVoxelMaterialArray: buildVoxelMaterialArray,
    greedyMeshVoxels: greedyMeshVoxels,
    ledger: GreedyStatsLedger
  };
})(window);
