/**
 * 时间轴游标：把「事件流」变成可播放、可暂停、可单步、可拖动的进度。
 * 播放逻辑只负责推进游标，具体状态由 rebuildState() 重放得出。
 */

export class Timeline {
  constructor(events) {
    this.events = events;
    this.total = events.length;
    this.cursor = 0;          // 已发生的事件数
    this.playing = false;
    this.speed = 1;
    this.baseInterval = 520;  // 1× 速度下每条事件的毫秒间隔
    this._acc = 0;
  }

  get done() {
    return this.cursor >= this.total;
  }

  reset() {
    this.cursor = 0;
    this.playing = false;
    this._acc = 0;
  }

  /** 单步：取一条事件 */
  step() {
    if (this.done) return null;
    return this.events[this.cursor++];
  }

  /** 直接跳到第 i 条（i 为已发生条数） */
  seek(i) {
    this.cursor = Math.max(0, Math.min(this.total, i));
    this._acc = 0;
  }

  /** 按真实时间推进，返回本帧内应发生的事件数组 */
  update(dtMs) {
    if (!this.playing) return [];
    const interval = Math.max(12, this.baseInterval / this.speed);
    this._acc += dtMs;
    const out = [];
    let guard = 0;
    while (this._acc >= interval && !this.done && guard++ < 80) {
      this._acc -= interval;
      out.push(this.events[this.cursor++]);
    }
    if (this.done) {
      this.playing = false;
      this._acc = 0;
    }
    return out;
  }
}
