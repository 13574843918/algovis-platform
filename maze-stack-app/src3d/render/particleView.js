/**
 * 粒子层：稀疏浮尘 + 探路者拖尾 + 事件火花 + 路径流光 + 冲击波。
 *
 * 为什么不用 THREE.Points：
 *   WebGPU 后端的点图元只能画 1 像素，所以这里用「实例化 Sprite + PointsNodeMaterial」，
 *   逐粒子的位置 / 尺寸 / 颜色全部走实例属性（InstancedBufferAttribute + TSL 节点），
 *   整个粒子系统只有 1 个 draw call。
 *
 * 美术取向：粒子是「氛围」而不是「噪点」——数量收敛、尺寸克制、颜色只取
 * 冷青 / 琥珀 / 金三色，且全部集中在事件发生处，不撒满画面。
 */

import * as THREE from 'three/webgpu';
import { clamp, float, instancedBufferAttribute, length, uniform, uv } from 'three/tsl';

const MAX = 1400;

/** 浮尘配色（线性空间，可 >1，超出部分交给辉光） */
const DUST = [
  [0.16, 0.46, 0.78], // 青
  [0.34, 0.26, 0.72], // 紫
  [0.52, 0.56, 0.80], // 冷白
];

export class ParticleView {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.pos = new Float32Array(MAX * 3);
    this.vel = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.base = new Float32Array(MAX * 3);
    this.sz = new Float32Array(MAX);
    this.baseSz = new Float32Array(MAX);
    this.life = new Float32Array(MAX);
    this.maxLife = new Float32Array(MAX);
    this.grav = new Float32Array(MAX);
    this.drag = new Float32Array(MAX);
    this.phase = new Float32Array(MAX);
    this.ambient = new Uint8Array(MAX);

    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -999;

    this.posAttr = new THREE.InstancedBufferAttribute(this.pos, 3);
    this.colAttr = new THREE.InstancedBufferAttribute(this.col, 3);
    this.szAttr = new THREE.InstancedBufferAttribute(this.sz, 1);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.szAttr.setUsage(THREE.DynamicDrawUsage);

    const mat = new THREE.PointsNodeMaterial();
    mat.positionNode = instancedBufferAttribute(this.posAttr);
    mat.colorNode = instancedBufferAttribute(this.colAttr);
    mat.sizeNode = instancedBufferAttribute(this.szAttr);
    mat.sizeAttenuation = true;
    mat.transparent = true;
    mat.blending = THREE.AdditiveBlending;
    mat.depthWrite = false;

    const d = length(uv().sub(0.5).mul(2.0));
    mat.opacityNode = clamp(float(1).sub(d), 0, 1).pow(2.4);

    this.sprite = new THREE.Sprite(mat);
    this.sprite.count = MAX;
    this.sprite.frustumCulled = false;
    this.group.add(this.sprite);

    // ---- 扩散光环 ----
    this._ringGeo = new THREE.RingGeometry(0.82, 1.0, 72);
    this.rings = [];
    for (let i = 0; i < 8; i++) {
      const u = uniform(new THREE.Color(0xffffff));
      const rm = new THREE.MeshBasicNodeMaterial({
        transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      rm.colorNode = float(0.85).mul(u);
      const mesh = new THREE.Mesh(this._ringGeo, rm);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat: rm, u, t: 0, dur: 0, r0: 0, r1: 0 });
    }

    this.cursor = 0;
    this.half = 0;
    this.size = 0;
    this._emitAcc = 0;
    this._flowAcc = 0;
    this._pathWorld = null;
    this._maze = null;
  }

  /* ---------------- 构建 / 重置 ---------------- */

  build(maze) {
    this._maze = maze;
    this.size = maze.size;
    this.half = (maze.size - 1) / 2;

    for (let i = 0; i < MAX; i++) {
      this.life[i] = 0;
      this.ambient[i] = 0;
      this.pos[i * 3 + 1] = -999;
      this.col[i * 3] = 0; this.col[i * 3 + 1] = 0; this.col[i * 3 + 2] = 0;
      this.sz[i] = 0;
    }
    for (const r of this.rings) { r.t = 0; r.dur = 0; r.mesh.visible = false; }
    this._pathWorld = null;

    // 浮尘：数量收敛（约每格 5 颗），缓慢上浮
    const n = Math.min(220, Math.round(maze.size * 12));
    const span = this.half + 2.4;
    for (let k = 0; k < n; k++) {
      const i = this._alloc();
      if (i < 0) break;
      const c = DUST[(Math.random() * DUST.length) | 0];
      const k2 = 0.6 + Math.random() * 0.9;
      this.base[i * 3] = c[0] * k2;
      this.base[i * 3 + 1] = c[1] * k2;
      this.base[i * 3 + 2] = c[2] * k2;
      this.pos[i * 3] = (Math.random() * 2 - 1) * span;
      this.pos[i * 3 + 1] = 0.4 + Math.random() * 6.5;
      this.pos[i * 3 + 2] = (Math.random() * 2 - 1) * span;
      this.vel[i * 3] = (Math.random() - 0.5) * 0.05;
      this.vel[i * 3 + 1] = 0.04 + Math.random() * 0.16;
      this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.05;
      this.baseSz[i] = 0.10 + Math.random() * 0.18;
      this.phase[i] = Math.random() * 6.283;
      this.ambient[i] = 1;
      this.life[i] = 1;
      this.maxLife[i] = 1;
    }
    this._span = span;
  }

  _alloc() {
    for (let k = 0; k < MAX; k++) {
      const i = (this.cursor + k) % MAX;
      if (this.life[i] <= 0) { this.cursor = (i + 1) % MAX; return i; }
    }
    return -1;
  }

  /* ---------------- 发射 ---------------- */

  _spawn(x, y, z, vx, vy, vz, life, size, r, g, b, grav = 0, drag = 1.6) {
    const i = this._alloc();
    if (i < 0) return -1;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.base[i3] = r; this.base[i3 + 1] = g; this.base[i3 + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSz[i] = size;
    this.grav[i] = grav;
    this.drag[i] = drag;
    this.ambient[i] = 0;
    this.phase[i] = 0;
    return i;
  }

  /** 入栈：冷青火花四散 */
  burstPush(x, y, z) {
    for (let k = 0; k < 22; k++) {
      const a = Math.random() * 6.283;
      const sp = 0.9 + Math.random() * 2.4;
      const up = 0.8 + Math.random() * 2.2;
      this._spawn(
        x + (Math.random() - 0.5) * 0.3, y + Math.random() * 0.3, z + (Math.random() - 0.5) * 0.3,
        Math.cos(a) * sp, up, Math.sin(a) * sp,
        0.70 + Math.random() * 0.80, 0.20 + Math.random() * 0.26,
        0.60, 2.00, 2.80, -1.6, 2.4,
      );
    }
  }

  /** 出栈（死路回溯）：琥珀色上浮消散 */
  burstPop(x, y, z) {
    for (let k = 0; k < 20; k++) {
      const a = Math.random() * 6.283;
      const sp = 0.5 + Math.random() * 1.4;
      this._spawn(
        x + (Math.random() - 0.5) * 0.35, y + Math.random() * 0.35, z + (Math.random() - 0.5) * 0.35,
        Math.cos(a) * sp, 1.2 + Math.random() * 1.8, Math.sin(a) * sp,
        0.80 + Math.random() * 0.90, 0.18 + Math.random() * 0.24,
        2.20, 1.05, 0.26, 0.9, 1.9,
      );
    }
  }

  /** 到达终点：金色爆散 + 冲击波 */
  burstFound(x, y, z) {
    for (let k = 0; k < 90; k++) {
      const a = Math.random() * 6.283;
      const el = Math.random() * 1.2;
      const sp = 1.6 + Math.random() * 5.0;
      this._spawn(
        x, y + 0.2, z,
        Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp + 1.2, Math.sin(a) * Math.cos(el) * sp,
        1.0 + Math.random() * 1.3, 0.24 + Math.random() * 0.38,
        1.20, 1.45, 1.80, 1.4, 1.1,
      );
    }
    for (let k = 0; k < 30; k++) {
      const a = Math.random() * 6.283;
      const sp = 0.8 + Math.random() * 2.2;
      this._spawn(
        x, y + 0.1, z,
        Math.cos(a) * sp, 0.6 + Math.random() * 1.5, Math.sin(a) * sp,
        1.1 + Math.random() * 1.0, 0.18 + Math.random() * 0.22,
        0.55, 1.80, 1.25, 1.1, 1.5,
      );
    }
    this._ring(x, 0.08, z, 0.35, 3.6, 1.35, 1.10, 1.25);
    this._ring(x, 0.11, z, 0.25, 2.2, 0.95, 0.40, 1.30);
  }

  /** 无解：暗红下坠 */
  burstNoSolution(x, y, z) {
    for (let k = 0; k < 34; k++) {
      const a = Math.random() * 6.283;
      const sp = 0.4 + Math.random() * 1.5;
      this._spawn(
        x + (Math.random() - 0.5), y + Math.random() * 0.6, z + (Math.random() - 0.5),
        Math.cos(a) * sp, -0.4 - Math.random(), Math.sin(a) * sp,
        0.8 + Math.random() * 0.9, 0.20 + Math.random() * 0.26,
        1.5, 0.25, 0.35, -1.8, 1.4,
      );
    }
  }

  /** 栈顶微光 */
  stackTopSparkle(x, y, z) {
    for (let k = 0; k < 9; k++) {
      const a = Math.random() * 6.283;
      const r = Math.random() * 0.5;
      this._spawn(
        x + Math.cos(a) * r, y + 0.1, z + Math.sin(a) * r,
        Math.cos(a) * 0.3, 0.5 + Math.random() * 0.8, Math.sin(a) * 0.3,
        0.7 + Math.random() * 0.6, 0.14 + Math.random() * 0.18,
        0.55, 1.80, 2.50, 0.6, 1.8,
      );
    }
  }

  _ring(x, y, z, r0, r1, dur, r, g) {
    const ring = this.rings.find((k) => k.t >= k.dur);
    if (!ring) return;
    ring.mesh.position.set(x, y, z);
    ring.mesh.visible = true;
    ring.t = 0;
    ring.dur = dur;
    ring.r0 = r0;
    ring.r1 = r1;
    ring.u.value.setRGB(r, g, 1.0);
    ring.mesh.scale.setScalar(r0);
  }

  setPath(path) {
    if (!path || !path.length) { this._pathWorld = null; return; }
    const arr = new Float32Array(path.length * 2);
    for (let i = 0; i < path.length; i++) {
      arr[i * 2] = path[i][1] - this.half;
      arr[i * 2 + 1] = path[i][0] - this.half;
    }
    this._pathWorld = arr;
  }

  /* ---------------- 逐帧模拟 ---------------- */

  update(dt, t, ctx = {}) {
    const { pos, vel, col, base, sz, baseSz, life, maxLife, grav, drag, phase, ambient } = this;
    const topY = 8.2;

    for (let i = 0; i < MAX; i++) {
      const i3 = i * 3;

      if (ambient[i]) {
        pos[i3] += (Math.sin(t * 0.42 + phase[i]) * 0.11 + vel[i3]) * dt;
        pos[i3 + 1] += vel[i3 + 1] * dt;
        pos[i3 + 2] += (Math.cos(t * 0.37 + phase[i] * 1.7) * 0.11 + vel[i3 + 2]) * dt;
        if (pos[i3 + 1] > topY) {
          pos[i3 + 1] = 0.35;
          pos[i3] = (Math.random() * 2 - 1) * this._span;
          pos[i3 + 2] = (Math.random() * 2 - 1) * this._span;
        }
        const tw = 0.45 + 0.55 * Math.sin(t * (0.7 + (phase[i] % 1.6)) + phase[i]);
        col[i3] = base[i3] * tw;
        col[i3 + 1] = base[i3 + 1] * tw;
        col[i3 + 2] = base[i3 + 2] * tw;
        sz[i] = baseSz[i] * (0.7 + 0.45 * tw);
        continue;
      }

      if (life[i] <= 0) continue;

      life[i] -= dt;
      if (life[i] <= 0) {
        col[i3] = 0; col[i3 + 1] = 0; col[i3 + 2] = 0;
        sz[i] = 0;
        pos[i3 + 1] = -999;
        continue;
      }

      vel[i3 + 1] += grav[i] * dt;
      const d = Math.max(0, 1 - drag[i] * dt);
      vel[i3] *= d; vel[i3 + 1] *= d; vel[i3 + 2] *= d;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;

      const f = life[i] / maxLife[i];
      const e = f * f;
      col[i3] = base[i3] * e;
      col[i3 + 1] = base[i3 + 1] * e;
      col[i3 + 2] = base[i3 + 2] * e;
      sz[i] = baseSz[i] * (0.3 + 0.7 * f);
    }

    // ---- 探路者拖尾 ----
    if (ctx.agent) {
      const p = ctx.agent;
      this._emitAcc += dt;
      const rate = 0.005;
      while (this._emitAcc >= rate) {
        this._emitAcc -= rate;
        const a = Math.random() * 6.283;
        const r = Math.random() * 0.26;
        const hot = Math.random() < 0.28;                 // 少量白热核心，其余青蓝
        this._spawn(
          p.x + Math.cos(a) * r, 1.68 + (Math.random() - 0.5) * 0.30, p.z + Math.sin(a) * r,
          Math.cos(a) * 0.45, 0.35 + Math.random() * 0.75, Math.sin(a) * 0.45,
          0.65 + Math.random() * 0.75, 0.30 + Math.random() * 0.34,
          hot ? 1.60 : 0.65, hot ? 2.60 : 2.05, hot ? 3.30 : 2.85, 0.5, 1.7,
        );
      }

      // 环绕火花：绕光球螺旋上升的碎屑。用真实 3D 粒子（不是正对相机的贴片），
      // 所以旋转视角时不会出现"光圈偏移"的问题。
      this._orbA = (this._orbA || 0) + dt * 4.2;
      this._orbAcc = (this._orbAcc || 0) + dt;
      while (this._orbAcc >= 0.026) {
        this._orbAcc -= 0.026;
        const a = this._orbA + Math.random() * 0.8;
        const r = 0.30 + Math.random() * 0.22;
        const sp = 1.5 + Math.random() * 0.9;
        this._spawn(
          p.x + Math.cos(a) * r, 1.70 + (Math.random() - 0.5) * 0.5, p.z + Math.sin(a) * r,
          -Math.sin(a) * sp, 0.35 + Math.random() * 0.85, Math.cos(a) * sp,
          0.42 + Math.random() * 0.44, 0.18 + Math.random() * 0.22,
          0.75, 2.15, 3.00, 0.15, 2.6,
        );
      }
    }

    // ---- 路径流光 ----
    if (this._pathWorld && ctx.flowing) {
      const pw = this._pathWorld;
      const n = pw.length / 2;
      this._flowAcc += dt;
      const rate = 0.012;
      while (this._flowAcc >= rate) {
        this._flowAcc -= rate;
        const k = (Math.random() * (n - 1)) | 0;
        const x = pw[k * 2], z = pw[k * 2 + 1];
        const dx = pw[(k + 1) * 2] - x, dz = pw[(k + 1) * 2 + 1] - z;
        const len = Math.hypot(dx, dz) || 1;
        const sp = 1.6 + Math.random() * 1.6;
        this._spawn(
          x + (Math.random() - 0.5) * 0.35, 0.14, z + (Math.random() - 0.5) * 0.35,
          (dx / len) * sp, 0.15 + Math.random() * 0.3, (dz / len) * sp,
          0.5 + Math.random() * 0.5, 0.26 + Math.random() * 0.26,
          0.75, 2.05, 2.75, 0.25, 1.2,
        );
      }
    }

    // ---- 起终点光柱：持续上浮微粒 ----
    if (this._maze) {
      const { start, end } = this._maze;
      this._portalAcc = (this._portalAcc || 0) + dt;
      while (this._portalAcc >= 0.06) {
        this._portalAcc -= 0.06;
        for (const [cell, r, g, b] of [[start, 0.40, 2.00, 1.05], [end, 2.30, 0.50, 0.80]]) {
          const a = Math.random() * 6.283;
          const rr = Math.random() * 0.26;
          this._spawn(
            cell[1] - this.half + Math.cos(a) * rr, 0.15, cell[0] - this.half + Math.sin(a) * rr,
            Math.cos(a) * 0.12, 1.4 + Math.random() * 1.5, Math.sin(a) * 0.12,
            1.4 + Math.random() * 1.2, 0.20 + Math.random() * 0.24,
            r, g, b, 0.25, 0.5,
          );
        }
      }
    }

    // ---- 冲击波环 ----
    for (const r of this.rings) {
      if (r.t >= r.dur) continue;
      r.t += dt;
      const f = Math.min(1, r.t / r.dur);
      const ease = 1 - Math.pow(1 - f, 2.4);
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * ease);
      r.mat.opacity = (1 - f) * 0.85;
      if (f >= 1) { r.mesh.visible = false; }
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.szAttr.needsUpdate = true;
  }
}
