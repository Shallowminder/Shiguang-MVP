/** Procedural sky (DESIGN_SYSTEM §10): drawn once per resize on Canvas 2D, nothing per frame. */

type Opts = {
  seed: number;
  planet: { x: number; y: number; r: number };
  rim: { color: string; glow: number; spread: number; haze: number; height: number };
  stars: number;
};

function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** Weak device or ?lite: DPR 1, no drift, solid popovers. */
export function isLite(): boolean {
  if (new URLSearchParams(location.search).has("lite")) return true;
  if ((navigator.hardwareConcurrency || 8) <= 2) return true;
  try {
    const c = document.createElement("canvas");
    return !c.getContext("webgl");
  } catch {
    return true;
  }
}

export function optionsFor(width: number): Opts {
  const narrow = width < 720;
  return {
    seed: 23,
    stars: 0.6,
    planet: { x: 0.62, y: narrow ? 0.8 : 0.74, r: narrow ? 3.2 : 1.55 },
    rim: { color: "#efc49a", glow: 0.3, spread: 0.55, haze: 0.42, height: 0.26 },
  };
}

export function drawSky(base: HTMLCanvasElement, starsCanvas: HTMLCanvasElement, W: number, H: number, lite: boolean) {
  const o = optionsFor(W);
  const dpr = lite ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  for (const c of [base, starsCanvas]) {
    c.width = W * dpr;
    c.height = H * dpr;
    c.style.width = W + "px";
    c.style.height = H + "px";
  }
  const g = base.getContext("2d")!;
  g.scale(dpr, dpr);
  const rnd = prng(o.seed);

  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#030407");
  sky.addColorStop(0.62, "#06070c");
  sky.addColorStop(1, "#0b0a0e");
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  for (const d of [
    { x: 0.3, y: 0.78, r: 0.6, c: "#3a2a22", a: 0.18 },
    { x: 0.85, y: 0.15, r: 0.4, c: "#1b2030", a: 0.12 },
  ]) {
    const rg = g.createRadialGradient(d.x * W, d.y * H, 0, d.x * W, d.y * H, d.r * W);
    rg.addColorStop(0, rgba(d.c, d.a));
    rg.addColorStop(1, rgba(d.c, 0));
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);
  }

  const R = o.planet.r * W;
  const cx = o.planet.x * W;
  const cy = o.planet.y * H + R;
  const hy = (x: number) => {
    const dx = x - cx;
    return Math.abs(dx) >= R ? H + 10 : cy - Math.sqrt(R * R - dx * dx);
  };
  const rim = o.rim;
  const gx = rim.glow * W;
  const gy = hy(gx);
  // Haze: ring gradient masked by a radial falloff, drawn offscreen to avoid banding.
  const h = rim.height * H;
  const off = document.createElement("canvas");
  off.width = W * dpr;
  off.height = H * dpr;
  const og = off.getContext("2d")!;
  og.scale(dpr, dpr);
  const ring = og.createRadialGradient(cx, cy, R, cx, cy, R + h);
  ring.addColorStop(0, rgba(rim.color, rim.haze));
  ring.addColorStop(0.12, rgba(rim.color, rim.haze * 0.55));
  ring.addColorStop(0.4, rgba(rim.color, rim.haze * 0.18));
  ring.addColorStop(1, rgba(rim.color, 0));
  og.fillStyle = ring;
  og.fillRect(0, 0, W, H);
  og.globalCompositeOperation = "destination-in";
  const fall = og.createRadialGradient(gx, gy, 0, gx, gy, rim.spread * W);
  fall.addColorStop(0, "rgba(0,0,0,1)");
  fall.addColorStop(0.5, "rgba(0,0,0,.45)");
  fall.addColorStop(1, "rgba(0,0,0,.08)");
  og.fillStyle = fall;
  og.fillRect(0, 0, W, H);
  g.drawImage(off, 0, 0, W, H);

  const body = g.createRadialGradient(gx, gy, 0, gx, gy + R * 0.4, R * 1.1);
  body.addColorStop(0, "#141114");
  body.addColorStop(0.35, "#060609");
  body.addColorStop(1, "#060609");
  g.fillStyle = body;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.fill();
  const inner = g.createRadialGradient(gx, gy, 0, gx, gy, rim.spread * W * 0.7);
  inner.addColorStop(0, rgba(rim.color, 0.1));
  inner.addColorStop(1, rgba(rim.color, 0));
  g.save();
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = inner;
  g.lineWidth = 60;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  const line = g.createRadialGradient(gx, gy, 0, gx, gy, rim.spread * W);
  line.addColorStop(0, rgba("#ffffff", 0.9));
  line.addColorStop(0.08, rgba(rim.color, 0.75));
  line.addColorStop(0.5, rgba(rim.color, 0.18));
  line.addColorStop(1, rgba(rim.color, 0.03));
  g.strokeStyle = line;
  g.lineWidth = 1.2;
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.stroke();

  // Dither noise kills banding in near-black gradients.
  const n = document.createElement("canvas");
  n.width = n.height = 96;
  const ng = n.getContext("2d")!;
  const id = ng.createImageData(96, 96);
  for (let i = 0; i < id.data.length; i += 4) {
    const v = rnd() * 255;
    id.data[i] = id.data[i + 1] = id.data[i + 2] = v;
    id.data[i + 3] = 7;
  }
  ng.putImageData(id, 0, 0);
  g.fillStyle = g.createPattern(n, "repeat")!;
  g.fillRect(0, 0, W, H);

  const s = starsCanvas.getContext("2d")!;
  s.scale(dpr, dpr);
  const count = Math.round(((W * H) / 10000) * o.stars);
  const tints = ["#ffffff", "#dfe8ff", "#fff3e2", "#cfdcff"];
  for (let i = 0; i < count; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    if (y > hy(x) - 2) continue;
    const m = Math.pow(rnd(), 3.2);
    const r = 0.35 + m * 1.15;
    const a = 0.18 + m * 0.7;
    const ext = Math.min(1, Math.max(0.15, (hy(x) - y) / (H * 0.25)));
    s.fillStyle = rgba(tints[(rnd() * 4) | 0], a * ext);
    s.beginPath();
    s.arc(x, y, r, 0, Math.PI * 2);
    s.fill();
    if (m > 0.55) {
      const hg = s.createRadialGradient(x, y, 0, x, y, r * 6);
      hg.addColorStop(0, rgba("#dfe8ff", 0.12 * ext));
      hg.addColorStop(1, rgba("#dfe8ff", 0));
      s.fillStyle = hg;
      s.fillRect(x - r * 6, y - r * 6, r * 12, r * 12);
    }
  }
}
