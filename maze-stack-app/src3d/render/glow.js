/**
 * 柔光贴图工厂：径向渐变（中心白 → 边缘透明）。
 * 给 Sprite 用，配合加色混合得到"光晕 / 光柱"，比圆柱体体积光可靠得多
 * （圆柱的法线在俯视角下与视线几乎垂直，法线衰减会让它彻底不可见）。
 */

import * as THREE from 'three/webgpu';

let _tex = null;

export function makeGlowTexture() {
  if (_tex) return _tex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0.00, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.62)');
  grd.addColorStop(0.42, 'rgba(255,255,255,0.20)');
  grd.addColorStop(1.00, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  _tex = new THREE.CanvasTexture(c);
  _tex.colorSpace = THREE.SRGBColorSpace;
  return _tex;
}
