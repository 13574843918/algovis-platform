/**
 * HUD：把模拟状态映射到 DOM（控制中心 / 调用栈 / 任务日志 / 实时统计 / 星图摘要）。
 * 只做展示与事件转发，不含任何模拟逻辑。
 */

const MAX_LOG = 120;
const MAX_STACK_ROWS = 60;
const SIZE_LABELS = ['11 × 11', '15 × 15', '21 × 21'];
const DIR_TXT = ['向上', '向右', '向下', '向左'];

const pad = (n) => String(n).padStart(2, '0');
const stamp = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

export class Hud {
  constructor(handlers = {}) {
    this.h = handlers;
    const $ = (id) => document.getElementById(id);

    this.el = {
      backend: $('backendBadge'), fps: $('fpsBadge'),
      btnPlay: $('btnPlay'), btnPause: $('btnPause'), btnStep: $('btnStep'), btnReset: $('btnReset'),
      btnNew: $('btnNew'), size: $('size'), sizeVal: $('sizeVal'), speed: $('speed'), speedVal: $('speedVal'),
      algo: $('algo'), statusMain: $('statusMain'), statusSub: $('statusSub'),
      stackList: $('stackList'), stackDepth: $('stackDepth'),
      sVisited: $('sVisited'), sPush: $('sPush'), sPop: $('sPop'),
      sDepth: $('sDepth'), sPath: $('sPath'), sProgress: $('sProgress'),
      logList: $('logList'), logCount: $('logCount'),
      sumStart: $('sumStart'), sumEnd: $('sumEnd'), sumSize: $('sumSize'),
      track: $('track'), fill: $('fill'),
      btnView: $('btnView'), btnOrbit: $('btnOrbit'), quality: $('quality'),
      loading: $('loading'), loadingText: $('loadingText'), loadingErr: $('loadingErr'),
    };

    this._sig = '';
    this._logCount = 0;

    // ---- 控制事件 ----
    this.el.btnPlay.addEventListener('click', () => this.h.onPlay?.());
    this.el.btnPause.addEventListener('click', () => this.h.onPause?.());
    this.el.btnStep.addEventListener('click', () => this.h.onStep?.());
    this.el.btnReset.addEventListener('click', () => this.h.onReset?.());
    this.el.btnNew.addEventListener('click', () => this.h.onNewMaze?.());
    this.el.btnView.addEventListener('click', () => this.h.onView?.());
    this.el.btnOrbit.addEventListener('click', (e) => {
      const on = this.h.onOrbit?.();
      e.currentTarget.classList.toggle('on', !!on);
    });

    const paint = (el) => {
      const p = ((el.value - el.min) / (el.max - el.min)) * 100;
      el.style.setProperty('--p', `${p}%`);
    };
    this.el.speed.addEventListener('input', () => {
      const v = parseFloat(this.el.speed.value);
      this.el.speedVal.textContent = `${v.toFixed(v % 1 ? 2 : 1)}×`;
      paint(this.el.speed);
      this.h.onSpeed?.(v);
    });
    this.el.size.addEventListener('input', () => {
      const i = parseInt(this.el.size.value, 10);
      this.el.sizeVal.textContent = SIZE_LABELS[i];
      paint(this.el.size);
    });
    this.el.size.addEventListener('change', () => this.h.onSize?.(parseInt(this.el.size.value, 10)));
    this.el.quality.addEventListener('change', () => this.h.onQuality?.(this.el.quality.value));
    this.el.track.addEventListener('click', (e) => {
      const r = this.el.track.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      this.h.onSeek?.(ratio);
    });
    paint(this.el.speed);
    paint(this.el.size);
    this.el.sizeVal.textContent = SIZE_LABELS[parseInt(this.el.size.value, 10)];
  }

  hideLoading() {
    this.el.loading.classList.add('hide');
    setTimeout(() => { this.el.loading.style.display = 'none'; }, 520);
  }

  showError(msg) {
    this.el.loadingText.textContent = '初始化失败';
    this.el.loadingErr.hidden = false;
    this.el.loadingErr.textContent = msg;
  }

  setBackend(name) {
    const b = this.el.backend;
    b.textContent = name;
    b.classList.add(name.startsWith('WebGPU') ? 'gpu' : 'fallback');
  }

  setFps(fps) {
    this.el.fps.textContent = `${fps.toFixed(0)} FPS`;
  }

  /** 播放按钮高亮：正在播放亮「开始」，暂停亮「暂停」 */
  setPlaying(p) {
    this.el.btnPlay.classList.toggle('on', p);
    this.el.btnPause.classList.toggle('on', !p);
  }

  /** 当前状态文案 */
  setStatus(main, sub) {
    this.el.statusMain.textContent = main;
    this.el.statusSub.textContent = sub;
  }

  setProgress(cursor, total) {
    const pct = total ? (cursor / total) * 100 : 0;
    this.el.fill.style.width = `${pct}%`;
    this.el.track.dataset.t = `${cursor} / ${total}`;
    this.el.sProgress.textContent = `${Math.round(pct)}%`;
  }

  setStats(s) {
    this.el.sVisited.textContent = s.pushes ?? 0;
    this.el.sPush.textContent = s.pushes ?? 0;
    this.el.sPop.textContent = s.pops ?? 0;
    this.el.sPath.textContent = s.pathLen ?? 0;
    this.el.sDepth.textContent = s.depth ?? 0;
  }

  setSummary(maze) {
    this.el.sumStart.textContent = `(${maze.start[0]}, ${maze.start[1]})`;
    this.el.sumEnd.textContent = `(${maze.end[0]}, ${maze.end[1]})`;
    this.el.sumSize.textContent = `${maze.size} × ${maze.size}`;
  }

  setStack(cells, opts = {}) {
    const done = !!opts.done;
    const sig = `${cells.length}|${cells.length ? cells[cells.length - 1].join(',') : ''}|${done ? 1 : 0}`;
    if (sig === this._sig) return;
    this._sig = sig;

    this.el.stackDepth.textContent = `深度 ${cells.length}`;
    const list = this.el.stackList;

    if (!cells.length) {
      list.innerHTML = '<div class="stack-empty">栈为空（等待入栈）</div>';
      return;
    }

    const from = Math.max(0, cells.length - MAX_STACK_ROWS);
    const frag = document.createDocumentFragment();
    // 栈顶在上：从后往前渲染
    for (let i = cells.length - 1; i >= from; i--) {
      const [r, c] = cells[i];
      const prev = i > 0 ? cells[i - 1] : null;
      let dir = '—';
      if (prev) {
        const d = DIRS_IDX(r - prev[0], c - prev[1]);
        dir = d >= 0 ? DIR_TXT[d] : '—';
      }
      const isTop = i === cells.length - 1;
      let cls = isTop ? 'st-top' : (i === cells.length - 2 ? 'st-pop' : (i < cells.length - 12 ? 'st-old' : ''));
      let chip = isTop ? '探索中' : (i === cells.length - 2 ? '回溯中' : '已访问');
      if (done) {
        cls = isTop ? 'st-top st-done' : 'st-old';
        chip = isTop ? '已到达' : '路径中';
      }

      const d = document.createElement('div');
      d.className = `card ${cls}`;
      d.innerHTML = `<div class="cbody">坐标: <b>(${r}, ${c})</b><br>方向: <b>${dir}</b><br>深度: <b>${i + 1}</b></div><span class="chip">${chip}</span>`;
      frag.appendChild(d);
    }
    list.innerHTML = '';
    list.appendChild(frag);
    list.scrollTop = 0;
  }

  log(type, text) {
    const li = document.createElement('li');
    li.className = type;
    li.textContent = `[${stamp()}] ${text}`;
    const list = this.el.logList;
    list.appendChild(li);
    this._logCount++;
    while (list.children.length > MAX_LOG) list.removeChild(list.firstChild);
    list.scrollTop = list.scrollHeight;
    this.el.logCount.textContent = `${this._logCount} 条`;
  }

  clearLog() {
    this.el.logList.innerHTML = '';
    this._logCount = 0;
    this.el.logCount.textContent = '0 条';
  }
}

/** (dr,dc) → 方向序号（0 上 1 右 2 下 3 左） */
function DIRS_IDX(dr, dc) {
  if (dr === -1 && dc === 0) return 0;
  if (dr === 0 && dc === 1) return 1;
  if (dr === 1 && dc === 0) return 2;
  if (dr === 0 && dc === -1) return 3;
  return -1;
}
