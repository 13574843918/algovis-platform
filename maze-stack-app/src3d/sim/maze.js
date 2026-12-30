/**
 * 迷宫数据模型（纯函数，无 three / DOM 依赖）
 *
 * 语义与原 2D 版保持一致：grid[r][c] === 1 为墙，0 为通路。
 * 迷宫尺寸必须是奇数，保证 (1,1) 起点一定被挖通。
 */

export const PRESETS = {
  easy:   { label: '简单 11×11', size: 11 },
  medium: { label: '标准 15×15', size: 15 },
  hard:   { label: '困难 21×21', size: 21 },
};

/** 递归回溯法生成完美迷宫（任意两点间只有一条通路） */
export function generatePerfectMaze(size, rng = Math.random) {
  const grid = Array.from({ length: size }, () => Array(size).fill(1));

  function carve(r, c) {
    grid[r][c] = 0;
    const dirs = [[0, 2], [0, -2], [2, 0], [-2, 0]];
    for (let i = dirs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [dirs[i], dirs[j]] = [dirs[j], dirs[i]];
    }
    for (const [dr, dc] of dirs) {
      const nr = r + dr, nc = c + dc;
      if (nr > 0 && nr < size - 1 && nc > 0 && nc < size - 1 && grid[nr][nc] === 1) {
        grid[r + dr / 2][c + dc / 2] = 0;
        carve(nr, nc);
      }
    }
  }

  carve(1, 1);
  for (let i = 0; i < size; i++) {
    grid[0][i] = 1; grid[size - 1][i] = 1;
    grid[i][0] = 1; grid[i][size - 1] = 1;
  }
  return grid;
}

/** 取从起点可达的最远格子作为终点，让搜索路径足够长 */
export function farthestCell(grid, size, start) {
  const dist = new Int32Array(size * size).fill(-1);
  const queue = [start];
  dist[start[0] * size + start[1]] = 0;
  let best = start;
  let bestD = 0;
  const DIRS = [[-1, 0], [0, 1], [1, 0], [0, -1]];

  while (queue.length) {
    const [r, c] = queue.shift();
    const d = dist[r * size + c];
    if (d > bestD) { bestD = d; best = [r, c]; }
    for (const [dr, dc] of DIRS) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
      if (grid[nr][nc] !== 0) continue;
      const k = nr * size + nc;
      if (dist[k] !== -1) continue;
      dist[k] = d + 1;
      queue.push([nr, nc]);
    }
  }
  return best;
}

export function createMaze(size) {
  const s = size % 2 === 0 ? size + 1 : size; // 兜底：强制奇数
  const grid = generatePerfectMaze(s);
  const start = [1, 1];
  return { size: s, grid, start, end: farthestCell(grid, s, start) };
}
