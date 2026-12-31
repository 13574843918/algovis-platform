/**
 * 舞台：渲染器 + 相机 / 控制器 / 布光 / 后处理。
 *
 * 美术设定「星图工作台」：
 *  - 深空背景：TSL 程序化星云 + 两层星空 + 右上角一团暖色星系，让迷宫"悬在宇宙里"；
 *  - 布光：冷白主光（投影）+ 青色轮廓光 + 半球环境光，整体偏蓝、克制；
 *  - 后处理：pass → bloom → 暗角 → 合成，让发光棱边/光球/光柱产生辉光。
 */

import * as THREE from 'three/webgpu';
import { pass, screenUV, vec2, vec3, atan, mix, smoothstep, length, hash, floor, fract, step, sin, time, mx_fractal_noise_float } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const QUALITY = {
  high:   { label: '高', dpr: 2.0, bloom: 0.62 },
  medium: { label: '中', dpr: 1.5, bloom: 0.46 },
  low:    { label: '低', dpr: 1.0, bloom: 0.30 },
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
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;

  await renderer.init();

  const backendName = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2 回退';
  const params = new URLSearchParams(location.search);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x060a1c, 0.0075);

  /* ---------------- 背景：星云 + 星空 ---------------- */
  {
    const uv = screenUV;
    const r = length(uv.sub(0.5));
    const base = mix(vec3(0.004, 0.008, 0.024), vec3(0.014, 0.026, 0.072), smoothstep(0.95, 0.0, r).pow(1.6));

    // 两团低频星云，一冷一暖
    const n1 = mx_fractal_noise_float(vec3(uv.mul(2.1), time.mul(0.008)), 4, 2.0, 0.5);
    const n2 = mx_fractal_noise_float(vec3(uv.mul(4.3).add(13.7), time.mul(0.011)), 4, 2.0, 0.5);
    const cloud = smoothstep(0.02, 0.90, n1).mul(0.95).add(smoothstep(0.30, 0.92, n2).mul(0.34));
    const cloudCol = mix(vec3(0.09, 0.13, 0.46), vec3(0.36, 0.14, 0.50), smoothstep(0.22, 0.92, n2));

    // 右上角暖色星系团（椭圆 + 旋臂暗示）
    const gp = uv.sub(vec2(0.815, 0.175));
    const gd = length(gp.mul(vec2(1.0, 1.35)));
    const ga = atan(gp.y, gp.x);
    const gSpiral = sin(ga.mul(2.0).sub(gd.mul(46.0)).add(time.mul(0.25))).mul(0.5).add(0.5);
    const galaxy = smoothstep(0.30, 0.0, gd).pow(1.9).mul(0.45 + 0.55 * 0).add(
      smoothstep(0.20, 0.0, gd).mul(gSpiral).mul(0.55),
    ).mul(0.62);

    let col = base.add(cloudCol.mul(cloud.mul(0.30))).add(vec3(0.46, 0.34, 0.24).mul(galaxy));

    // 星空：把屏幕切成网格，每格随机取一部分点亮成一颗星
    const g = uv.mul(vec2(150.0, 150.0));
    const cell = floor(g);
    const f = fract(g).sub(0.5);
    const h = hash(cell.x.add(cell.y.mul(57.31)));
    const d = length(f);
    const star = smoothstep(0.075, 0.0, d).mul(step(0.965, h));
    const tw = sin(time.mul(1.6).add(h.mul(60.0))).mul(0.30).add(0.70);
    col = col.add(vec3(0.78, 0.90, 1.08).mul(star.mul(tw).mul(1.7)));

    // 第二层更细更暗的星
    const g2 = uv.mul(vec2(320.0, 320.0));
    const c2 = floor(g2);
    const f2 = fract(g2).sub(0.5);
    const h2 = hash(c2.x.mul(1.7).add(c2.y.mul(93.7)));
    const star2 = smoothstep(0.10, 0.0, length(f2)).mul(step(0.982, h2));
    col = col.add(vec3(0.58, 0.72, 1.00).mul(star2.mul(0.62)));

    scene.backgroundNode = col;
  }

  const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 600);
  camera.position.set(0, 22, 26);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 4;
  controls.maxDistance = 220;
  controls.target.set(0, 0.8, 0);

  /* ---------------- 布光 ---------------- */
  // 主光：冷白，从左上前方打，负责投影与体积感
  const key = new THREE.DirectionalLight(0xf4f7ff, 2.15);
  key.position.set(-11, 20, 10);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -22;
  key.shadow.camera.right = 22;
  key.shadow.camera.top = 22;
  key.shadow.camera.bottom = -22;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 70;
  key.shadow.bias = -0.0010;
  key.shadow.normalBias = 0.025;
  scene.add(key);

  // 环境：天蓝 / 地紫
  scene.add(new THREE.HemisphereLight(0x8fa8e0, 0x2a1c4c, 0.40));

  // 轮廓光：青色，从右后勾边
  const rim = new THREE.DirectionalLight(0x4fd6ff, 1.20);
  rim.position.set(13, 8, -14);
  scene.add(rim);

  // 补光：暖色，从右前补一点，避免暗部死黑
  const fill = new THREE.DirectionalLight(0xffd2a8, 0.78);
  fill.position.set(10, 6, 12);
  scene.add(fill);

  /* ---------------- 后处理 ---------------- */
  const scenePass = pass(scene, camera);
  const sceneColor = scenePass.getTextureNode('output');
  const bloomPass = bloom(sceneColor, 0.55, 0.55, 1.05);
  const useBloom = !params.has('nobloom');

  const vig = smoothstep(0.98, 0.30, length(screenUV.sub(0.5)));
  const graded = mix(vec3(0.42), vec3(1.0), vig);
  const finalNode = useBloom ? sceneColor.add(bloomPass).mul(graded) : sceneColor.mul(graded);
  const pipeline = new THREE.RenderPipeline(renderer, finalNode);

  let quality = 'high';

  function applyQuality(keyName) {
    if (!QUALITY[keyName]) return;
    quality = keyName;
    const q = QUALITY[keyName];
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

  /**
   * 依据迷宫尺寸重新取景：略俯视的 3/4 视角。
   * radius 为圆形平台半径，用它来保证整座平台都落在画面里。
   */
  function frameMaze(size, radius) {
    // 45° 方位角：迷宫四角朝向屏幕四边（菱形构图）
    const el = THREE.MathUtils.degToRad(35);
    const az = Math.PI / 4;
    const d = size * 2.86 + 1.5;
    controls.target.set(0, 0.46, 0);
    camera.position.set(
      d * Math.cos(el) * Math.sin(az),
      d * Math.sin(el),
      d * Math.cos(el) * Math.cos(az),
    );
    controls.update();
  }

  function render() {
    if (params.has('direct')) renderer.render(scene, camera);
    else pipeline.render();
  }

  return {
    renderer, scene, camera, controls, pipeline, bloomPass, key, rim,
    get backend() { return backendName; },
    get quality() { return quality; },
    applyQuality, resize, frameMaze, render,
    dispose() { ro.disconnect(); pipeline.dispose?.(); renderer.dispose?.(); },
  };
}
