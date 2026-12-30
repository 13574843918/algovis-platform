/**
 * HUD：把模拟状态映射到 DOM（栈列表、统计、日志、进度、控制按钮）。
 * 只做展示与事件转发，不含任何模拟逻辑。
 */

const MAX_LOG = 120;
const MAX_STACK_ROWS = 60;

export class Hud {
  constructor(handlers = {}) {
    this.h = handlers;
    const $ = (id) => document.getElementById(id);

    this.el = {
      backend: $('backendBadge'), fps: $('fpsBadge'),
      stackList: $('stackList'), stackDepth: $('stackDepth'),
      sPush: $('sPush'), sPop: $('sPop'), sMax: $('sMax'), sPath: $('sPath'),
      statCursor: $('statCursor'),
      logList: $('logList'), logCount: $('logCount'),
      track: $('track'), fill: $('fill'), progressText: $('progressText'),
      btnPlay: $('btnPlay'), btnStep: $('btnStep'), btnReset: $('btnReset'),
      speed: $('speed'), speedVal: $('speedVal'),
      size: $('size'), btnNew: $('btnNew'),
      quality: $('quality'), btnView: $('btnView'), btnOrbit: $('btnOrbit'),
      loading: $('loading'), loadingText: $('loadingText'), loadingErr: $('loadingErr'),
    };

    this._sig = '';
    this._logCount = 0;

    // ---- 控制事件 ----
    this.el.btnPlay.addEventListener('click', () => this.h.onPlay?.());
    this.el.btnStep.addEventListener('click', () => this.h.onStep?.());
    this.el.btnReset.addEventListener('click', () => this.h.onReset?.());
    this.el.btnNew.addEventListener('click', () => this.h.onNewMaze?.());
    this.el.btnView.addEventListener('click', () => this.h.onView?.());
    this.el.btnOrbit.addEventListener('click', (e) => {
      const on = this.h.onOrbit?.();
      e.currentTarget.classList.toggle('on', !!on);
    });
    this.el.speed.addEventListener('input', () => {
      const v = parseFloat(this.el.speed.value);
      this.el.speedVal.textContent = `${v}×`;
      this.h.onSpeed?.(v);
    });
    this.el.size.addEventListener('change', () => this.h.onSize?.(this.el.size.value));
    this.el.quality.addEventListener('change', () => this.h.onQuality?.(this.el.quality.value));
    this.el.track.addEventListener('click', (e) => {
      const r = this.el.track.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
      this.h.onSeek?.(ratio);
    });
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

  setPlaying(p) {
    this.el.btnPlay.textContent = p ? '⏸ 暂停' : '▶ 播放';
  }

  setProgress(cursor, total) {
    const pct = total ? (cursor / total) * 100 : 0;
    this.el.fill.style.width = `${pct}%`;
    this.el.progressText.textContent = `${cursor} / ${total}`;
    this.el.statCursor.textContent = `${cursor} / ${total}`;
  }

  setStats(s) {
    this.el.sPush.textContent = s.pushes ?? 0;
    this.el.sPop.textContent = s.pops ?? 0;
    this.el.sMax.textContent = s.maxDepth ?? 0;
    this.el.sPath.textContent = s.pathLen ?? 0;
  }

  setStack(cells) {
    const sig = `${cells.length}|${cells.length ? cells[cells.length - 1].join(',') : ''}`;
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
    for (let i = from; i < cells.length; i++) {
      const [r, c] = cells[i];
      const d = document.createElement('div');
      d.className = 'item' + (i === cells.length - 1 ? ' top' : '') + (i < cells.length - 12 ? ' old' : '');
      d.innerHTML = `<span class="idx">#${i + 1}</span><span class="pos">(${r},${c})</span>`;
      frag.appendChild(d);
    }
    list.innerHTML = '';
    list.appendChild(frag);
  }

  log(type, text) {
    const li = document.createElement('li');
    li.className = type;
    li.textContent = text;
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
