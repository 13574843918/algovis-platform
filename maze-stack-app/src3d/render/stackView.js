/**
 * 栈的 3D 可视化：迷宫左侧的「栈塔」。
 *
 *  - 每层栈元素 = 一块发光板，自下而上堆叠，入栈时从上方落入并放大，出栈时上浮缩小消失；
 *  - 板高随该次求解的最大栈深自适应（levelH = clamp(8.6 / maxDepth, 0.075, 0.26)），
 *    保证塔总高可控；
 *  - 塔心有一根加色光柱，直观显示「当前深度」。
 */

import * as THREE from 'three/webgpu';
import { abs, float, max, smoothstep, uv, vec3 } from 'three/tsl';

export class StackView {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.levelH = 0.24;
    this.originX = 0;
    this.originZ = 0;
    this.count = 0;
    this.plates = [];      // { mesh, vis, target }
    this._geo = null;
    this._topWorld = new THREE.Vector3();

    const p = uv();
    const e = max(abs(p.x.sub(0.5)), abs(p.y.sub(0.5)));
    const edge = smoothstep(0.28, 0.5, e);
    const g = float(0.26).add(edge.mul(1.05));

    this.matNormal = new THREE.MeshBasicNodeMaterial();
    this.matNormal.colorNode = vec3(0.040, 0.20, 0.46).mul(g);

    this.matTop = new THREE.MeshBasicNodeMaterial();
    this.matTop.colorNode = vec3(0.30, 0.78, 1.10).mul(g);

    // 塔心光柱
    const beamMat = new THREE.MeshBasicNodeMaterial({
      transparent: true, opacity: 0.30, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    beamMat.colorNode = vec3(0.09, 0.42, 0.78);
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1, 10, 1, true), beamMat);
    this.beam.position.y = 0.5;
    this.group.add(this.beam);

    // 底座
    const baseMat = new THREE.MeshBasicNodeMaterial();
    baseMat.colorNode = vec3(0.06, 0.18, 0.32);
    this.base = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 1.7), baseMat);
    this.base.position.y = -0.09;
    this.group.add(this.base);
  }

  /** 依据迷宫尺寸与本次求解的最大栈深重新布局 */
  layout(size, maxDepth) {
    this.originX = -(size / 2 + 2.5);
    this.originZ = 0;
    this.levelH = Math.min(0.26, Math.max(0.075, 8.6 / Math.max(1, maxDepth)));

    const t = Math.min(0.15, this.levelH * 0.66);
    this._geo?.dispose();
    this._geo = new THREE.BoxGeometry(1.12, t, 1.12);
    for (const p of this.plates) p.mesh.geometry = this._geo;

    this.base.position.set(this.originX, -0.09, this.originZ);
    this.beam.position.set(this.originX, 0.5, this.originZ);
    this.reset();
  }

  _y(i) {
    return i * this.levelH + this.levelH * 0.5;
  }

  _ensurePlate(i) {
    let p = this.plates[i];
    if (!p) {
      const mesh = new THREE.Mesh(this._geo, this.matNormal);
      mesh.position.set(this.originX, this._y(i), this.originZ);
      mesh.visible = false;
      this.group.add(mesh);
      p = { mesh, vis: 0, target: 0 };
      this.plates[i] = p;
    }
    return p;
  }

  /** 设置栈内容（cells 为 [[r,c], …]，栈底在前） */
  setStack(cells) {
    this.count = cells.length;
    for (let i = 0; i < cells.length; i++) {
      const p = this._ensurePlate(i);
      p.target = 1;
      p.mesh.visible = true;
      p.mesh.position.x = this.originX;
      p.mesh.position.z = this.originZ;
    }
    for (let i = cells.length; i < this.plates.length; i++) {
      this.plates[i].target = 0;
    }
  }

  reset() {
    this.count = 0;
    for (const p of this.plates) { p.target = 0; }
    this.beam.scale.y = 0.01;
    this.beam.visible = false;
  }

  update(dt) {
    const k = 1 - Math.exp(-dt * 15);
    const top = this.count - 1;
    for (let i = 0; i < this.plates.length; i++) {
      const p = this.plates[i];
      const d = p.target - p.vis;
      if (Math.abs(d) < 0.0015) p.vis = p.target;
      else p.vis += d * k;

      if (p.vis < 0.01 && p.target === 0) {
        p.mesh.visible = false;
        continue;
      }
      const lift = (1 - p.vis) * 1.5;
      p.mesh.position.y = this._y(i) + lift;
      const s = 0.55 + 0.45 * p.vis;
      p.mesh.scale.set(s, 1, s);
      p.mesh.material = i === top ? this.matTop : this.matNormal;
    }

    // 光柱随深度伸缩
    const h = Math.max(0.01, this.count * this.levelH);
    this.beam.visible = this.count > 0;
    this.beam.scale.y = h;
    this.beam.position.y = h / 2;

    // 标签锚点：塔顶上方
    this._topWorld.set(this.originX, h + 0.55, this.originZ);
  }

  /** 栈顶标签的世界坐标 */
  getTopWorld() {
    return this._topWorld;
  }
}
