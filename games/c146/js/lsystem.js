/* ============================================================================
 * lsystem.js
 * Formal 3D L-System Plant Rewriting Engine (Lシステム植物法)
 * Rewrites formal production grammars for BOTH:
 *   1. World Tree Trunk & Canopy Branches (幹・枝) with directional & water-type
 *      rule variants, iterations 1..4, branching angle 22°..34°, decay 0.72.
 *   2. Underground Root Network (根) with bifurcating grammar, iterations 1..3,
 *      branching angle 28°, decay 0.76, supporting sequential base-to-tip
 *      growth animation along the generated branching hierarchy.
 * ============================================================================ */
(function (global) {
  'use strict';

  /**
   * Deterministic L-System string rewriter
   * @param {string} axiom - Starting symbol string
   * @param {Object.<string,string>} rules - Production rules mapping symbol -> replacement
   * @param {number} iterations - Number of rewriting passes
   * @returns {string} Expanded L-system command string
   */
  function rewriteLSystem(axiom, rules, iterations) {
    var current = axiom;
    for (var n = 0; n < iterations; n++) {
      var nextParts = [];
      for (var i = 0; i < current.length; i++) {
        var ch = current.charAt(i);
        nextParts.push(rules[ch] !== undefined ? rules[ch] : ch);
      }
      current = nextParts.join('');
    }
    return current;
  }

  /**
   * World Tree L-System Grammar Presets
   * Thickness decay rate per branching depth: 0.72
   */
  var TREE_GRAMMARS = {
    // Initial sprout / young sapling
    SAPLING: {
      id: 'SAPLING',
      axiom: 'FX',
      rules: {
        X: 'F/[+&XL]//[+&XL]//[+&XL]FX',
        F: 'FF'
      },
      angleDeg: 27,
      rollDeg: 120,
      radiusDecay: 0.72
    },
    // Left-sweeping golden canopy (Amber water primary / left-dominant roots)
    AMBER_LEFT: {
      id: 'AMBER_LEFT',
      axiom: 'FX',
      rules: {
        X: 'F[++&XLF]/[+&XLF]//[-^XL]F[+XL]',
        F: 'FF'
      },
      angleDeg: 29,
      rollDeg: 132,
      radiusDecay: 0.72
    },
    // Tall cloud-piercing spire (Azure water primary / central-deep roots)
    AZURE_SPIRE: {
      id: 'AZURE_SPIRE',
      axiom: 'FFX',
      rules: {
        X: 'F/[+&XL]//[+&XL]//[+&XL]FFXL',
        F: 'FF'
      },
      angleDeg: 22,
      rollDeg: 137.5,
      radiusDecay: 0.72
    },
    // Right-sweeping rosy blossom canopy (Berry water primary / right-dominant roots)
    BERRY_RIGHT: {
      id: 'BERRY_RIGHT',
      axiom: 'FX',
      rules: {
        X: 'F[--&XLF]/[-&XLF]//[+^XL]F[-XL]',
        F: 'FF'
      },
      angleDeg: 31,
      rollDeg: 128,
      radiusDecay: 0.72
    },
    // Wide balanced umbrella canopy (balanced left & right root spread)
    BALANCED_UMBRELLA: {
      id: 'BALANCED_UMBRELLA',
      axiom: 'FX',
      rules: {
        X: 'F/[++&XLF]//[++&XLF]//[++&XLF]L',
        F: 'FF'
      },
      angleDeg: 34,
      rollDeg: 120,
      radiusDecay: 0.72
    }
  };

  /**
   * Underground Root L-System Grammar
   * Axiom: 'R'
   * Rules: R -> G[+r][-r]GR, r -> G[+&g][-^g], g -> G, G -> GG
   * Branching angle: 28°, Thickness decay rate: 0.76
   */
  var ROOT_GRAMMAR = {
    id: 'ROOT_BIFURCATION',
    axiom: 'R',
    rules: {
      R: 'G[+r][-r]GR',
      r: 'G[+&g][-^g]',
      g: 'G',
      G: 'GG'
    },
    angleDeg: 28,
    rollDeg: 112,
    radiusDecay: 0.76
  };

  /**
   * Selects World Tree L-system grammar and parameters from absorbed water & root directionality
   */
  function selectTreeGrammarConfig(params) {
    var absorbedCount = params.absorbedCount || 0;
    var deepLake = !!params.deepLakeAbsorbed;
    var firstType = params.firstWaterType || 'AZURE';
    var leftRatio = params.leftRatio !== undefined ? params.leftRatio : 0.33;
    var rightRatio = params.rightRatio !== undefined ? params.rightRatio : 0.33;
    var centerRatio = params.centerRatio !== undefined ? params.centerRatio : 0.34;

    var grammar = TREE_GRAMMARS.SAPLING;
    if (absorbedCount >= 2 || deepLake) {
      if (leftRatio - rightRatio >= 0.16 || (firstType === 'AMBER' && leftRatio >= 0.38)) {
        grammar = TREE_GRAMMARS.AMBER_LEFT;
      } else if (rightRatio - leftRatio >= 0.16 || (firstType === 'BERRY' && rightRatio >= 0.38)) {
        grammar = TREE_GRAMMARS.BERRY_RIGHT;
      } else if (centerRatio >= 0.42 && firstType === 'AZURE') {
        grammar = TREE_GRAMMARS.AZURE_SPIRE;
      } else if (Math.abs(leftRatio - rightRatio) < 0.16 && (leftRatio + rightRatio) > 0.62) {
        grammar = TREE_GRAMMARS.BALANCED_UMBRELLA;
      } else if (firstType === 'AMBER') {
        grammar = TREE_GRAMMARS.AMBER_LEFT;
      } else if (firstType === 'BERRY') {
        grammar = TREE_GRAMMARS.BERRY_RIGHT;
      } else {
        grammar = TREE_GRAMMARS.AZURE_SPIRE;
      }
    }

    var iterations = 1;
    if (deepLake) {
      iterations = 4;
    } else if (absorbedCount >= 4) {
      iterations = 3;
    } else if (absorbedCount >= 2) {
      iterations = 3;
    } else if (absorbedCount >= 1) {
      iterations = 2;
    }

    // Smooth continuous lean bias from root balance (-1 left .. +1 right)
    var leanBias = (rightRatio - leftRatio) * 0.24;

    var stepLen = 0.62;
    if (iterations === 1) stepLen = 0.56;
    else if (iterations === 2) stepLen = 0.58;
    else if (iterations === 3) stepLen = 0.44 + absorbedCount * 0.045;
    else if (iterations === 4) stepLen = 0.46 + Math.min(3, Math.max(0, absorbedCount - 4)) * 0.025;

    var baseRadius = 0.24 + absorbedCount * 0.075 + (deepLake ? 0.26 : 0);

    return {
      grammar: grammar,
      iterations: iterations,
      stepLength: stepLen,
      baseRadius: baseRadius,
      leanBias: leanBias
    };
  }

  /**
   * Interprets a World Tree L-System string with a 3D Quaternion Turtle
   * Returns { branches: [...], foliageNodes: [...], maxHeight: number, expandedString: string }
   */
  function generateWorldTreeStructure(params) {
    var cfg = selectTreeGrammarConfig(params);
    var str = rewriteLSystem(cfg.grammar.axiom, cfg.grammar.rules, cfg.iterations);

    var angleRad = (cfg.grammar.angleDeg * Math.PI) / 180;
    var rollRad = (cfg.grammar.rollDeg * Math.PI) / 180;
    var decay = cfg.grammar.radiusDecay;

    var pos = new THREE.Vector3(0, 0.15, 0);
    var quat = new THREE.Quaternion();
    // Apply subtle trunk lean corresponding to left/right root balance
    var initLean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -cfg.leanBias * 0.35);
    quat.multiply(initLean);

    var stack = [];
    var depth = 0;
    var branches = [];
    var foliageNodes = [];
    var maxHeight = 0.8;

    var axisX = new THREE.Vector3(1, 0, 0);
    var axisY = new THREE.Vector3(0, 1, 0);
    var axisZ = new THREE.Vector3(0, 0, 1);
    var qRot = new THREE.Quaternion();

    // Coalesce consecutive colinear 'F' commands at the same depth to keep cylinder count crisp
    var runCount = 0;

    function flushRun() {
      if (runCount <= 0) return;
      var segLen = cfg.stepLength * runCount * Math.pow(0.89, depth);
      var dir = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
      // Gently curve branches upward/outward for warm picture-book silhouette
      if (depth >= 1) {
        dir.x += cfg.leanBias * 0.18;
        dir.y = Math.max(0.14, dir.y + 0.08);
        dir.normalize();
      }
      var end = pos.clone().addScaledVector(dir, segLen);
      var rBottom = Math.max(0.035, cfg.baseRadius * Math.pow(decay, depth));
      var rTop = Math.max(0.026, rBottom * Math.pow(decay, 0.65));

      branches.push({
        start: pos.clone(),
        end: end.clone(),
        rBottom: rBottom,
        rTop: rTop,
        depth: depth
      });

      if (end.y > maxHeight) maxHeight = end.y;
      pos.copy(end);
      runCount = 0;
    }

    for (var i = 0; i < str.length; i++) {
      var cmd = str.charAt(i);
      if (cmd === 'F') {
        runCount++;
        if (runCount >= 2) flushRun();
      } else {
        flushRun();
        if (cmd === '+') {
          qRot.setFromAxisAngle(axisZ, angleRad);
          quat.multiply(qRot);
        } else if (cmd === '-') {
          qRot.setFromAxisAngle(axisZ, -angleRad);
          quat.multiply(qRot);
        } else if (cmd === '&') {
          qRot.setFromAxisAngle(axisX, angleRad * 0.92);
          quat.multiply(qRot);
        } else if (cmd === '^') {
          qRot.setFromAxisAngle(axisX, -angleRad * 0.92);
          quat.multiply(qRot);
        } else if (cmd === '/') {
          qRot.setFromAxisAngle(axisY, rollRad);
          quat.multiply(qRot);
        } else if (cmd === '\\') {
          qRot.setFromAxisAngle(axisY, -rollRad);
          quat.multiply(qRot);
        } else if (cmd === '[') {
          stack.push({
            pos: pos.clone(),
            quat: quat.clone(),
            depth: depth
          });
          depth++;
          // Apply natural golden-angle 3D roll on branch push so canopy is volumetric 3D
          qRot.setFromAxisAngle(axisY, (branches.length * 2.39996) % (Math.PI * 2));
          quat.multiply(qRot);
        } else if (cmd === ']') {
          if (stack.length > 0) {
            var st = stack.pop();
            pos.copy(st.pos);
            quat.copy(st.quat);
            depth = st.depth;
          }
        } else if (cmd === 'L' || cmd === 'X') {
          if (depth >= 1 || cfg.iterations === 1) {
            foliageNodes.push({
              position: pos.clone(),
              quaternion: quat.clone(),
              depth: depth
            });
          }
        }
      }
    }
    flushRun();

    // Ensure initial sprout always has charming starter leaves at top
    if (foliageNodes.length === 0 && branches.length > 0) {
      var topB = branches[branches.length - 1];
      foliageNodes.push({
        position: topB.end.clone(),
        quaternion: new THREE.Quaternion(),
        depth: 1
      });
    }

    return {
      grammarId: cfg.grammar.id,
      iterations: cfg.iterations,
      expandedLength: str.length,
      branches: branches,
      foliageNodes: foliageNodes,
      maxHeight: maxHeight,
      baseRadius: cfg.baseRadius
    };
  }

  /**
   * Expands an underground Root L-System burst starting from an active tip toward a 3D drag direction.
   * Returns hierarchically linked segments (`parentId -> child`) so animation unfolds strictly
   * from parent segment to tip along the generated L-system branching structure!
   */
  function generateRootBurstSegments(options) {
    var startPos = options.startPos.clone();
    var targetDir = options.targetDir.clone().normalize();
    var baseRadius = options.baseRadius || 0.20;
    var baseOrder = options.baseOrder || 0;
    var iterations = options.iterations || 2;
    var stepLength = options.stepLength || 0.52;
    var collideBoulderFn = options.collideBoulderFn || null;
    var parentSegId = options.parentSegId !== undefined ? options.parentSegId : -1;
    var nextIdBase = options.nextIdBase || 1;

    var lsysStr = rewriteLSystem(ROOT_GRAMMAR.axiom, ROOT_GRAMMAR.rules, iterations);
    var angleRad = (ROOT_GRAMMAR.angleDeg * Math.PI) / 180;
    var decay = ROOT_GRAMMAR.radiusDecay;

    // Align initial turtle -Y / +Y down-axis with user's 3D targetDir
    var upVec = new THREE.Vector3(0, 1, 0);
    var quat = new THREE.Quaternion().setFromUnitVectors(upVec, targetDir);

    var pos = startPos.clone();
    var order = baseOrder;
    var currentParentId = parentSegId;
    var stack = [];
    var segments = [];
    var idCounter = nextIdBase;
    var mainSpineLastSeg = null;

    var axisZ = new THREE.Vector3(0, 0, 1);
    var axisX = new THREE.Vector3(1, 0, 0);
    var axisY = new THREE.Vector3(0, 1, 0);
    var qRot = new THREE.Quaternion();

    for (var i = 0; i < lsysStr.length; i++) {
      var ch = lsysStr.charAt(i);
      if (ch === 'G') {
        var isMainLeader = (stack.length === 0);
        // Primary leader gently tracks user drag direction; lateral L-system rootlets branch freely in 3D
        var dir = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();
        if (isMainLeader) {
          dir.lerp(targetDir, 0.55).normalize();
        }
        var len = isMainLeader ? stepLength : stepLength * 0.62;
        var proposedEnd = pos.clone().addScaledVector(dir, len);

        // Keep lateral rootlets comfortably inside the 3D diorama Z depth [-2.8, +2.4]
        proposedEnd.z = Math.max(-2.6, Math.min(2.2, proposedEnd.z));
        if (proposedEnd.y > -0.15 && !options.allowAboveGround) {
          proposedEnd.y = -0.15;
        }
        if (proposedEnd.y < -27.2) {
          proposedEnd.y = -27.2;
        }

        var bouncedBoulder = null;
        if (collideBoulderFn) {
          var adjusted = collideBoulderFn(pos, proposedEnd, baseRadius * Math.pow(decay, order));
          if (adjusted) {
            proposedEnd.copy(adjusted.point);
            bouncedBoulder = adjusted.boulder || null;
            // Re-align turtle heading with tangential slide direction around the boulder
            var slideDir = proposedEnd.clone().sub(pos);
            if (slideDir.lengthSq() > 0.0004) {
              slideDir.normalize();
              quat.setFromUnitVectors(upVec, slideDir);
            }
          }
        }

        var actualLen = proposedEnd.distanceTo(pos);
        if (actualLen > 0.05) {
          var segId = idCounter++;
          var rBot = Math.max(0.048, baseRadius * Math.pow(decay, Math.min(5, order)));
          var rTop = Math.max(0.038, rBot * (isMainLeader ? 0.94 : decay));
          var seg = {
            id: segId,
            parentId: currentParentId,
            start: pos.clone(),
            end: proposedEnd.clone(),
            rBottom: rBot,
            rTop: rTop,
            order: order,
            isMainLeader: isMainLeader,
            growth: 0.0, // Animates 0 -> 1 sequentially after parent reaches 1.0!
            bouncedBoulder: bouncedBoulder
          };
          segments.push(seg);
          currentParentId = segId;
          pos.copy(proposedEnd);
          if (isMainLeader) {
            mainSpineLastSeg = seg;
          }
        }
      } else if (ch === '+') {
        qRot.setFromAxisAngle(axisZ, angleRad);
        quat.multiply(qRot);
      } else if (ch === '-') {
        qRot.setFromAxisAngle(axisZ, -angleRad);
        quat.multiply(qRot);
      } else if (ch === '&') {
        qRot.setFromAxisAngle(axisX, angleRad * 0.85);
        quat.multiply(qRot);
      } else if (ch === '^') {
        qRot.setFromAxisAngle(axisX, -angleRad * 0.85);
        quat.multiply(qRot);
      } else if (ch === '[') {
        stack.push({
          pos: pos.clone(),
          quat: quat.clone(),
          order: order,
          parentId: currentParentId
        });
        order++;
        qRot.setFromAxisAngle(axisY, (idCounter * 1.95) % (Math.PI * 2));
        quat.multiply(qRot);
      } else if (ch === ']') {
        if (stack.length > 0) {
          var st = stack.pop();
          pos.copy(st.pos);
          quat.copy(st.quat);
          order = st.order;
          currentParentId = st.parentId;
        }
      }
    }

    return {
      segments: segments,
      mainEndSegment: mainSpineLastSeg,
      nextIdCounter: idCounter
    };
  }

  global.LSystemPlant = {
    rewrite: rewriteLSystem,
    TREE_GRAMMARS: TREE_GRAMMARS,
    ROOT_GRAMMAR: ROOT_GRAMMAR,
    generateWorldTree: generateWorldTreeStructure,
    generateRootBurst: generateRootBurstSegments
  };
})(window);
