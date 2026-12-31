/**
 * 迷宫本体「星图工作台」：
 *   圆形悬浮平台 + 逐格石板地面 + 白顶蓝边墙体 + 绿色起点法阵 + 金色旋涡终点。
 *
 * 实现要点：
 *  - 地板/墙体全部实例化（各 1 个 draw call），逐格状态走自定义实例属性 aState + TSL attribute()；
 *  - 墙体「白顶盖 + 深蓝主体 + 棱边发光」三层叠加：顶盖受光、主体压暗、棱边靠
 *    「格内坐标到三个面的距离取第二小」判定，形成连续发光的网格棱线；
 *  - 起点/终点用 uv 空间做径向图案（圆环脉冲 / 双旋臂星系），不依赖 positionLocal；
 *  - 平台环纹用世界坐标半径做，靠 normalWorld.y 只让顶面出现。
 */

import * as THREE from 'three/webgpu';
import {
  abs, attribute, atan, float, fract, length, max, min, mix, mx_noise_float,
  normalWorld, positionWorld, sin, smoothstep, time, uniform, uv, vec3,
} from 'three/tsl';
import { makeGlowTexture } from './glow.js';

/** 状态 → 基础色（线性空间） */
const C = {
  idle:      [0.028, 0.052, 0.100],
  wallFloor: [0.014, 0.022, 0.045],
  dead:      [0.360, 0.165, 0.045],
  stack:     [0.055, 0.235, 0.430],
  top:       [0.320, 0.800, 1.050],
  final:     [0.230, 0.740, 0.980],
  start:     [0.050, 0.420, 0.240],
  end:       [0.520, 0.300, 0.050],
};

const CYAN = vec3(0.20, 0.78, 1.15);
const WHITE = vec3(0.80, 0.90, 1.00);

export class MazeView {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.size = 0;
    this.radius = 10;
    this._current = null;
    this._target = null;
    this._hasState = false;

    // ---- 地板材质：逐格状态色 + 嵌缝微光 ----
    const localXZ = fract(positionWorld.xz.add(0.5)).sub(0.5);
    const e = max(abs(localXZ.x), abs(localXZ.y));
    const glow = smoothstep(0.30, 0.5, e);          // 格内 0（中心）→1（边缘）
    const aState = attribute('aState', 'vec3');
    const stone = mx_noise_float(positionWorld.mul(3.1)).mul(0.05).add(0.95);

    this.floorMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.84, metalness: 0.10 });
    this.floorMat.colorNode = aState.mul(stone);
    this.floorMat.emissiveNode = aState.mul(glow.mul(1.25).add(0.16));

    // ---- 墙体主体：深蓝金属 + 棱边发光 ----
    // 格内局部坐标（由世界坐标反推，该构建下 positionLocal 取不到插值）
    const lx = fract(positionWorld.x.add(0.5)).sub(0.5);
    const lz = fract(positionWorld.z.add(0.5)).sub(0.5);
    const ly = positionWorld.y.sub(0.5);
    const d1 = float(0.48).sub(abs(lx));
    const d2 = float(0.50).sub(abs(ly));
    const d3 = float(0.48).sub(abs(lz));
    const dMin = min(min(d1, d2), d3);
    const dMax = max(max(d1, d2), d3);
    const dMid = d1.add(d2).add(d3).sub(dMin).sub(dMax);   // 到最近棱的距离
    const edge = smoothstep(0.070, 0.0, dMid);

    this.wallMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.56, metalness: 0.28 });
    const wn = mx_noise_float(positionWorld.mul(2.4)).mul(0.06).add(0.94);
    const ly01 = positionWorld.y;                       // 墙身自下而上 0→1
    this.wallMat.colorNode = mix(vec3(0.016, 0.034, 0.078), vec3(0.14, 0.36, 0.64), edge).mul(wn);
    this.wallMat.emissiveNode = CYAN.mul(edge.mul(1.75).add(ly01.mul(0.20)))
      .add(vec3(0.03, 0.10, 0.20).mul(ly01.mul(0.55)));

    // ---- 墙体顶盖：受光白面 ----
    this.capMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.46, metalness: 0.16 });
    const cn = mx_noise_float(positionWorld.mul(4.5)).mul(0.07).add(0.93);
    this.capMat.colorNode = WHITE.mul(cn);
    this.capMat.emissiveNode = vec3(0.26, 0.56, 0.96).mul(0.34);

    // ---- 平台顶面：同心环纹 + 外圈刻度 ----
    const rr = length(positionWorld.xz);
    const uR = (this._uR = uniform(10));
    const band = fract(rr.mul(0.62));
    const lineA = max(smoothstep(0.055, 0.0, band), smoothstep(0.945, 1.0, band));
    const topFace = smoothstep(0.60, 0.95, normalWorld.y);
    const ang = atan(positionWorld.z, positionWorld.x);
    const tick = smoothstep(0.93, 1.0, sin(ang.mul(36.0)).mul(0.5).add(0.5))
      .mul(smoothstep(0.80, 0.86, rr.div(uR)));

    this.baseMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.50, metalness: 0.72 });
    this.baseMat.colorNode = vec3(0.022, 0.036, 0.070).add(mx_noise_float(positionWorld.mul(1.6)).mul(0.012));
    this.baseMat.emissiveNode = vec3(0.16, 0.62, 0.95).mul(
      topFace.mul(lineA.mul(0.34).add(tick.mul(0.34))).add(0.012),
    );

    // ---- 起点 / 终点 标记 ----
    this._glowTex = makeGlowTexture();
    this.startDisc = this._makeStartDisc();
    this.endDisc = this._makeEndDisc();
    // 柔光精灵：地面光晕 + 竖直光柱（始终朝向相机，不会被墙挡住轮廓）
    this.startHalo = this._makeGlow(0x3dffa8, 3.0, 3.0);
    this.endHalo = this._makeGlow(0xffc24a, 3.0, 3.0);
    this.startCol = this._makeGlow(0x35e89a, 1.25, 3.6);
    this.endCol = this._makeGlow(0xffb84a, 1.45, 4.2);
    this._t = 0;
  }

  /** 起点：绿色法阵（径向柔光 + 常亮环 + 外扩脉冲环） */
  _makeStartDisc() {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const base = smoothstep(1.0, 0.10, r).pow(1.6);
    const ring = smoothstep(0.055, 0.0, abs(r.sub(0.60)));
    const ph = fract(time.mul(0.40));
    const wave = smoothstep(0.10, 0.0, abs(r.sub(ph))).mul(float(1).sub(ph));
    mat.colorNode = vec3(0.24, 1.45, 0.74).mul(base.mul(0.72).add(ring.mul(1.60)).add(wave.mul(1.05)));

    const geo = new THREE.CircleGeometry(1.05, 56);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.045;
    this.group.add(m);
    return m;
  }

  /** 终点：金色双旋臂星系 */
  _makeEndDisc() {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const ang = atan(p.y, p.x);
    const spin = time.mul(0.75);
    const spiral = sin(ang.mul(2.0).sub(r.mul(9.5)).add(spin));
    const arms = smoothstep(0.05, 0.85, spiral).mul(smoothstep(1.0, 0.10, r));
    const core = smoothstep(0.26, 0.0, r);
    const halo = smoothstep(1.0, 0.0, r).pow(3.0);
    mat.colorNode = vec3(2.35, 1.42, 0.50).mul(arms.mul(1.70).add(core.mul(2.10)))
      .add(vec3(0.85, 0.48, 0.14).mul(halo.mul(0.55)));

    const geo = new THREE.CircleGeometry(1.35, 72);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.055;
    this.group.add(m);
    return m;
  }

  /** 柔光精灵（径向渐变贴图 + 加色混合） */
  _makeGlow(color, sx, sy) {
    const mat = new THREE.SpriteMaterial({
      map: this._glowTex, color, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(sx, sy, 1);
    this.group.add(sp);
    return sp;
  }

  /** 重建迷宫 */
  build(maze) {
    this.dispose();
    this.maze = maze;
    const n = maze.size;
    this.size = n;
    const half = (n - 1) / 2;
    const count = n * n;
    const m = new THREE.Matrix4();

    // ---- 圆形平台 ----
    const R = (this.radius = n * 0.66 + 1.3);
    this._uR.value = R;

    this._plateGeo = new THREE.CylinderGeometry(R, R * 0.965, 0.62, 128, 1);
    this._plate = new THREE.Mesh(this._plateGeo, this.baseMat);
    this._plate.position.y = -0.31;
    this._plate.receiveShadow = true;
    this.group.add(this._plate);

    // 平台下的倒锥（悬浮感）
    const coneMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.3, flatShading: true });
    coneMat.colorNode = vec3(0.016, 0.024, 0.048);
    this._coneGeo = new THREE.ConeGeometry(R * 0.80, R * 0.55, 64, 1);
    this._cone = new THREE.Mesh(this._coneGeo, coneMat);
    this._cone.rotation.x = Math.PI;
    this._cone.position.y = -0.62 - R * 0.275;
    this.group.add(this._cone);

    // 平台边缘发光环
    const rimMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    rimMat.colorNode = vec3(0.30, 1.00, 1.55);
    this._rimGeo = new THREE.TorusGeometry(R, 0.045, 8, 200);
    this._rim = new THREE.Mesh(this._rimGeo, rimMat);
    this._rim.rotation.x = Math.PI / 2;
    this._rim.position.y = 0.01;
    this.group.add(this._rim);

    const rim2Mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    rim2Mat.colorNode = vec3(0.22, 0.80, 1.30);
    this._rim2Geo = new THREE.TorusGeometry(R * 0.93, 0.022, 6, 180);
    this._rim2 = new THREE.Mesh(this._rim2Geo, rim2Mat);
    this._rim2.rotation.x = Math.PI / 2;
    this._rim2.position.y = 0.012;
    this.group.add(this._rim2);

    // ---- 地板：全部格子，1 个 draw call ----
    this._floorGeo = new THREE.BoxGeometry(0.90, 0.07, 0.90);
    this.floor = new THREE.InstancedMesh(this._floorGeo, this.floorMat, count);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        m.makeTranslation(c - half, -0.015, r - half);
        this.floor.setMatrixAt(r * n + c, m);
      }
    }
    this.floor.instanceMatrix.needsUpdate = true;
    this.floor.receiveShadow = true;
    this.floor.castShadow = false;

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

    // ---- 墙体：主体 + 白顶盖 ----
    const walls = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (maze.grid[r][c] === 1) walls.push([r, c]);
    this._wallGeo = new THREE.BoxGeometry(0.96, 1.00, 0.96);
    this._capGeo = new THREE.BoxGeometry(1.06, 0.11, 1.06);

    this._wall = new THREE.InstancedMesh(this._wallGeo, this.wallMat, walls.length);
    this._cap = new THREE.InstancedMesh(this._capGeo, this.capMat, walls.length);
    walls.forEach(([r, c], k) => {
      m.makeTranslation(c - half, 0.50, r - half);
      this._wall.setMatrixAt(k, m);
      m.makeTranslation(c - half, 1.055, r - half);
      this._cap.setMatrixAt(k, m);
    });
    this._wall.instanceMatrix.needsUpdate = true;
    this._cap.instanceMatrix.needsUpdate = true;
    this._wall.castShadow = true; this._wall.receiveShadow = true;
    this._cap.castShadow = true; this._cap.receiveShadow = true;
    this.group.add(this._wall, this._cap);

    // ---- 起终点 ----
    const sx = maze.start[1] - half, sz = maze.start[0] - half;
    const ex = maze.end[1] - half, ez = maze.end[0] - half;
    this.startDisc.position.set(sx, 0.045, sz);
    this.endDisc.position.set(ex, 0.055, ez);
    this.startHalo.position.set(sx, 0.16, sz);
    this.endHalo.position.set(ex, 0.18, ez);
    this.startCol.position.set(sx, 1.55, sz);
    this.endCol.position.set(ex, 1.8, ez);

    this._half = half;
    this._hasState = false;
  }

  /** 写入目标状态（颜色在 update 中平滑过渡） */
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
          if (r === start[0] && c === start[1]) col = C.start;
          else if (r === end[0] && c === end[1]) col = C.end;
          else if (pathKeys && pathKeys.has(key)) col = C.final;
          else if (stackDepth.has(key)) col = stackDepth.get(key) === len - 1 ? C.top : C.stack;
          else if (state.dead.has(key)) col = C.dead;
        }
        this._target[i] = col[0]; this._target[i + 1] = col[1]; this._target[i + 2] = col[2];
      }
    }
    this._hasState = true;
  }

  /** 逐帧颜色平滑 + 起终点光晕呼吸 */
  update(dt) {
    this._t += dt;
    const p = Math.sin(this._t * 2.1) * 0.5 + 0.5;
    if (this.startHalo) {
      this.startHalo.material.opacity = 0.50 + p * 0.26;
      this.endHalo.material.opacity = 0.42 + (1 - p) * 0.24;
      const s = 1 + p * 0.06;
      this.startCol.scale.set(1.25 * s, 3.6, 1);
      this.endCol.scale.set(1.45 * s, 4.2, 1);
    }
    if (!this.floor || !this._hasState) return;
    const k = 1 - Math.exp(-dt * 11);
    const cur = this._current, tgt = this._target;
    let dirty = false;
    for (let i = 0; i < cur.length; i++) {
      const d = tgt[i] - cur[i];
      if (Math.abs(d) > 0.002) { cur[i] += d * k; dirty = true; }
      else if (cur[i] !== tgt[i]) { cur[i] = tgt[i]; dirty = true; }
    }
    if (dirty) this.colorAttr.needsUpdate = true;
  }

  labelPositions() {
    if (!this.maze) return null;
    const half = this._half;
    const { start, end } = this.maze;
    return {
      start: new THREE.Vector3(start[1] - half, 2.55, start[0] - half),
      end: new THREE.Vector3(end[1] - half, 2.95, end[0] - half),
    };
  }

  dispose() {
    const kill = (o) => { if (o) { this.group.remove(o); o.geometry?.dispose?.(); } };
    kill(this.floor); this.floor = null;
    kill(this._wall); this._wall = null;
    kill(this._cap); this._cap = null;
    kill(this._plate); this._plate = null;
    kill(this._cone); this._cone = null;
    kill(this._rim); this._rim = null;
    kill(this._rim2); this._rim2 = null;
    this.colorAttr = null;
  }
}
