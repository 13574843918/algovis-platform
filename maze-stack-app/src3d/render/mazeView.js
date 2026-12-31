/**
 * 迷宫本体：实例化地板 + 实例化墙体 + 起终点光柱。
 *
 * 实现要点（踩过坑，记录一下）：
 *  - 该构建下 `positionLocal` 取不到插值结果（恒为常量），因此所有「格内局部坐标」
 *    都由 `positionWorld` 反推：格心在整数点，fract(p + 0.5) 即格内 0..1 参数；
 *  - 逐格状态色走「实例属性 aState + TSL attribute()」，地板整体 1 个 draw call，
 *    颜色每帧由 JS 侧插值后写回 buffer（needsUpdate）；
 *  - 墙体材质发光边缘是纯 TSL 程序化生成，无贴图。
 */

import * as THREE from 'three/webgpu';
import { abs, attribute, color, float, fract, length, max, min, positionWorld, sin, smoothstep, time, vec3 } from 'three/tsl';

/** 状态 → 线性空间颜色（可大于 1，超出部分由辉光接管） */
const C = {
  idle:      [0.040, 0.070, 0.150],
  wallFloor: [0.018, 0.026, 0.050],
  dead:      [0.520, 0.250, 0.055],
  stack:     [0.090, 0.400, 0.720],
  top:       [0.450, 0.980, 1.280],
  final:     [0.340, 0.920, 1.250],
  start:     [0.130, 0.760, 0.420],
  end:       [0.980, 0.220, 0.360],
};

export class MazeView {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.size = 0;
    this.floor = null;
    this._wall = null;
    this._floorGeo = null;
    this._wallGeo = null;
    this._current = null;
    this._target = null;
    this._hasState = false;

    // ---- 地板材质：格内中心暗、边缘亮；逐格状态色来自实例属性 aState ----
    const localXZ = fract(positionWorld.xz.add(0.5)).sub(0.5);
    const e = max(abs(localXZ.x), abs(localXZ.y));
    const edge = smoothstep(0.30, 0.5, e);
    const g = float(0.44).add(edge.mul(0.90));
    const aState = attribute('aState', 'vec3');

    // 自中心向外扩散的行进光波（地板与墙体共用同一相位，形成整体「能量场」）
    const useWave = !new URLSearchParams(location.search).has('nowave');
    let floorColor = vec3(g, g, g).mul(aState);
    if (useWave) {
      const wavePhase = length(positionWorld.xz).mul(1.05).sub(time.mul(1.9));
      const floorWave = smoothstep(0.93, 1.0, sin(wavePhase));
      floorColor = floorColor.add(vec3(0.08, 0.45, 0.78).mul(floorWave).mul(0.55));
    }
    this.floorMat = new THREE.MeshBasicNodeMaterial();
    this.floorMat.colorNode = floorColor;

    // ---- 墙体材质：棱边发光（世界坐标反推格内坐标 + 高度）----
    this.wallMat = new THREE.MeshStandardNodeMaterial({
      color: 0x121d33, roughness: 0.42, metalness: 0.55,
    });
    const wPos = positionWorld;
    const cellXZ = fract(wPos.xz.add(0.5)).sub(0.5).abs();
    const dx = float(0.5).sub(cellXZ.x);
    const dz = float(0.5).sub(cellXZ.y);
    const dy = float(0.625).sub(abs(wPos.y.sub(0.625)));
    // 「到最近棱的距离」= 三个面距离里第二小的那个（最小的是 0，代表正贴着某个面）
    const edgeDist = min(max(dx, dy), min(max(dx, dz), max(dy, dz)));
    const edgeLine = float(1).sub(smoothstep(float(0.0), float(0.05), edgeDist));
    const topGlow = smoothstep(1.02, 1.25, wPos.y);
    // 与地板同相位的行进光波，扫过墙体时整面墙泛青光
    let wallEmissive = color(0x38bdf8).mul(edgeLine).mul(0.85)
      .add(color(0x8b5cf6).mul(topGlow).mul(0.16));
    if (useWave) {
      const wallWave = smoothstep(0.94, 1.0, sin(length(wPos.xz).mul(1.05).sub(time.mul(1.9))));
      wallEmissive = wallEmissive.add(color(0x38bdf8).mul(wallWave).mul(0.42));
    }
    this.wallMat.emissiveNode = wallEmissive;

    // ---- 网格地面（TSL 程序化线条，落在格子边界上，远处由雾衰减）----
    this.groundMat = new THREE.MeshBasicNodeMaterial();
    const u = fract(positionWorld.xz.sub(0.5));
    const tMin = min(min(u.x, float(1).sub(u.x)), min(u.y, float(1).sub(u.y)));
    const gline = float(1).sub(smoothstep(float(0.0), float(0.045), tMin));
    this.groundMat.colorNode = vec3(0.05, 0.17, 0.28).mul(gline).mul(0.8);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.groundMat);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.03;
    this.group.add(this.ground);

    // ---- 起终点光柱 ----
    const pulse = sin(time.mul(2.1)).mul(0.22).add(0.78);
    this.startBeam = this._makeBeam(vec3(0.16, 1.25, 0.62), pulse);
    this.endBeam = this._makeBeam(vec3(1.35, 0.22, 0.45), pulse);
  }

  _makeBeam(colorNode, pulseNode) {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.50, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    mat.colorNode = colorNode.mul(pulseNode);

    const g = new THREE.Group();
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 5.2, 22, 1, true), mat);
    beam.position.y = 2.6;
    g.add(beam);

    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.60, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    ringMat.colorNode = colorNode.mul(pulseNode).mul(0.9);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.52, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.055;
    g.add(ring);
    return g;
  }

  /** 重建迷宫（尺寸变化时调用） */
  build(maze) {
    this.dispose();
    this.maze = maze;
    const n = maze.size;
    this.size = n;
    const half = (n - 1) / 2;
    const count = n * n;
    const m = new THREE.Matrix4();

    // ---- 地板：全部格子，1 个 draw call ----
    this._floorGeo = new THREE.BoxGeometry(0.94, 0.05, 0.94);
    this.floor = new THREE.InstancedMesh(this._floorGeo, this.floorMat, count);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        m.makeTranslation(c - half, 0.0, r - half);
        this.floor.setMatrixAt(r * n + c, m);
      }
    }
    this.floor.instanceMatrix.needsUpdate = true;

    this._current = new Float32Array(count * 3);
    this._target = new Float32Array(count * 3);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const col = maze.grid[r][c] === 1 ? C.wallFloor : C.idle;
        const i = (r * n + c) * 3;
        this._current[i] = col[0]; this._current[i + 1] = col[1]; this._current[i + 2] = col[2];
      }
    }
    this._target.set(this._current);
    this.colorAttr = new THREE.InstancedBufferAttribute(this._current, 3);
    this.colorAttr.setUsage(THREE.DynamicDrawUsage);
    this._floorGeo.setAttribute('aState', this.colorAttr);
    this.group.add(this.floor);

    // ---- 墙体 ----
    const walls = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (maze.grid[r][c] === 1) walls.push([r, c]);
    this._wallGeo = new THREE.BoxGeometry(1, 1.25, 1);
    this._wall = new THREE.InstancedMesh(this._wallGeo, this.wallMat, walls.length);
    walls.forEach(([r, c], k) => {
      m.makeTranslation(c - half, 0.625, r - half);
      this._wall.setMatrixAt(k, m);
    });
    this._wall.instanceMatrix.needsUpdate = true;
    this.group.add(this._wall);

    // ---- 起终点 ----
    this.startBeam.position.set(maze.start[1] - half, 0, maze.start[0] - half);
    this.endBeam.position.set(maze.end[1] - half, 0, maze.end[0] - half);
    this.group.add(this.startBeam, this.endBeam);

    // ---- 网格地面 ----
    const span = n * 3;
    this.ground.scale.set(span, span, 1);
    this.ground.position.y = -0.03;

    this._half = half;
    this._hasState = false;
  }

  /** 把格子状态写入目标颜色缓冲（实际颜色在 update 里平滑过渡） */
  setState(state) {
    if (!this.floor || !this.maze) return;
    const n = this.size;
    const grid = this.maze.grid;
    const { start, end } = this.maze;

    const stackDepth = new Map();
    state.stack.forEach(([r, c], i) => stackDepth.set(r + ',' + c, i));
    const len = state.stack.length;
    const pathKeys = state.path ? new Set(state.path.map(([r, c]) => r + ',' + c)) : null;

    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const i = (r * n + c) * 3;
        let col = grid[r][c] === 1 ? C.wallFloor : C.idle;
        const key = r + ',' + c;

        if (grid[r][c] === 0) {
          if (r === start[0] && c === start[1]) {
            col = C.start;
          } else if (r === end[0] && c === end[1]) {
            col = C.end;
          } else if (pathKeys && pathKeys.has(key)) {
            col = C.final;
          } else if (stackDepth.has(key)) {
            col = stackDepth.get(key) === len - 1 ? C.top : C.stack;
          } else if (state.dead.has(key)) {
            col = C.dead;
          }
        }
        this._target[i] = col[0]; this._target[i + 1] = col[1]; this._target[i + 2] = col[2];
      }
    }
    this._hasState = true;
  }

  /** 颜色平滑过渡（逐帧） */
  update(dt) {
    if (!this.floor || !this._hasState) return;
    const k = 1 - Math.exp(-dt * 11);
    const cur = this._current;
    const tgt = this._target;
    let dirty = false;
    for (let i = 0; i < cur.length; i++) {
      const d = tgt[i] - cur[i];
      if (Math.abs(d) > 0.002) {
        cur[i] += d * k;
        dirty = true;
      } else if (cur[i] !== tgt[i]) {
        cur[i] = tgt[i];
        dirty = true;
      }
    }
    if (dirty) this.colorAttr.needsUpdate = true;
  }

  /** 起点 / 终点标签的世界坐标 */
  labelPositions() {
    if (!this.maze) return null;
    const half = this._half;
    const { start, end } = this.maze;
    return {
      start: new THREE.Vector3(start[1] - half, 5.9, start[0] - half),
      end: new THREE.Vector3(end[1] - half, 5.9, end[0] - half),
    };
  }

  dispose() {
    if (this.floor) { this.group.remove(this.floor); this.floor = null; }
    if (this._wall) { this.group.remove(this._wall); this._wall.dispose?.(); this._wall = null; }
    this._floorGeo?.dispose?.();
    this._wallGeo?.dispose?.();
    this.colorAttr = null;
  }
}
