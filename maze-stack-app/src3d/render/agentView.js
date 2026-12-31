/**
 * 探路者：悬浮在「栈顶格子」上方的发光球 + 垂光 + 地面环。
 * 位置用指数平滑跟随，移动时有拖拽感而不是瞬移。
 */

import * as THREE from 'three/webgpu';
import { float, sin, time, vec3 } from 'three/tsl';

// 光球悬浮高度：必须高于墙体（1.25），否则会被前方的墙挡住
const ORB_Y = 1.95;

export class AgentView {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.pos = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.visible = false;

    // 核心球（高亮 → 触发辉光）
    const orbMat = new THREE.MeshBasicNodeMaterial();
    orbMat.colorNode = vec3(0.55, 1.45, 2.10);
    this.orb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 24, 16), orbMat);
    this.orb.position.y = ORB_Y;
    this.group.add(this.orb);

    // 光晕
    const haloMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.26, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    haloMat.colorNode = vec3(0.34, 0.92, 1.50);
    this.halo = new THREE.Mesh(new THREE.SphereGeometry(0.52, 20, 14), haloMat);
    this.halo.position.y = ORB_Y;
    this.group.add(this.halo);

    // 垂光（从球到地面）
    const beamMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.42, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    beamMat.colorNode = vec3(0.28, 0.92, 1.42);
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.20, ORB_Y, 14, 1, true), beamMat);
    this.beam.position.y = ORB_Y / 2;
    this.group.add(this.beam);

    // 地面扫描环
    const ringMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    ringMat.colorNode = vec3(0.25, 0.85, 1.35);
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.026, 8, 48), ringMat);
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.06;
    this.group.add(this.ring);

    // 随行的青色点光：照到哪面墙，哪面墙就被点亮
    // ⚠️ 注意：在 WebGL2 回退后端下，场景里的点光源超过 2 个会导致地板/墙体整体变黑
    //（疑似后端光照分支的缺陷），所以这里不再新增光源，亮度由粒子和光晕承担。
    this.light = new THREE.PointLight(0x38bdf8, 38, 7.5, 2);
    this.light.position.y = ORB_Y * 0.85;
    if (new URLSearchParams(location.search).has('agentlight')) this.group.add(this.light);

    this.group.visible = false;
  }

  setCell(r, c, size) {
    const half = (size - 1) / 2;
    this.target.set(c - half, 0, r - half);
    this.visible = true;
    this.group.visible = true;
  }

  /** 立刻跳到目标位置（重置 / 重建迷宫时用） */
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

  update(dt, t) {
    if (!this.visible) return;
    const k = 1 - Math.exp(-dt * 13);
    this.pos.lerp(this.target, k);
    this.group.position.copy(this.pos);

    const bob = sin(time.mul(2.2)).mul(0.07);
    this.orb.position.y = ORB_Y + bob;
    this.halo.position.y = ORB_Y + bob;
    const s = 1 + sin(time.mul(2.2)).mul(0.12);
    this.halo.scale.setScalar(s);

    this.ring.rotation.z += dt * 1.4;
    this.ring.scale.setScalar(0.95 + sin(time.mul(1.7)).mul(0.12));

    // 点光轻微呼吸，避免死板
    this.light.intensity = 34 + sin(time.mul(3.1)).mul(7);
  }
}
