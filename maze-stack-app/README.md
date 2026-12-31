# 迷宫 · 栈 可视化教学应用

用「栈 + 回溯」求解迷宫的课堂演示工具，含 2D 与 3D 两个版本。

| 版本 | 入口 | 说明 |
|---|---|---|
| 2D（原版） | `index.html` | 单文件、零依赖；导读 / 模拟器 / 栈操作 / 理论 / 练习 五个标签页 |
| 3D（新增） | `maze3d.html` | Three.js r188 + **WebGPU + TSL**，实时辉光、栈塔、探路者 |

## 运行

ES Module 不能通过 `file://` 打开，需起一个静态服务：

```bash
cd maze-stack-app
python -m http.server 8080
# 2D： http://127.0.0.1:8080/index.html
# 3D： http://127.0.0.1:8080/maze3d.html
```

浏览器不支持 WebGPU 时，3D 版自动回退到 WebGL2 后端（同一套 TSL 代码），
页面右上角会显示当前后端。

## 3D 版特性

![粒子与光效预览](docs/img/maze3d-particles.png)

- **栈塔**：迷宫左侧，每层栈元素一块发光板，入栈落入、出栈上浮消失；高度随最大栈深自适应。
- **探路者**：悬浮在栈顶格上方的光球 + 垂光 + 地面扫描环。
- **路径着色**：当前栈（青色）、死路（琥珀）、最终路径（亮青）、起终点（绿 / 粉）。
- **粒子系统**：环境光尘、探路者拖尾、入栈 / 出栈爆散、到达终点的金色爆散与冲击波、沿最终路径流动的光点、起终点光柱微粒。
- **光效**：自迷宫中心向外扩散的行进光波（同时扫过地板与墙体）、起终点光柱。
- **时间轴**：播放 / 暂停 / 单步 / 拖动进度 / 0.25×–4× 调速。
- **交互**：OrbitControls 旋转缩放、画质三档、环绕模式、复位视角。
- **键盘**：`空格` 播放暂停、`→` 单步、`R` 重置、`N` 新迷宫。

### 目录

```
maze3d.html            3D 版入口（HUD + importmap）
src3d/
  main.js              装配：算法 → 时间轴 → 渲染 / HUD
  sim/maze.js          迷宫生成（递归回溯）+ 最远点终点
  sim/solver.js        栈式求解 → 事件流 + 状态重建
  core/timeline.js     时间轴游标
  render/scene.js      渲染器 / 相机 / 灯光 / 后处理 / 画质
  render/mazeView.js   实例化地板与墙体、TSL 棱边发光、起终点光柱
  render/stackView.js  栈塔
  render/agentView.js  探路者
  render/particleView.js 粒子层（实例化 Sprite + TSL，含冲击波环）
  ui/hud.js            栈列表 / 统计 / 日志 / 控件绑定
vendor/three/          three r188 本地化（离线可用，无需构建）
docs/                  3D 模拟器技术调研与实施规划（含踩坑记录）
proto3d/               技术验证原型
```

### 调试开关

- `maze3d.html?debug=1`：把内部对象挂到 `window.__dbg`
- `maze3d.html?direct=1`：跳过 RenderPipeline，直接 `renderer.render`
- `maze3d.html?nobloom=1`：关闭辉光合成
- `maze3d.html?nowave=1`：关闭地板 / 墙体的行进光波
- `maze3d.html?agentlight=1`：启用探路者点光（⚠️ WebGL2 回退后端下会整场景变黑，仅 WebGPU 环境可用）

## 部署

`deploy.py` / `deploy_gh.py` 是早期「单文件 index.html」的部署脚本。
3D 版是多文件（含 `vendor/`），需要整目录上传或走仓库 Pages，不能只传单个 HTML。

## 其他

`src/`、`package.json`、`vite.config.ts` 是早期 React + Vite 脚手架遗留，
2D / 3D 两个页面都**不依赖**它，纯静态即可运行。
