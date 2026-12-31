/**
 * 探路者：「星陨」光球 —— 悬浮在栈顶格子上方，拖着光尾，落地处有扫描环。
 * 位置用指数平滑跟随，移动时有拖拽感而不是瞬移。
 */

import * as THREE from 'three/webgpu';
import { abs, dot, float, normalize, normalView, positionView, pow, sin, time, vec3 } from 'three/tsl';
import { makeGlowTexture } from './glow.js';

// 悬浮高度：必须高于墙体（顶盖 1.11），否则会被前方的墙挡住
const ORB_Y = 2.20;

export class AgentView {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.pos = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.visible = false;

    // 核心球（高亮 → 触发辉光）
    const orbMat = new THREE.MeshBasicNodeMaterial();
    orbMat.colorNode = vec3(1.00, 1.75, 2.45);
    this.orb = new THREE.Mesh(new THREE.SphereGeometry(0.33, 24, 16), orbMat);
    this.orb.position.y = ORB_Y;
    this.group.add(this.orb);

    // 外晕（体积感：中心亮、边缘虚）
    const haloMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.34, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const ndv = abs(dot(normalize(normalView), normalize(positionView.negate())));
    haloMat.colorNode = vec3(0.45, 1.20, 1.85).mul(pow(ndv, 2.2).mul(1.6));
    this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.85, 20, 14), haloMat);
    this.halo.position.y = ORB_Y;
    this.group.add(this.halo);

    // 垂光（从球到地面，锥形）
    const beamMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.45, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const bndv = abs(dot(normalize(normalView), normalize(positionView.negate())));
    beamMat.colorNode = vec3(0.35, 1.05, 1.65).mul(pow(bndv, 2.2).mul(1.4));
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.22, ORB_Y, 16, 1, true), beamMat);
    this.beam.position.y = ORB_Y / 2;
    this.group.add(this.beam);

    // 地面扫描环
    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.70, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ringMat.colorNode = vec3(0.38, 1.10, 1.65);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.40, 0.022, 8, 48), ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.07;
    this.group.add(this.ring);

    // 随行点光：在 WebGL2 回退后端下场景点光超过 2 个会整体变黑，故默认关闭
    this.light = new THREE.PointLight(0x66d9ff, 30, 7.0, 2);
    this.light.position.y = ORB_Y * 0.85;
    if (new URLSearchParams(location.search).has('agentlight')) this.group.add(this.light);

    // 柔光精灵：让光球在深色地面上"发光"
    const glowMat = new THREE.SpriteMaterial({
      map: makeGlowTexture(), color: 0xa8e8ff, transparent: true, opacity: 1.0,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    });
    this.glow = new THREE.Sprite(glowMat);
    this.glow.scale.set(3.8, 3.8, 1);
    this.glow.position.y = ORB_Y + 0.15;
    this.group.add(this.glow);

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
    this.group.visible = true;
    this.visible = true;
  }

  hide() {
    this.group.visible = false;
    this.visible = false;
  }

  update(dt) {
    if (!this.visible) return;
    const k = 1 - Math.exp(-dt * 13);
    this.pos.lerp(this.target, k);
    this.group.position.copy(this.pos);

    const bob = sin(time.mul(2.2)).mul(0.06);
    this.orb.position.y = ORB_Y + bob;
    this.halo.position.y = ORB_Y + bob;
    const s = 1 + sin(time.mul(2.2)).mul(0.10);
    this.halo.scale.setScalar(s);
    this.glow.scale.setScalar(3.8 * s);

    this.ring.rotation.z += dt * 1.4;
    this.ring.scale.setScalar(0.95 + sin(time.mul(1.7)).mul(0.10));
  }
}
