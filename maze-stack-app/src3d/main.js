/**
 * 入口：把算法（sim）、时间轴（core）、渲染（render）、界面（ui）接起来。
 *
 * 数据流：
 *   maze ─▶ solveMaze() ─▶ events ─▶ Timeline ─▶ rebuildState() ─▶ 三个视图 + HUD
 */

import * as THREE from 'three/webgpu';
import { createStage } from './render/scene.js';
import { MazeView } from './render/mazeView.js';
import { StackView } from './render/stackView.js';
import { AgentView } from './render/agentView.js';
import { createMaze, PRESETS } from './sim/maze.js';
import { solveMaze, rebuildState, maxDepthOf } from './sim/solver.js';
import { Timeline } from './core/timeline.js';
import { Hud } from './ui/hud.js';

const app = document.getElementById('app');
const canvas = document.getElementById('stage');

let stage, mazeView, stackView, agentView, hud;

const S = {
  maze: null,
  events: [],
  stats: {},
  timeline: null,
  maxDepth: 1,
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
  stackView.layout(maze.size, S.maxDepth);
  agentView.hide();

  const lp = mazeView.labelPositions();
  S.tags.start.copy(lp.start);
  S.tags.end.copy(lp.end);

  stage.frameMaze(maze.size);
  hud.clearLog();
  hud.setStats(stats);
  applyState();

  // 自动开演
  S.timeline.playing = true;
  hud.setPlaying(true);
}

/* ---------------- 状态 → 视图 ---------------- */

function applyState() {
  const tl = S.timeline;
  const st = rebuildState(S.events, tl.cursor);

  mazeView.setState({ stack: st.stack, dead: st.dead, path: st.path });
  stackView.setStack(st.stack);

  const top = st.stack[st.stack.length - 1];
  if (top) agentView.setCell(top[0], top[1], S.maze.size);
  else agentView.hide();

  hud.setStack(st.stack);
  hud.setStats({ ...S.stats, depth: st.stack.length });
  hud.setProgress(tl.cursor, S.events.length);
  document.getElementById('tagStack').textContent = `栈深 ${st.stack.length}`;
}

function logEvent(ev) {
  if (ev.type === 'push') hud.log('push', ev.note);
  else if (ev.type === 'pop') hud.log('pop', ev.note);
  else if (ev.type === 'found') hud.log('found', ev.note);
  else hud.log('end', ev.note);
}

/* ---------------- 控制 ---------------- */

function togglePlay() {
  const tl = S.timeline;
  if (!tl) return;
  if (tl.done) {
    tl.reset();
    hud.clearLog();
    applyState();
  }
  tl.playing = !tl.playing;
  hud.setPlaying(tl.playing);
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
}

function resetRun() {
  const tl = S.timeline;
  if (!tl) return;
  tl.reset();
  hud.clearLog();
  hud.setPlaying(false);
  applyState();
}

function seekRatio(ratio) {
  const tl = S.timeline;
  if (!tl) return;
  tl.playing = false;
  hud.setPlaying(false);
  hud.clearLog();
  tl.seek(Math.round(ratio * S.events.length));
  applyState();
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
let fpsAcc = 0, fpsN = 0;

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);

  const evs = S.timeline.update(dt * 1000);
  if (evs.length) {
    for (const ev of evs) logEvent(ev);
    applyState();
    if (S.timeline.done) hud.setPlaying(false);
  }

  stage.controls.update();
  mazeView.update(dt);
  stackView.update(dt);
  agentView.update(dt);

  placeTag(document.getElementById('tagStart'), S.tags.start);
  placeTag(document.getElementById('tagEnd'), S.tags.end);
  placeTag(document.getElementById('tagStack'), stackView.getTopWorld());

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
    onPlay: togglePlay,
    onStep: stepOnce,
    onReset: resetRun,
    onSeek: seekRatio,
    onSpeed: (v) => { if (S.timeline) S.timeline.speed = v; },
    onSize: (key) => loadMaze(key),
    onNewMaze: () => loadMaze(hud.el.size.value),
    onQuality: (key) => stage.applyQuality(key),
    onView: () => stage.frameMaze(S.maze.size),
    onOrbit: () => {
      stage.controls.autoRotate = !stage.controls.autoRotate;
      stage.controls.autoRotateSpeed = 0.9;
      return stage.controls.autoRotate;
    },
  });

  hud.setBackend(stage.backend);

  mazeView = new MazeView(stage.scene);
  stackView = new StackView(stage.scene);
  agentView = new AgentView(stage.scene);

  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); stepOnce(); }
    else if (e.key === 'r' || e.key === 'R') resetRun();
    else if (e.key === 'n' || e.key === 'N') loadMaze(hud.el.size.value);
  });

  loadMaze('medium');
  hud.hideLoading();
  frame();

  // 调试入口：?debug=1 时把内部对象挂到 window，便于在控制台里检查状态
  if (new URLSearchParams(location.search).has('debug')) {
    window.__dbg = { stage, mazeView, stackView, agentView, S, THREE, applyState };
  }
}

boot().catch((err) => {
  console.error(err);
  const t = document.getElementById('loadingText');
  const e = document.getElementById('loadingErr');
  if (t) t.textContent = '初始化失败';
  if (e) { e.hidden = false; e.textContent = `${err?.message || err}`; }
});
