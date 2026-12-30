/**
 * 栈式迷宫求解 —— 输出「事件流」，与渲染完全解耦。
 *
 * 事件类型：
 *   { type:'push', cell:[r,c], depth, dir, note }      新格子入栈（前进一步）
 *   { type:'pop',  cell:[r,c], depth, note }           死路回溯，栈顶出栈
 *   { type:'found', cell:[r,c], depth, path:[[r,c]…] } 到达终点
 *   { type:'nosolution', note }                        栈空，无解
 *
 * depth 为该事件发生后的栈深度，便于时间轴直接回放。
 */

export const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]]; // 上 右 下 左
export const DIR_NAMES = ['上', '右', '下', '左'];

export function solveMaze(maze) {
  const { size, grid, start, end } = maze;
  const events = [];
  const stack = [start];
  const dirPointers = [0];
  const visited = new Set([start[0] + ',' + start[1]]);

  let pushes = 1;
  let pops = 0;
  let maxDepth = 1;
  let steps = 0;

  events.push({
    type: 'push', cell: start, depth: 1,
    note: '初始化：起点 (1,1) 入栈',
  });

  while (stack.length) {
    const [r, c] = stack[stack.length - 1];
    steps++;

    if (r === end[0] && c === end[1]) {
      const path = stack.map((p) => [p[0], p[1]]);
      events.push({
        type: 'found', cell: [r, c], depth: stack.length, path,
        note: `到达终点 (${r},${c})！路径长度 ${path.length}`,
      });
      return { events, path, stats: { steps, pushes, pops, maxDepth, pathLen: path.length } };
    }

    let moved = false;
    let d = dirPointers[dirPointers.length - 1] || 0;
    for (; d < 4; d++) {
      const [dr, dc] = DIRS[d];
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      if (grid[nr][nc] !== 0) continue;
      const key = nr + ',' + nc;
      if (visited.has(key)) continue;

      dirPointers[dirPointers.length - 1] = d + 1;
      stack.push([nr, nc]);
      dirPointers.push(0);
      visited.add(key);
      pushes++;
      maxDepth = Math.max(maxDepth, stack.length);
      events.push({
        type: 'push', cell: [nr, nc], depth: stack.length, dir: d,
        note: `向${DIR_NAMES[d]}走 → 入栈 (${nr},${nc})，栈深 ${stack.length}`,
      });
      moved = true;
      break;
    }

    if (!moved) {
      const popped = stack.pop();
      dirPointers.pop();
      pops++;
      events.push({
        type: 'pop', cell: popped, depth: stack.length,
        note: `死路，回溯 → 出栈 (${popped[0]},${popped[1]})，栈深 ${stack.length}`,
      });
    }
  }

  events.push({ type: 'nosolution', note: '栈为空，无解' });
  return { events, path: null, stats: { steps, pushes, pops, maxDepth, pathLen: 0 } };
}

/**
 * 把事件流回放到第 n 条（含前 n 条已发生）时的状态。
 * 事件量级为 O(N²)，整段重放代价可忽略，因此「跳转任意位置」只需重算。
 */
export function rebuildState(events, n) {
  const stack = [];
  const dead = new Set();
  let path = null;
  let noSolution = false;

  for (let i = 0; i < n; i++) {
    const ev = events[i];
    if (!ev) break;
    if (ev.type === 'push') {
      stack.push(ev.cell);
      dead.delete(ev.cell[0] + ',' + ev.cell[1]);
    } else if (ev.type === 'pop') {
      stack.pop();
      dead.add(ev.cell[0] + ',' + ev.cell[1]);
    } else if (ev.type === 'found') {
      path = ev.path;
    } else if (ev.type === 'nosolution') {
      noSolution = true;
    }
  }
  return { stack, dead, path, noSolution };
}

/** 全事件流的最大栈深，用于栈塔高度自适应 */
export function maxDepthOf(events) {
  let m = 1;
  for (const ev of events) if (ev.depth > m) m = ev.depth;
  return m;
}
