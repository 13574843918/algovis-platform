/**
 * 舞台：WebGPU 渲染器 + 相机 / 控制器 / 灯光 + TSL 后处理（辉光）。
 *
 * 关键点：
 *  - WebGPURenderer 在浏览器不支持 WebGPU 时自动回退 WebGL2 后端（同一套 TSL 代码）；
 *  - 后处理用 r188 的 RenderPipeline + pass() + bloom()，全部节点化；
 *  - 画质档位只改 pixelRatio 与辉光强度，避免切换 outputNode 带来的重建风险。
 */

import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const QUALITY = {
  high:   { label: '高', dpr: 2.0,  bloom: 0.85 },
  medium: { label: '中', dpr: 1.5,  bloom: 0.60 },
  low:    { label: '低', dpr: 1.0,  bloom: 0.35 },
};

export async function createStage({ canvas, container }) {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  await renderer.init();

  const backendName = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 回退';

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04070e);
  scene.fog = new THREE.FogExp2(0x04070e, 0.016);

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
  camera.position.set(0, 17, 19);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.492;
  controls.minDistance = 3;
  controls.maxDistance = 130;
  controls.target.set(0, 1.5, 0);

  // ---- 灯光：整体压暗，让「发光边缘 + 辉光」成为主角 ----
  scene.add(new THREE.HemisphereLight(0x9fc4ff, 0x0a1020, 0.40));
  scene.add(new THREE.AmbientLight(0x24365c, 0.22));
  const key = new THREE.DirectionalLight(0xcfeaff, 0.85);
  key.position.set(7, 16, 9);
  scene.add(key);
  const rimViolet = new THREE.PointLight(0x8b5cf6, 70, 0, 2);
  rimViolet.position.set(-11, 6, -11);
  scene.add(rimViolet);
  const rimCyan = new THREE.PointLight(0x22d3ee, 55, 0, 2);
  rimCyan.position.set(11, 5, 11);
  scene.add(rimCyan);

  // ---- 后处理：pass → bloom → 合成 ----
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const bloomPass = bloom(sceneColor, 0.85, 0.55, 0.45);
  const useBloom = !new URLSearchParams(location.search).has('nobloom');
  const pipeline = new THREE.RenderPipeline(renderer, useBloom ? sceneColor.add(bloomPass) : sceneColor);

  let quality = 'high';

  function applyQuality(key) {
    if (!QUALITY[key]) return;
    quality = key;
    const q = QUALITY[key];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
    bloomPass.strength.value = q.bloom;
    resize();
  }

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(() => resize());
  ro.observe(container);

  /** 依据迷宫尺寸重新取景 */
  function frameMaze(size) {
    // 实际视距：让 N×N 的迷宫大致占满画面 2/3；整体右移视点，让迷宫避开右侧面板
    const d = size * 1.3 + 10;
    const off = size * 0.055;
    controls.target.set(off, 1.2, 0);
    camera.position.set(off + d * 0.12, d * 0.62, d * 0.78);
    controls.update();
  }

  function render() {
    if (new URLSearchParams(location.search).has('direct')) {
      renderer.render(scene, camera);
    } else {
      pipeline.render();
    }
  }

  return {
    renderer, scene, camera, controls, pipeline, bloomPass,
    get backend() { return backendName; },
    get quality() { return quality; },
    applyQuality, resize, frameMaze, render,
    dispose() { ro.disconnect(); pipeline.dispose?.(); renderer.dispose?.(); },
  };
}
