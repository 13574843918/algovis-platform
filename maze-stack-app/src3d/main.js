/**
 * 入口：把算法（sim）、时间轴（core）、渲染（render）、界面（ui）接起来。
 *
 * 数据流：
 *   maze ─▶ solveMaze() ─▶ events ─▶ Timeline ─▶ rebuildState() ─▶ 视图 + HUD
 */

import * as THREE from 'three/webgpu';
import { createStage } from './render/scene.js';
import { MazeView } from './render/mazeView.js';
import { AgentView } from './render/agentView.js';
import { ParticleView } from './render/particleView.js';
import { createMaze, PRESETS } from './sim/maze.js';
import { solveMaze, rebuildState, maxDepthOf } from './sim/solver.js';
import { Timeline } from './core/timeline.js';
import { Hud } from './ui/hud.js';

const app = document.getElementById('app');
const canvas = document.getElementById('stage');

/** 规模滑块的序号 → 预设键 */
const SIZE_KEYS = ['easy', 'medium', 'hard'];

let stage, mazeView, agentView, particleView, hud;

const S = {
  maze: null,
  events: [],
  stats: {},
  timeline: null,
  maxDepth: 1,
  path: null,
  tags: { start: new THREE.Vector3(), end: new THREE.Vector3() },
};

/* ---------------- 迷宫装载 ---------------- */

function loadMaze(presetKey = 'medium') {
  const preset = PRESETS[presetKey] || PRESETS.medium;
  const maze = createMaze(preset.size);
  const { events, stats } = solveMaze(maze);

  S.maze = maze;
  S.events = events;
  S.stats = stats;
  S.maxDepth = maxDepthOf(events);
  S.timeline = new Timeline(events);
  S.timeline.speed = parseFloat(hud.el.speed.value) || 1;

  mazeView.build(maze);
  agentView.hide();
  particleView.build(maze);

  const lp = mazeView.labelPositions();
  S.tags.start.copy(lp.start);
  S.tags.end.copy(lp.end);

  stage.frameMaze(maze.size, mazeView.radius);
  hud.clearLog();
  hud.setSummary(maze);
  hud.setStats({ pushes: 0, pops: 0, depth: 0, pathLen: 0 });
  applyState();

  // 自动开演
  S.timeline.playing = true;
  hud.setPlaying(true);
  hud.setStatus('探索中…', '正在遍历新的节点');
}

/* ---------------- 状态 → 视图 ---------------- */

function applyState() {
  const tl = S.timeline;
  const st = rebuildState(S.events, tl.cursor);

  mazeView.setState({ stack: st.stack, dead: st.dead, path: st.path });
  S.path = st.path;
  particleView.setPath(st.path);

  const top = st.stack[st.stack.length - 1];
  if (top) agentView.setCell(top[0], top[1], S.maze.size);
  else agentView.hide();

  hud.setStack(st.stack, { done: tl.done && !!st.path });
  hud.setStats(liveStats(st));
  hud.setProgress(tl.cursor, S.events.length);
}

/** 当前游标处的实时统计（入栈/出栈/访问数按已发生事件累计） */
function liveStats(st) {
  const n = S.timeline.cursor;
  let pushes = 0, pops = 0;
  for (let i = 0; i < n; i++) {
    const t = S.events[i].type;
    if (t === 'push') pushes++;
    else if (t === 'pop') pops++;
  }
  return {
    pushes, pops,
    depth: st.stack.length,
    pathLen: st.path ? st.path.length : 0,
    steps: S.stats.steps || 0,
  };
}

function updateStatus() {
  const tl = S.timeline;
  if (!tl) return;
  if (tl.done) {
    if (S.stats.pathLen) hud.setStatus('已找到路径', `路径长度 ${S.stats.pathLen} · 点「重置」可重放`);
    else hud.setStatus('无解', '栈已清空，未找到通路');
  } else if (tl.playing) {
    hud.setStatus('探索中…', '正在遍历新的节点');
  } else {
    hud.setStatus('已暂停', '空格继续，或用「单步」逐步推进');
  }
}

function logEvent(ev) {
  const half = (S.maze.size - 1) / 2;
  const x = ev.cell ? ev.cell[1] - half : 0;
  const z = ev.cell ? ev.cell[0] - half : 0;

  if (ev.type === 'push') {
    hud.log('push', ev.note);
    particleView.burstPush(x, 1.0, z);
  } else if (ev.type === 'pop') {
    hud.log('pop', ev.note);
    particleView.burstPop(x, 1.0, z);
  } else if (ev.type === 'found') {
    hud.log('found', ev.note);
    particleView.burstFound(x, 1.3, z);
  } else {
    hud.log('end', ev.note);
    particleView.burstNoSolution(0, 1.2, 0);
  }
}

/* ---------------- 控制 ---------------- */

function play() {
  const tl = S.timeline;
  if (!tl) return;
  if (tl.done) { tl.reset(); hud.clearLog(); applyState(); }
  tl.playing = true;
  hud.setPlaying(true);
  updateStatus();
}

function pause() {
  const tl = S.timeline;
  if (!tl) return;
  tl.playing = false;
  hud.setPlaying(false);
  updateStatus();
}

function togglePlay() {
  const tl = S.timeline;
  if (!tl) return;
  if (tl.playing) pause(); else play();
}

function stepOnce() {
  const tl = S.timeline;
  if (!tl) return;
  tl.playing = false;
  hud.setPlaying(false);
  const ev = tl.step();
  if (!ev) return;
  logEvent(ev);
  applyState();
  updateStatus();
}

function resetRun() {
  const tl = S.timeline;
  if (!tl) return;
  tl.reset();
  hud.clearLog();
  hud.setPlaying(false);
  applyState();
  updateStatus();
}

function seekRatio(ratio) {
  const tl = S.timeline;
  if (!tl) return;
  tl.playing = false;
  hud.setPlaying(false);
  hud.clearLog();
  tl.seek(Math.round(ratio * S.events.length));
  applyState();
  updateStatus();
}

/* ---------------- 标签投影 ---------------- */

const _v = new THREE.Vector3();
function placeTag(el, vec) {
  _v.copy(vec).project(stage.camera);
  const w = app.clientWidth, h = app.clientHeight;
  const x = (_v.x * 0.5 + 0.5) * w;
  const y = (-_v.y * 0.5 + 0.5) * h;
  el.style.transform = `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  el.style.opacity = _v.z > 1 ? '0' : '1';
}

/* ---------------- 主循环 ---------------- */

const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0, elapsed = 0;

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  const evs = S.timeline.update(dt * 1000);
  if (evs.length) {
    for (const ev of evs) logEvent(ev);
    applyState();
    if (S.timeline.done) { hud.setPlaying(false); updateStatus(); }
  }

  stage.controls.update();
  mazeView.update(dt);
  agentView.update(dt);
  particleView.update(dt, elapsed, {
    agent: agentView.visible ? agentView.pos : null,
    flowing: !!S.path,
  });

  placeTag(document.getElementById('tagStart'), S.tags.start);
  placeTag(document.getElementById('tagEnd'), S.tags.end);

  stage.render();

  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 0.5) {
    hud.setFps(fpsN / fpsAcc);
    fpsAcc = 0; fpsN = 0;
  }
}

/* ---------------- 启动 ---------------- */

async function boot() {
  stage = await createStage({ canvas, container: app });

  hud = new Hud({
    onPlay: play,
    onPause: pause,
    onStep: stepOnce,
    onReset: resetRun,
    onSeek: seekRatio,
    onSpeed: (v) => { if (S.timeline) S.timeline.speed = v; },
    onSize: (idx) => loadMaze(SIZE_KEYS[idx] || 'medium'),
    onNewMaze: () => loadMaze(SIZE_KEYS[parseInt(hud.el.size.value, 10)] || 'medium'),
    onQuality: (key) => stage.applyQuality(key),
    onView: () => stage.frameMaze(S.maze.size, mazeView.radius),
    onOrbit: () => {
      stage.controls.autoRotate = !stage.controls.autoRotate;
      stage.controls.autoRotateSpeed = 0.9;
      return stage.controls.autoRotate;
    },
  });

  hud.setBackend(stage.backend);

  // ?quality=low|medium|high 以指定画质启动
  const qParam = new URLSearchParams(location.search).get('quality');
  if (qParam && ['high', 'medium', 'low'].includes(qParam)) {
    hud.el.quality.value = qParam;
    stage.applyQuality(qParam);
  }

  mazeView = new MazeView(stage.scene);
  agentView = new AgentView(stage.scene);
  particleView = new ParticleView(stage.scene);

  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); stepOnce(); }
    else if (e.key === 'r' || e.key === 'R') resetRun();
    else if (e.key === 'n' || e.key === 'N') loadMaze(SIZE_KEYS[parseInt(hud.el.size.value, 10)] || 'medium');
  });

  loadMaze('medium');
  hud.hideLoading();
  frame();

  // 调试入口：?debug=1 时把内部对象挂到 window，便于在控制台里检查状态
  if (new URLSearchParams(location.search).has('debug')) {
    window.__dbg = { stage, mazeView, agentView, particleView, S, THREE, applyState };
  }
}

boot().catch((err) => {
  console.error(err);
  const t = document.getElementById('loadingText');
  const e = document.getElementById('loadingErr');
  if (t) t.textContent = '初始化失败';
  if (e) { e.hidden = false; e.textContent = `${err?.message || err}`; }
});
