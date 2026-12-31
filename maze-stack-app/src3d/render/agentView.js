/**
 * 探路者：「星陨」光球 —— 悬浮在栈顶格子上方，拖着一条白色彗尾，落地处有扫描环。
 * 位置用指数平滑跟随，移动时有拖拽感而不是瞬移；彗尾按时间采样历史位置，逐渐变细变淡。
 */

import * as THREE from 'three/webgpu';
import { abs, dot, normalize, normalView, positionView, pow, vec3 } from 'three/tsl';
import { makeGlowTexture } from './glow.js';

// 悬浮高度：略高于墙顶（WALL_H 1.02 + 顶盖 0.24），被前方的墙挡住一点才有纵深
const ORB_Y = 1.74;
const TRAIL_MAX = 26;
const TRAIL_AGE = 0.85;

export class AgentView {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.pos = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.visible = false;

    const glowTex = makeGlowTexture();

    // 核心球（高亮 → 触发辉光）
    const orbMat = new THREE.MeshBasicNodeMaterial();
    const ondv = abs(dot(normalize(normalView), normalize(positionView.negate())));
    orbMat.colorNode = vec3(0.75, 1.25, 1.85).mul(ondv.mul(0.85).add(0.30));
    this.orb = new THREE.Mesh(new THREE.SphereGeometry(0.36, 24, 16), orbMat);
    this.orb.position.y = ORB_Y;
    this.group.add(this.orb);

    // 外晕（体积感：中心亮、边缘虚）
    const haloMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.16, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const ndv = abs(dot(normalize(normalView), normalize(positionView.negate())));
    haloMat.colorNode = vec3(0.42, 1.20, 1.90).mul(pow(ndv, 2.2).mul(1.5));
    this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.74, 20, 14), haloMat);
    this.halo.position.y = ORB_Y;
    this.group.add(this.halo);

    // 垂光（从球到地面，锥形）
    const beamMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.14, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const bndv = abs(dot(normalize(normalView), normalize(positionView.negate())));
    beamMat.colorNode = vec3(0.30, 1.00, 1.60).mul(pow(bndv, 2.2).mul(0.85));
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.20, ORB_Y, 16, 1, true), beamMat);
    this.beam.position.y = ORB_Y / 2;
    this.group.add(this.beam);

    // 地面扫描环（两圈，一大一小）
    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ringMat.colorNode = vec3(0.38, 1.15, 1.70);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.020, 8, 56), ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.06;
    this.group.add(this.ring);

    this.ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.012, 6, 56), ringMat.clone());
    this.ring2.rotation.x = Math.PI / 2;
    this.ring2.position.y = 0.05;
    this.group.add(this.ring2);

    // 随行点光：WebGL2 回退后端下点光过多会整体变黑，故默认关闭
    this.light = new THREE.PointLight(0x66d9ff, 30, 7.0, 2);
    this.light.position.y = ORB_Y * 0.85;
    if (new URLSearchParams(location.search).has('agentlight')) this.group.add(this.light);

    // 柔光精灵：让光球在深色地面上"发光"
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex, color: 0xb6ecff, transparent: true, opacity: 0.20,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.glow = new THREE.Sprite(glowMat);
    this.glow.scale.set(2.3, 2.3, 1);
    this.glow.position.y = ORB_Y + 0.1;
    this.group.add(this.glow);

    // ---- 彗尾：按时间采样历史位置，用一串精灵画出来 ----
    this._trail = [];
    this._trailSprites = [];
    for (let i = 0; i < TRAIL_MAX; i++) {
      const m = new THREE.SpriteMaterial({
        map: glowTex, color: 0x9fe4ff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const sp = new THREE.Sprite(m);
      sp.scale.setScalar(0.4);
      sp.visible = false;
      this.group.add(sp);
      this._trailSprites.push(sp);
    }

    this.group.visible = false;
  }

  setCell(r, c, size) {
    const half = (size - 1) / 2;
    this.target.set(c - half, 0, r - half);
    this.visible = true;
    this.group.visible = true;
  }

  snap(r, c, size) {
    this.setCell(r, c, size);
    this.pos.copy(this.target);
    this.group.position.copy(this.pos);
    this._trail.length = 0;
    this.group.visible = true;
    this.visible = true;
  }

  hide() {
    this.group.visible = false;
    this.visible = false;
    this._trail.length = 0;
  }

  update(dt) {
    if (!this.visible) return;
    const k = 1 - Math.exp(-dt * 13);
    this.pos.lerp(this.target, k);
    this.group.position.copy(this.pos);

    // 注意：这里的 time / sin 是 three/tsl 的节点，只能在 shader 里用；
    // 在 JS 里参与算术会得到 NaN（position 变 NaN → 整颗球不渲染）。所以用 JS 侧累加时间。
    this._t = (this._t || 0) + dt;
    const t = this._t;
    const bob = Math.sin(t * 2.2) * 0.05;
    this.orb.position.y = ORB_Y + bob;
    this.halo.position.y = ORB_Y + bob;
    this.glow.position.y = ORB_Y + 0.1 + bob;
    const s = 1 + Math.sin(t * 2.2) * 0.09;
    this.halo.scale.setScalar(s);
    this.glow.scale.setScalar(2.3 * s);

    this.ring.rotation.z += dt * 1.4;
    this.ring.scale.setScalar(0.95 + Math.sin(t * 1.7) * 0.10);
    this.ring2.rotation.z -= dt * 0.9;
    this.ring2.scale.setScalar(1 + Math.sin(t * 1.3 + 1.2) * 0.16);

    // ---- 彗尾采样 ----
    const head = this._trail[0];
    if (!head || Math.hypot(this.pos.x - head.x, this.pos.z - head.z) > 0.055) {
      this._trail.unshift({ x: this.pos.x, z: this.pos.z, age: 0 });
      if (this._trail.length > TRAIL_MAX) this._trail.length = TRAIL_MAX;
    }
    for (const p of this._trail) p.age += dt;
    while (this._trail.length && this._trail[this._trail.length - 1].age > TRAIL_AGE) {
      this._trail.pop();
    }

    for (let i = 0; i < TRAIL_MAX; i++) {
      const sp = this._trailSprites[i];
      const p = this._trail[i];
      if (!p) { sp.visible = false; continue; }
      const f = 1 - p.age / TRAIL_AGE;          // 1 新 → 0 旧
      sp.visible = true;
      sp.position.set(p.x, ORB_Y + 0.02 + (1 - f) * 0.06, p.z);
      const sc = 0.20 + 1.35 * Math.pow(f, 1.20);
      sp.scale.setScalar(sc);
      sp.material.opacity = 0.86 * Math.pow(f, 1.75);
    }
  }
}
