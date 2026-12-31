/**
 * 迷宫本体 v4「星图工作台」——按参考图重新设计。
 *
 * 结构（自下而上）：
 *   圆形悬浮平台 → 深色六边形甲板地面 → 浅灰蓝金属墙板（顶盖下光带 + 墙脚光带 + 拼缝）
 *   → 白色倒角顶盖 → 起终点法阵 → 地面发光路径带。
 *
 * 实现要点：
 *  - 地板 / 墙体 / 顶盖全部实例化，逐格状态走自定义实例属性 aState + TSL attribute()；
 *  - 墙体「棱线」用「格内坐标到三个面的距离取第二小」判定（positionLocal 在该构建取不到插值）；
 *  - 墙体横向光带用 positionWorld.y 判定，只出现在侧面（normalWorld.y ≈ 0）；
 *  - 地面六边形纹用格内坐标做六边形距离场，保证每格一个；
 *  - 路径带是一条带 aAlong / aSide 属性的三角带，靠 TSL 做流动脉冲。
 */

import * as THREE from 'three/webgpu';
import {
  abs, atan, attribute, dot, float, fract, length, max, min, mix, mx_noise_float,
  normalView, normalWorld, normalize, positionView, positionWorld, pow, sin, smoothstep,
  time, uniform, uv, vec3,
} from 'three/tsl';
import { makeGlowTexture } from './glow.js';

/** 墙体尺寸 */
const WALL_H = 0.86;          // 墙身高度
const WALL_T = 0.38;          // 墙体厚度（参考图：薄墙板，通道约为墙厚的 2 倍以上）
const CAP_H = 0.10;           // 顶盖厚度
const CAP_Y = WALL_H + CAP_H * 0.5;

/** 地面状态色（线性空间） */
const C = {
  idle:      [0.155, 0.235, 0.375],
  wallFloor: [0.072, 0.105, 0.165],
  dead:      [0.250, 0.108, 0.024],
  stack:     [0.016, 0.078, 0.170],
  top:       [0.085, 0.290, 0.520],
  final:     [0.030, 0.135, 0.235],
  start:     [0.038, 0.290, 0.155],
  end:       [0.330, 0.190, 0.038],
};

const CYAN = vec3(0.16, 0.70, 1.30);
const CYAN_HOT = vec3(0.55, 1.10, 1.85);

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
    this._sig = '';
    this._t = 0;

    /* ---------------- 地面材质 ---------------- */
    const flx = fract(positionWorld.x.add(0.5)).sub(0.5);
    const flz = fract(positionWorld.z.add(0.5)).sub(0.5);
    const fex = abs(flx), fez = abs(flz);
    const fEdge = max(fex, fez);
    const seam = smoothstep(0.45, 0.50, fEdge);                 // 格缝
    // 每格一个尖顶六边形
    const hex = max(fez, fex.mul(0.866).add(fez.mul(0.5))).sub(0.415);
    const hexLine = smoothstep(0.020, 0.0, abs(hex));
    const aState = attribute('aState', 'vec3');
    // 靠墙渗光：aWall = [E, W, N, S] 四个方向是否贴墙
    const aWall = attribute('aWall', 'vec4');
    // 逐方向的「到该侧格边的距离」，只让贴墙的那一侧发光
    const dE = float(0.5).sub(flx);      // 东（+x）
    const dW = float(0.5).add(flx);      // 西（-x）
    const dN = float(0.5).add(flz);      // 北（-z）
    const dS = float(0.5).sub(flz);      // 南（+z）
    const spill = smoothstep(0.13, 0.0, dE).mul(aWall.x)
      .add(smoothstep(0.13, 0.0, dW).mul(aWall.y))
      .add(smoothstep(0.13, 0.0, dN).mul(aWall.z))
      .add(smoothstep(0.13, 0.0, dS).mul(aWall.w)).pow(1.15);
    const grain = mx_noise_float(positionWorld.mul(2.6)).mul(0.05).add(0.95);
    // 流光：一条斜向亮带缓慢扫过整座迷宫（墙身 / 顶盖 / 地面共用同一条带）
    const sweepPhase = positionWorld.x.mul(0.30).add(positionWorld.z.mul(0.22)).sub(time.mul(0.42));
    const sweep = smoothstep(0.085, 0.0, abs(fract(sweepPhase).sub(0.5)));
    // 扫光带沿程变色的「流光溢彩」：青 → 紫
    const sweepCol = mix(vec3(0.30, 0.86, 1.46), vec3(0.74, 0.38, 1.46), fract(sweepPhase.mul(0.5)));

    this.floorMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0.12 });
    this.floorMat.colorNode = aState.mul(grain).mul(seam.mul(0.55).add(0.45));
    this.floorMat.emissiveNode = aState.mul(hexLine.mul(0.40).add(0.16))
      .add(vec3(0.14, 0.34, 0.58).mul(hexLine.mul(0.30)))
      .add(vec3(0.11, 0.44, 0.86).mul(spill).mul(0.72))
      .add(sweepCol.mul(sweep).mul(0.12));

    /* ---------------- 墙体主体 ---------------- */
    // 逐实例中心 / 尺寸：local = (world - center) / size ∈ [-0.5, 0.5]
    const aCenter = attribute('aCenter', 'vec3');
    const aSize = attribute('aSize', 'vec3');
    const lx = positionWorld.x.sub(aCenter.x).div(aSize.x);
    const ly = positionWorld.y.sub(aCenter.y).div(aSize.y);
    const lz = positionWorld.z.sub(aCenter.z).div(aSize.z);
    // 换算成世界尺度，保证不同厚度的墙板棱线宽度一致
    const d1 = float(0.5).sub(abs(lx)).mul(aSize.x);
    const d2 = float(0.5).sub(abs(ly)).mul(aSize.y);
    const d3 = float(0.5).sub(abs(lz)).mul(aSize.z);
    const dMin = min(min(d1, d2), d3);
    const dMax = max(max(d1, d2), d3);
    const dMid = d1.add(d2).add(d3).sub(dMin).sub(dMax);         // 到最近棱的距离（世界尺度）
    const edge = smoothstep(0.030, 0.0, dMid);
    const side = float(1).sub(abs(normalWorld.y));
    const wn = mx_noise_float(positionWorld.mul(2.2)).mul(0.06).add(0.94);
    const yH = positionWorld.y.div(float(WALL_H));

    // 顶盖下的横向光带（最亮的一条）
    const topGlow = smoothstep(0.050, 0.0, abs(positionWorld.y.sub(WALL_H - 0.050)));
    // 墙脚光带：向下渐变，把地面照出一圈蓝
    const botGlow = smoothstep(0.17, 0.0, positionWorld.y);

    // 竖向分缝：墙面长轴上每隔半格一道暗线（金属板拼缝）
    const isX = abs(normalWorld.x);
    const longC = mix(lx, lz, isX);
    const seamV = smoothstep(0.022, 0.0, abs(fract(longC.mul(2.0).add(0.5)).sub(0.5)));

    // 菲涅尔：掠射角越亮 —— 玻璃 / 能量膜质感
    const fres = pow(
      float(1).sub(abs(dot(normalize(normalView), normalize(positionView.negate())))),
      3.0,
    );

    this.wallMat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.30, metalness: 0.22, transparent: true,
    });
    // 玻璃感：正对视线处近乎不透明（保住"金属板"的实体感），掠射角处变通透
    this.wallMat.opacityNode = mix(float(0.97), float(0.40), fres.pow(1.1));
    this.wallMat.colorNode = mix(vec3(0.300, 0.340, 0.420), vec3(0.550, 0.600, 0.680), yH)
      .mul(wn).mul(seamV.mul(-0.30).add(1.0));
    this.wallMat.emissiveNode = CYAN_HOT.mul(topGlow.mul(side).mul(1.75))
      .add(CYAN.mul(botGlow.mul(side).mul(1.05)))
      .add(CYAN.mul(edge.mul(side).mul(0.13)))
      .add(CYAN.mul(side.mul(0.03)))
      .add(sweepCol.mul(sweep.mul(side).mul(0.26)))
      .add(vec3(0.20, 0.66, 1.20).mul(fres.mul(0.20)));

    /* ---------------- 墙体顶盖 ---------------- */
    const cn = mx_noise_float(positionWorld.mul(4.2)).mul(0.05).add(0.95);
    const capTop = smoothstep(0.60, 0.95, normalWorld.y);
    this.capMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.34, metalness: 0.10 });
    this.capMat.colorNode = vec3(0.760, 0.775, 0.800).mul(cn);
    this.capMat.emissiveNode = vec3(0.12, 0.22, 0.40).mul(0.14)
      .add(sweepCol.mul(sweep.mul(capTop).mul(0.42)));

    /* ---------------- 平台顶面 ---------------- */
    const rr = length(positionWorld.xz);
    const uR = (this._uR = uniform(10));
    const topFace = smoothstep(0.55, 0.92, normalWorld.y);
    const ring = fract(rr.mul(0.40));
    const ringLine = max(smoothstep(0.045, 0.0, ring), smoothstep(0.955, 1.0, ring));
    const ang = atan(positionWorld.z, positionWorld.x);
    const tick = smoothstep(0.94, 1.0, sin(ang.mul(48.0)).mul(0.5).add(0.5))
      .mul(smoothstep(0.88, 0.92, rr.div(uR)));
    const seg = smoothstep(0.965, 1.0, sin(ang.mul(16.0)).mul(0.5).add(0.5))
      .mul(smoothstep(0.925, 0.955, rr.div(uR)));

    // 雷达扫描：平台外圈一条旋转的扇形亮带（锚定在地面上，旋转视角不会跑）
    const a01 = ang.mul(0.15915494);                    // 角度 / 2π，范围 -0.5..0.5
    const radar = smoothstep(0.085, 0.0, fract(time.mul(0.09).sub(a01)))
      .mul(smoothstep(1.0, 0.74, rr.div(uR)));

    this.baseMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.52, metalness: 0.66 });
    this.baseMat.colorNode = vec3(0.007, 0.013, 0.028).add(mx_noise_float(positionWorld.mul(1.5)).mul(0.006));
    this.baseMat.emissiveNode = vec3(0.14, 0.55, 0.88).mul(
      topFace.mul(ringLine.mul(0.13).add(tick.mul(0.07)).add(seg.mul(0.16))).add(0.008),
    ).add(vec3(0.10, 0.62, 1.05).mul(radar.mul(topFace).mul(0.55)));

    /* ---------------- 起终点标记 ---------------- */
    this._glowTex = makeGlowTexture();
    this.startDisc = this._makeStartDisc();
    this.endDisc = this._makeEndDisc();
    // 起终点地面光晕：贴地圆片（不再是朝向相机的精灵），旋转视角不会从法阵上滑开
    this.startAura = this._makeAura(0x3dffa8, 2.4);
    this.endAura = this._makeAura(0xffc24a, 3.0);

    /* ---------------- 路径带 ---------------- */
    this._ribbons = {};
  }

  /* ---------------- 起终点 ---------------- */

  _makeStartDisc() {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const base = smoothstep(1.0, 0.08, r).pow(1.7);
    const ring = smoothstep(0.055, 0.0, abs(r.sub(0.62)));
    const inner = smoothstep(0.05, 0.0, abs(r.sub(0.30)));
    const ph = fract(time.mul(0.42));
    const wave = smoothstep(0.10, 0.0, abs(r.sub(ph))).mul(float(1).sub(ph));
    mat.colorNode = vec3(0.22, 1.50, 0.76).mul(
      base.mul(0.62).add(ring.mul(1.55)).add(inner.mul(0.85)).add(wave.mul(0.95)),
    );
    const m = new THREE.Mesh(new THREE.CircleGeometry(1.08, 64), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.04;
    this.group.add(m);
    return m;
  }

  _makeEndDisc() {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const ang = atan(p.y, p.x);
    const spin = time.mul(0.85);
    const spiral = sin(ang.mul(2.0).sub(r.mul(9.5)).add(spin));
    const arms = smoothstep(0.05, 0.85, spiral).mul(smoothstep(1.0, 0.10, r));
    const core = smoothstep(0.24, 0.0, r);
    const halo = smoothstep(1.0, 0.0, r).pow(3.0);
    mat.colorNode = vec3(2.90, 1.72, 0.60).mul(arms.mul(2.10).add(core.mul(2.60)))
      .add(vec3(1.05, 0.60, 0.18).mul(halo.mul(0.85)));
    const m = new THREE.Mesh(new THREE.CircleGeometry(1.58, 88), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.05;
    this.group.add(m);
    return m;
  }

  /**
   * 地面光晕：贴地圆片 + 径向渐变贴图。
   * 与 _makeGlow（Sprite，永远正对相机）不同，它固定躺在 y≈0 的地面上，
   * 所以旋转视角时始终和起终点法阵同心，不会出现"光圈偏移"的视差。
   */
  _makeAura(color, radius) {
    const mat = new THREE.MeshBasicMaterial({
      map: this._glowTex, color, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.026;
    this.group.add(m);
    return m;
  }

  /* ---------------- 路径带 ---------------- */

  _ribbonMat(colorNode, speed, strength) {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const aAlong = attribute('aAlong', 'float');
    const aSide = attribute('aSide', 'float');
    const falloff = smoothstep(1.0, 0.0, aSide).pow(2.0);
    const flow = sin(aAlong.mul(2.6).sub(time.mul(speed))).mul(0.28).add(0.72);
    mat.colorNode = colorNode.mul(falloff).mul(flow).mul(strength);
    return mat;
  }

  _setRibbon(slot, cells, width, y, colorNode, speed, strength) {
    let rb = this._ribbons[slot];
    if (!rb) {
      rb = this._ribbons[slot] = {
        geo: new THREE.BufferGeometry(),
        mat: this._ribbonMat(colorNode, speed, strength),
      };
      rb.mesh = new THREE.Mesh(rb.geo, rb.mat);
      rb.mesh.frustumCulled = false;
      this.group.add(rb.mesh);
    }
    const g = this._buildRibbonGeo(cells, this._half, width, y);
    rb.geo.dispose();
    rb.geo = new THREE.BufferGeometry();
    if (!g) { rb.mesh.geometry = rb.geo; rb.mesh.visible = false; return; }
    rb.geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    rb.geo.setAttribute('aAlong', new THREE.BufferAttribute(g.along, 1));
    rb.geo.setAttribute('aSide', new THREE.BufferAttribute(g.side, 1));
    rb.mesh.geometry = rb.geo;
    rb.mesh.visible = true;
  }

  /** 沿格子中心连线生成一条三角带（aSide: 0 中心 → 1 边缘） */
  _buildRibbonGeo(cells, half, width, y) {
    const n = cells ? cells.length : 0;
    if (n < 2) return null;
    const pts = [];
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const x = cells[i][1] - half, z = cells[i][0] - half;
      if (i > 0) acc += Math.hypot(x - pts[i - 1].x, z - pts[i - 1].z);
      pts.push({ x, z, a: acc });
    }
    const pos = [], along = [], side = [];
    const w = width * 0.5;
    const push = (x, z, a, s) => { pos.push(x, y, z); along.push(a); side.push(s); };
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const dx = p1.x - p0.x, dz = p1.z - p0.z;
      const len = Math.hypot(dx, dz) || 1;
      const px = -dz / len, pz = dx / len;
      push(p0.x + px * w, p0.z + pz * w, p0.a, 0);
      push(p0.x - px * w, p0.z - pz * w, p0.a, 1);
      push(p1.x - px * w, p1.z - pz * w, p1.a, 1);
      push(p0.x + px * w, p0.z + pz * w, p0.a, 0);
      push(p1.x - px * w, p1.z - pz * w, p1.a, 1);
      push(p1.x + px * w, p1.z + pz * w, p1.a, 0);
    }
    // 转角补丁：每个中间点铺一小块，避免 L 形拐角出现缺口
    for (let i = 1; i < n - 1; i++) {
      const p = pts[i];
      push(p.x - w, p.z - w, p.a, 0); push(p.x + w, p.z - w, p.a, 0); push(p.x + w, p.z + w, p.a, 0);
      push(p.x - w, p.z - w, p.a, 0); push(p.x + w, p.z + w, p.a, 0); push(p.x - w, p.z + w, p.a, 0);
    }
    return { pos: new Float32Array(pos), along: new Float32Array(along), side: new Float32Array(side) };
  }

  /* ---------------- 构建 ---------------- */

  build(maze) {
    this.dispose();
    this.maze = maze;
    const n = maze.size;
    this.size = n;
    const half = (n - 1) / 2;
    this._half = half;
    const count = n * n;
    const m = new THREE.Matrix4();
    const isW = (r, c) => r >= 0 && c >= 0 && r < n && c < n && maze.grid[r][c] === 1;

    /* ---- 圆形平台 ---- */
    const R = (this.radius = n * 0.70 + 1.35);
    this._uR.value = R;

    this._plateGeo = new THREE.CylinderGeometry(R, R * 0.975, 0.62, 160, 1);
    this._plate = new THREE.Mesh(this._plateGeo, this.baseMat);
    this._plate.position.y = -0.33;
    this._plate.receiveShadow = true;
    this.group.add(this._plate);

    // 平台下的倒锥（悬浮感）
    const coneMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0.30, flatShading: true });
    coneMat.colorNode = vec3(0.014, 0.022, 0.044);
    this._coneGeo = new THREE.ConeGeometry(R * 0.82, R * 0.60, 80, 1);
    this._cone = new THREE.Mesh(this._coneGeo, coneMat);
    this._cone.rotation.x = Math.PI;
    this._cone.position.y = -0.62 - R * 0.30;
    this.group.add(this._cone);

    // 边缘发光环（一道亮边 + 一道细边）
    const rimMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    rimMat.colorNode = vec3(0.20, 0.72, 1.20);
    this._rimGeo = new THREE.TorusGeometry(R, 0.040, 8, 240);
    this._rim = new THREE.Mesh(this._rimGeo, rimMat);
    this._rim.rotation.x = Math.PI / 2;
    this._rim.position.y = 0.012;
    this.group.add(this._rim);

    const rim2Mat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    rim2Mat.colorNode = vec3(0.14, 0.52, 0.92);
    this._rim2Geo = new THREE.TorusGeometry(R * 0.90, 0.020, 6, 200);
    this._rim2 = new THREE.Mesh(this._rim2Geo, rim2Mat);
    this._rim2.rotation.x = Math.PI / 2;
    this._rim2.position.y = 0.012;
    this.group.add(this._rim2);

    /* ---- 地板 ---- */
    this._floorGeo = new THREE.BoxGeometry(0.94, 0.06, 0.94);
    this.floor = new THREE.InstancedMesh(this._floorGeo, this.floorMat, count);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        m.makeTranslation(c - half, -0.02, r - half);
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
    // 四邻墙标记：供「靠墙渗光」使用（E, W, N, S）
    const wallFlags = new Float32Array(count * 4);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const k = (r * n + c) * 4;
        wallFlags[k] = isW(r, c + 1) ? 1 : 0;
        wallFlags[k + 1] = isW(r, c - 1) ? 1 : 0;
        wallFlags[k + 2] = isW(r - 1, c) ? 1 : 0;
        wallFlags[k + 3] = isW(r + 1, c) ? 1 : 0;
      }
    }
    this._floorGeo.setAttribute('aWall', new THREE.InstancedBufferAttribute(wallFlags, 4));
    this.group.add(this.floor);

    /* ---- 墙体：沿墙脉定向的薄板 + 白顶盖 ---- */
    const boxes = [];
    const T = WALL_T;
    const armLen = 0.5 + T * 0.5;
    const armOff = (0.5 - T * 0.5) * 0.5;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!isW(r, c)) continue;
        const x = c - half, z = r - half;
        const wE = isW(r, c + 1), wW = isW(r, c - 1), wN = isW(r - 1, c), wS = isW(r + 1, c);
        const hasH = wE || wW, hasV = wN || wS;
        if (hasH && hasV) {
          boxes.push([x, z, T, T]);                       // 转角核心
          if (wE) boxes.push([x + armOff, z, armLen, T]);
          if (wW) boxes.push([x - armOff, z, armLen, T]);
          if (wN) boxes.push([x, z + armOff, T, armLen]);
          if (wS) boxes.push([x, z - armOff, T, armLen]);
        } else if (hasH) {
          boxes.push([x, z, 1.0, T]);
        } else if (hasV) {
          boxes.push([x, z, T, 1.0]);
        } else {
          boxes.push([x, z, T, T]);                       // 孤立墙墩
        }
      }
    }

    this._wallGeo = new THREE.BoxGeometry(1, 1, 1);
    this._capGeo = new THREE.BoxGeometry(1, 1, 1);
    this._wall = new THREE.InstancedMesh(this._wallGeo, this.wallMat, boxes.length);
    this._cap = new THREE.InstancedMesh(this._capGeo, this.capMat, boxes.length);
    const centers = new Float32Array(boxes.length * 3);
    const sizes = new Float32Array(boxes.length * 3);
    const capO = 0.052;
    boxes.forEach(([x, z, sx, sz], k) => {
      m.compose(
        new THREE.Vector3(x, WALL_H * 0.5, z),
        new THREE.Quaternion(),
        new THREE.Vector3(sx, WALL_H, sz),
      );
      this._wall.setMatrixAt(k, m);
      centers[k * 3] = x; centers[k * 3 + 1] = WALL_H * 0.5; centers[k * 3 + 2] = z;
      sizes[k * 3] = sx; sizes[k * 3 + 1] = WALL_H; sizes[k * 3 + 2] = sz;

      m.compose(
        new THREE.Vector3(x, CAP_Y, z),
        new THREE.Quaternion(),
        new THREE.Vector3(sx + capO * 2, CAP_H, sz + capO * 2),
      );
      this._cap.setMatrixAt(k, m);
    });
    const cAttr = new THREE.InstancedBufferAttribute(centers, 3);
    const sAttr = new THREE.InstancedBufferAttribute(sizes, 3);
    this._wallGeo.setAttribute('aCenter', cAttr);
    this._wallGeo.setAttribute('aSize', sAttr);
    this._wall.instanceMatrix.needsUpdate = true;
    this._cap.instanceMatrix.needsUpdate = true;
    this._wall.castShadow = true; this._wall.receiveShadow = true;
    this._cap.castShadow = true; this._cap.receiveShadow = true;
    this.group.add(this._wall, this._cap);

    /* ---- 起终点 ---- */
    const sx = maze.start[1] - half, sz = maze.start[0] - half;
    const ex = maze.end[1] - half, ez = maze.end[0] - half;
    this.startDisc.position.set(sx, 0.045, sz);
    this.endDisc.position.set(ex, 0.055, ez);
    this.startAura.position.set(sx, 0.026, sz);
    this.endAura.position.set(ex, 0.026, ez);

    /* ---- 路径带（先清空） ---- */
    for (const k of Object.keys(this._ribbons)) {
      this._ribbons[k].mesh.visible = false;
    }

    this._hasState = false;
    this._sig = '';
  }

  /* ---------------- 状态 ---------------- */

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

    // 路径带：栈路径（青，细）与最终路径（橙，宽）
    const sig = `${state.stack.length}|${state.path ? state.path.length : 0}|${state.stack.length ? state.stack[state.stack.length - 1].join(',') : ''}`;
    if (sig !== this._sig) {
      this._sig = sig;
      this._setRibbon('stack', state.stack, 0.16, 0.055, vec3(0.18, 0.62, 1.00), 3.2, 0.75);
      if (state.path && state.path.length > 1) {
        this._setRibbon('path', state.path, 0.32, 0.050, vec3(1.75, 0.46, 0.09), 4.4, 0.22);
        this._setRibbon('pathCore', state.path, 0.115, 0.060, vec3(3.60, 1.15, 0.30), 5.6, 2.80);
      } else {
        if (this._ribbons.path) this._ribbons.path.mesh.visible = false;
        if (this._ribbons.pathCore) this._ribbons.pathCore.mesh.visible = false;
      }
    }
  }

  update(dt) {
    this._t += dt;
    const p = Math.sin(this._t * 2.1) * 0.5 + 0.5;
    if (this.startAura) {
      this.startAura.material.opacity = 0.62 + p * 0.24;
      this.endAura.material.opacity = 0.52 + (1 - p) * 0.22;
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
      start: new THREE.Vector3(start[1] - half, 2.45, start[0] - half),
      end: new THREE.Vector3(end[1] - half, 2.85, end[0] - half),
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
    kill(this.startAura); kill(this.endAura);
    kill(this.startDisc); kill(this.endDisc);
    this.colorAttr = null;
  }
}
