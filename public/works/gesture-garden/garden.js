(function () {
  'use strict';

  const $ = function (id) { return document.getElementById(id); };
  const video = $('camera');
  const stage = $('stage');
  const canvas = $('gardenCanvas');
  let ctx = canvas.getContext('2d');
  // 已完成的植物会烘焙到这一层静态画布上：省掉每帧重复的阴影/曲线计算，
  // 画面能保留很多株也不掉帧
  const layer = document.createElement('canvas');
  const lctx = layer.getContext('2d');
  const overlay = $('startOverlay');
  const startBtn = $('startBtn');
  const demoBtn = $('demoBtn');
  const note = $('startNote');
  const hint = $('hint');
  const statusText = $('statusText');
  const statusDot = $('statusDot');
  const fpsEl = $('fps');
  const countEl = $('count');
  const toolEl = $('currentTool');
  const tools = $('tools');
  const toast = $('toast');
  const soundBtn = $('soundBtn');

  const state = {
    started: false,
    demo: false,
    hands: null,
    busy: false,
    pinch: false,
    pinchFrames: 0,
    releaseFrames: 0,
    lastActionTime: 0,
    gesture: 'none',
    hand: null,
    tip: null,
    pinchPoint: null,
    tool: 'flower',
    hoverBtn: null,
    hoverSince: 0,
    pickedBtn: null,
    strokes: [],
    current: null,
    mouseDrawing: false,
    frames: 0,
    fpsTime: performance.now(),
    lastTime: performance.now(),
    toastTimer: null
  };

  const COLORS = {
    stem: '#8BF58A',
    stemSoft: '#5CE08F',
    leaf: '#4FE3A8',
    blue: '#5B7FFF',
    blueLight: '#8FB4FF',
    violet: '#A77BFF',
    white: '#F6FAFF',
    pink: '#FF8FC7',
    cyan: '#7CE8FF',
    gold: '#FFD88A'
  };

  // 当前配色主题：预览页用 ?theme= 指定，正式页用用户选择后保存的主题
  const THEME = (window.GardenThemes ? window.GardenThemes.getTheme() : null) || {
    id: 'candy', name: '糖霜花仙', bg: ['#2b1b3d', '#141026'], hand: '#FFD9F2',
    tools: {}
  };
  function pal(type) {
    return (THEME.tools && THEME.tools[type]) || THEME.tools.flower || {
      stem: COLORS.stem, leaf: COLORS.leaf, main: COLORS.blue,
      accent: COLORS.white, glow: COLORS.cyan, extra: COLORS.pink, body: COLORS.white
    };
  }
  if (stage) {
    stage.style.setProperty('--garden-glow', THEME.bg[0]);
    stage.style.setProperty('--garden-bg', THEME.bg[1]);
  }

  const TOOL_NAMES = {
    clear: '清空',
    pearl: '珍珠',
    flower: '小花',
    grass: '小草',
    vine: '藤蔓',
    branch: '花枝',
    butterfly: '蝴蝶'
  };

  /* ---------- 画布与坐标 ---------- */

  // 临时切换绘制目标（烘焙静态层时用）
  function withCtx(target, fn) {
    const prev = ctx;
    ctx = target;
    try { fn(); } finally { ctx = prev; }
  }

  function clearLayer() {
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, layer.width, layer.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layer.width = canvas.width;
    layer.height = canvas.height;
    clearLayer();
    state.w = w;
    state.h = h;
    // 窗口尺寸变了，把已完成的植物重新烘焙到新尺寸的静态层
    state.strokes.forEach(function (plant) {
      if (plant.baked) {
        plant.baked = false;
        withCtx(lctx, function () { plant.draw(0); });
        plant.baked = true;
      }
    });
  }

  function mapPoint(lm) {
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const cw = state.w;
    const ch = state.h;
    const scale = Math.max(cw / vw, ch / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const ox = (cw - dw) / 2;
    const oy = (ch - dh) / 2;
    return {
      x: ox + (1 - lm.x) * dw,
      y: oy + lm.y * dh
    };
  }

  /* ---------- 绘制工具 ---------- */

  function glow(color, blur) {
    ctx.shadowColor = color;
    ctx.shadowBlur = blur;
  }

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function mixHex(a, b, t) {
    function parse(h) {
      h = String(h).replace('#', '');
      if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    const A = parse(a);
    const B = parse(b);
    const k = clamp01(t);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * k) + ',' +
      Math.round(A[1] + (B[1] - A[1]) * k) + ',' +
      Math.round(A[2] + (B[2] - A[2]) * k) + ')';
  }

  // 端点保留的 Chaikin 平滑：把手部离散点变成真正顺滑的曲线，去掉折角
  function smoothPolyline(points, iterations) {
    let pts = points;
    for (let it = 0; it < iterations; it++) {
      if (pts.length < 3) break;
      const out = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i];
        const q = pts[i + 1];
        out.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
        out.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    return pts;
  }

  // 舒展的缓出曲线：没有回弹过冲，花瓣像慢慢打开而不是弹出来
  function easeOutCubic(x) {
    return 1 - Math.pow(1 - clamp01(x), 3);
  }

  // 去掉手抖造成的小折点：只保留间隔足够远的点，避免后续平滑被碎点带歪
  function simplifyPath(points, tolerance) {
    if (points.length < 3) return points.slice();
    const tol = tolerance || 9;
    const out = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
      const last = out[out.length - 1];
      if (Math.hypot(points[i].x - last.x, points[i].y - last.y) >= tol) out.push(points[i]);
    }
    out.push(points[points.length - 1]);
    return out;
  }

  // Catmull-Rom 插值：把手部离散点重采样成 C1 连续的曲线，彻底消除折角
  function splinePoints(points, step) {
    const n = points.length;
    if (n < 3) return points.slice();
    const st = step || 9;
    const out = [points[0]];
    for (let i = 0; i < n - 1; i++) {
      const p0 = points[i - 1] || points[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[i + 2] || points[i + 1];
      const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const seg = Math.max(1, Math.min(12, Math.ceil(len / st)));
      for (let k = 1; k <= seg; k++) {
        const t = k / seg;
        const t2 = t * t;
        const t3 = t2 * t;
        out.push({
          x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
        });
      }
    }
    return out;
  }

  // 两点之间带弧度的曲线：用于"从土里探出到手指"的胚轴和侧生草叶
  function curveBetween(a, b, bow, count) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const cx = (a.x + b.x) / 2 + nx * bow;
    const cy = (a.y + b.y) / 2 + ny * bow;
    const n = count || Math.max(4, Math.min(16, Math.round(len / 24)));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      out.push({
        x: u * u * a.x + 2 * u * t * cx + t * t * b.x,
        y: u * u * a.y + 2 * u * t * cy + t * t * b.y
      });
    }
    return out;
  }

  // 两端切线可控的三次贝塞尔：起点朝上破土、终点顺着手势方向，
  // 这样胚轴和手绘轨迹接上时不会出现折角
  function curveThrough(a, b, dirA, dirB, count) {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const k = len * 0.45;
    const c1 = { x: a.x + dirA.x * k, y: a.y + dirA.y * k };
    const c2 = { x: b.x - dirB.x * k, y: b.y - dirB.y * k };
    const n = count || Math.max(6, Math.min(22, Math.round(len / 22)));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const u = 1 - t;
      out.push({
        x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x,
        y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y
      });
    }
    return out;
  }

  // 按弧长截取前一段：让茎像芽一样"长"出来，而不是整根瞬间出现
  function partialPath(points, fraction) {
    if (points.length < 2) return points.slice();
    const m = pathMetrics(points);
    if (m.total < 1) return points.slice();
    const target = clamp01(fraction) * m.total;
    const out = [points[0]];
    let acc = 0;
    for (let i = 0; i < m.seg.length; i++) {
      if (acc + m.seg[i] >= target) {
        const f = m.seg[i] ? (target - acc) / m.seg[i] : 0;
        out.push({
          x: points[i].x + (points[i + 1].x - points[i].x) * f,
          y: points[i].y + (points[i + 1].y - points[i].y) * f
        });
        return out;
      }
      acc += m.seg[i];
      out.push(points[i + 1]);
    }
    return out;
  }

  // 植物感的核心：沿法线做"越往上越偏"的二次弯曲 + 极缓的呼吸摆动，
  // 代替原来整体线性平移（那会让茎像被斜切的直棍）
  function organicBend(pts, time, stroke) {
    if (pts.length < 3) return pts;
    const m = pathMetrics(pts);
    if (m.total < 8) return pts;
    const phase = stroke.phase;
    const dir = phase > Math.PI ? 1 : -1;
    const leanAmp = Math.min(16, m.total * 0.075) * dir;
    const swayAmp = stroke.baked ? 0 : (stroke.active ? stroke.swayAmp * 0.3 : stroke.swayAmp);
    const swayPhase = Math.sin(time * 0.00085 + phase);
    const out = [pts[0]];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      acc += m.seg[i - 1];
      const f = acc / m.total;
      const prev = pts[i - 1];
      const next = pts[Math.min(i + 1, pts.length - 1)];
      const tx = next.x - prev.x;
      const ty = next.y - prev.y;
      const tl = Math.hypot(tx, ty) || 1;
      const nx = -ty / tl;
      const ny = tx / tl;
      // 根部几乎不动，梢部自然外倾；再叠一层沿茎长的 S 形微弯
      const lean = leanAmp * f * f;
      const bow = Math.sin(f * Math.PI * 1.7 + phase) * Math.min(5, m.total * 0.03) * f;
      const sway = swayAmp * swayPhase * f * f;
      const off = lean + bow + sway;
      out.push({ x: pts[i].x + nx * off, y: pts[i].y + ny * off });
    }
    return out;
  }

  function polar(x, y, len, angle) {
    return { x: x + Math.cos(angle) * len, y: y + Math.sin(angle) * len };
  }

  // 用二次贝塞尔把离散的手部轨迹连成平滑曲线
  function drawSmoothPath(points) {
    if (points.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (points.length === 2) {
      ctx.lineTo(points[1].x, points[1].y);
    } else {
      for (let i = 1; i < points.length - 1; i++) {
        const mx = (points[i].x + points[i + 1].x) / 2;
        const my = (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(points[i].x, points[i].y, mx, my);
      }
      ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
    }
    ctx.stroke();
  }

  function drawStem(pts, color, width, blur) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    glow(color, blur);
    drawSmoothPath(pts);
    ctx.restore();
  }

  function smoothstep(a, b, x) {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }

  // 根粗梢细的茎：用带宽度的多边形代替等宽线条，曲线更自然、不呆板
  function drawTaperedStem(pts, metrics, color, lightColor, baseWidth, tipWidth, blur, seed) {
    if (pts.length < 2 || metrics.total < 4) return;
    const n = Math.max(14, Math.min(80, Math.floor(metrics.total / 5)));
    const left = [];
    const right = [];
    for (let i = 0; i <= n; i++) {
      const f = i / n;
      const q = sampleAt(pts, metrics, f);
      let w = baseWidth + (tipWidth - baseWidth) * f;
      w *= 1 + Math.sin(f * 8 + (seed || 0)) * 0.07;
      w *= 1 - smoothstep(0.9, 1, f) * 0.94;
      const nx = Math.cos(q.angle + Math.PI / 2);
      const ny = Math.sin(q.angle + Math.PI / 2);
      left.push({ x: q.x + nx * w / 2, y: q.y + ny * w / 2 });
      right.push({ x: q.x - nx * w / 2, y: q.y - ny * w / 2 });
    }
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i].x, left[i].y);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
    ctx.closePath();
    const top = pts[pts.length - 1];
    const grad = ctx.createLinearGradient(pts[0].x, pts[0].y, top.x, top.y);
    grad.addColorStop(0, color);
    grad.addColorStop(1, lightColor || color);
    ctx.fillStyle = grad;
    glow(color, blur);
    ctx.fill();
    // 中间一道很淡的高光，让茎有圆柱感
    ctx.globalAlpha = 0.28;
    ctx.strokeStyle = lightColor || color;
    ctx.lineWidth = Math.max(0.8, tipWidth * 0.5);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.restore();
  }

  function pathMetrics(points) {
    const seg = [];
    let total = 0;
    for (let i = 1; i < points.length; i++) {
      const d = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      seg.push(d);
      total += d;
    }
    return { seg: seg, total: total };
  }

  // 按弧长比例 t 取曲线上的点及切线方向，用来沿轨迹均匀布置装饰
  function sampleAt(points, metrics, t) {
    if (points.length < 2) return { x: points[0].x, y: points[0].y, angle: 0 };
    const target = clamp01(t) * metrics.total;
    let acc = 0;
    for (let i = 0; i < metrics.seg.length; i++) {
      if (acc + metrics.seg[i] >= target) {
        const f = metrics.seg[i] ? (target - acc) / metrics.seg[i] : 0;
        const a = points[i];
        const b = points[i + 1];
        return {
          x: a.x + (b.x - a.x) * f,
          y: a.y + (b.y - a.y) * f,
          angle: Math.atan2(b.y - a.y, b.x - a.x)
        };
      }
      acc += metrics.seg[i];
    }
    const last = points[points.length - 1];
    return { x: last.x, y: last.y, angle: 0 };
  }

  // bloom: 0 = 花苞，1 = 完全绽放；花瓣依次展开
  function drawPetalFlower(x, y, size, color, rotation, bloom, coreColor, budColor) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    const coreColorUsed = coreColor || COLORS.white;
    const budColorUsed = budColor || COLORS.stem;
    // 只把花瓣尖端提亮一点，保留原本色相，不会整朵发白
    const petalLight = mixHex(color, '#ffffff', 0.36);
    if (b <= 0.015) return;
    ctx.save();
    ctx.translate(x, y);
    if (b < 0.28) {
      const bud = b / 0.28;
      glow(budColorUsed, 10);
      ctx.fillStyle = budColorUsed;
      ctx.beginPath();
      ctx.ellipse(0, -size * 0.18, size * (0.16 + bud * 0.1), size * (0.24 + bud * 0.14), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    glow(color, 14);
    for (let i = 0; i < 5; i++) {
      // 花瓣依次、缓慢地向外舒展，不用回弹过冲，避免"弹出来"的生硬感
      const p = easeOutCubic(clamp01((b - 0.12 - i * 0.08) / 0.78));
      if (p <= 0) continue;
      const distance = size * 0.68 * (0.16 + 0.84 * p);
      const scale = 0.2 + 0.8 * p;
      ctx.save();
      // 开放时带一点旋转，像花瓣慢慢摊开
      ctx.rotate((rotation || 0) + i * Math.PI * 2 / 5 + (1 - p) * 0.42);
      ctx.translate(0, -distance);
      ctx.scale(scale, scale);
      // 花瓣从根部到尖端渐亮，接近参考视频里的蓝紫渐变
      const petalGrad = ctx.createLinearGradient(0, size * 0.8, 0, -size * 0.8);
      petalGrad.addColorStop(0, color);
      petalGrad.addColorStop(0.55, color);
      petalGrad.addColorStop(1, petalLight);
      ctx.fillStyle = petalGrad;
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.38, size * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const core = clamp01((b - 0.55) / 0.45);
    if (core > 0) {
      glow(coreColorUsed, 6);
      ctx.fillStyle = coreColorUsed;
      ctx.globalAlpha = core * 0.92;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.16 * (0.5 + 0.5 * core), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  function drawLeaf(x, y, length, angle, color, bloom) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    if (b <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(b, b);
    glow(color, 7);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * 0.55, -length * 0.34, length, 0);
    ctx.quadraticCurveTo(length * 0.55, length * 0.34, 0, 0);
    ctx.fill();
    ctx.restore();
  }

  // 参考视频里的小卷叶：细长、微弯、带一道叶脉，比对称柳叶更灵动
  function drawCurledLeaf(x, y, len, angle, color, bloom) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    if (b <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(b, b);
    glow(color, 7);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.26, -len * 0.46, len * 0.72, -len * 0.4, len, -len * 0.1);
    ctx.bezierCurveTo(len * 0.68, len * 0.16, len * 0.26, len * 0.1, 0, 0);
    ctx.fill();
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(0.6, len * 0.045);
    ctx.beginPath();
    ctx.moveTo(len * 0.06, 0);
    ctx.quadraticCurveTo(len * 0.48, -len * 0.2, len * 0.9, -len * 0.08);
    ctx.stroke();
    ctx.restore();
  }

  // 宽扁的草叶：沿轨迹生成一条两端收尖的带状叶片，而不是细线草穗
  function drawRibbonBlade(pts, metrics, color, lightColor, bloom, maxWidth, widthFactor, taperStart) {
    if (pts.length < 2 || metrics.total < 6) return;
    // 绘制过程中 bloom=0，也必须实时显示叶片；宽度在松手后略微加粗即可
    const b = clamp01(bloom === undefined ? 1 : bloom);
    const wf = widthFactor === undefined ? 1 : widthFactor;
    const count = Math.max(10, Math.min(70, Math.floor(metrics.total / 5)));
    const left = [];
    const right = [];
    for (let i = 0; i <= count; i++) {
      const f = i / count;
      const q = sampleAt(pts, metrics, f);
      const startTaper = taperStart ? smoothstep(0, 0.26, f) : 1;
      // 叶身中部略鼓、到叶尖柔和收细，避免出现"线一样的叶尖"
      const swell = 0.82 + 0.18 * Math.sin(Math.min(1, f * 1.6) * Math.PI * 0.5);
      const w = maxWidth * wf * startTaper * Math.pow(1 - f, 0.55) * swell * (0.55 + 0.45 * b);
      const nx = Math.cos(q.angle + Math.PI / 2);
      const ny = Math.sin(q.angle + Math.PI / 2);
      left.push({ x: q.x + nx * w / 2, y: q.y + ny * w / 2 });
      right.push({ x: q.x - nx * w / 2, y: q.y - ny * w / 2 });
    }
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i].x, left[i].y);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
    ctx.closePath();
    const grad = ctx.createLinearGradient(left[0].x, left[0].y, right[0].x, right[0].y);
    grad.addColorStop(0, lightColor);
    grad.addColorStop(1, color);
    ctx.fillStyle = grad;
    glow(color, 11);
    ctx.fill();
    // 叶脉高光沿叶长渐隐，避免叶尖被拉出一根细线
    const tipIdx = Math.max(2, Math.floor(left.length * 0.9));
    const hiGrad = ctx.createLinearGradient(left[0].x, left[0].y, left[tipIdx].x, left[tipIdx].y);
    hiGrad.addColorStop(0, lightColor);
    hiGrad.addColorStop(0.7, lightColor);
    hiGrad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = hiGrad;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (let i = 1; i <= tipIdx; i++) ctx.lineTo(left[i].x, left[i].y);
    ctx.stroke();
    ctx.restore();
  }

  function drawHeartLeaf(x, y, size, angle, color, bloom) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    if (b <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(b, b);
    glow(color, 8);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.8);
    ctx.bezierCurveTo(-size * 1.4, -size * 0.1, -size * 0.55, -size * 1.15, 0, -size * 0.42);
    ctx.bezierCurveTo(size * 0.55, -size * 1.15, size * 1.4, -size * 0.1, 0, size * 0.8);
    ctx.fill();
    ctx.restore();
  }

  function drawTendril(x, y, size, angle, color, bloom) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    if (b <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = b;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    glow(color, 6);
    ctx.beginPath();
    const turns = Math.PI * 2.6;
    for (let a = 0; a <= turns; a += 0.18) {
      const r = size * (1 - a / turns);
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r * 0.72;
      if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawPearl(x, y, r, alpha, color) {
    ctx.save();
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    const pearlColor = color || COLORS.white;
    glow(pearlColor, 12);
    ctx.fillStyle = pearlColor;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawButterfly(x, y, size, color, flap, bloom, rotation, bodyColor) {
    const b = clamp01(bloom === undefined ? 1 : bloom);
    const bodyUsed = bodyColor || COLORS.white;
    if (b <= 0.02) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation || 0);
    ctx.scale(b, b);

    // 翅膀扇动：只压缩左右宽度，保留上下形态；身体始终清晰
    const wing = 0.5 + 0.5 * Math.abs(Math.sin(flap));
    glow(color, 14);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.88;
    ctx.save();
    ctx.scale(wing, 1);
    // 左翅：上翅 + 下翅
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.08);
    ctx.bezierCurveTo(-size * 0.3, -size * 1.08, -size * 1.3, -size * 0.95, -size * 1.05, -size * 0.12);
    ctx.bezierCurveTo(-size * 0.9, size * 0.22, -size * 0.35, size * 0.2, 0, -size * 0.08);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, size * 0.02);
    ctx.bezierCurveTo(-size * 0.45, size * 0.12, -size * 0.8, size * 0.78, -size * 0.3, size * 0.62);
    ctx.bezierCurveTo(-size * 0.08, size * 0.5, 0, size * 0.24, 0, size * 0.02);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.scale(-wing, 1);
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.08);
    ctx.bezierCurveTo(-size * 0.3, -size * 1.08, -size * 1.3, -size * 0.95, -size * 1.05, -size * 0.12);
    ctx.bezierCurveTo(-size * 0.9, size * 0.22, -size * 0.35, size * 0.2, 0, -size * 0.08);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, size * 0.02);
    ctx.bezierCurveTo(-size * 0.45, size * 0.12, -size * 0.8, size * 0.78, -size * 0.3, size * 0.62);
    ctx.bezierCurveTo(-size * 0.08, size * 0.5, 0, size * 0.24, 0, size * 0.02);
    ctx.fill();
    ctx.restore();

    // 身体与触角，不随翅膀压扁
    ctx.globalAlpha = 1;
    glow(bodyUsed, 8);
    ctx.fillStyle = bodyUsed;
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.11, size * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = bodyUsed;
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = Math.max(0.8, size * 0.06);
    ctx.beginPath();
    ctx.moveTo(-size * 0.03, -size * 0.4);
    ctx.quadraticCurveTo(-size * 0.18, -size * 0.7, -size * 0.3, -size * 0.72);
    ctx.moveTo(size * 0.03, -size * 0.4);
    ctx.quadraticCurveTo(size * 0.18, -size * 0.7, size * 0.3, -size * 0.72);
    ctx.stroke();
    ctx.restore();
  }

  /* ---------- 一笔 = 一株植物 ---------- */

  function Stroke(type, tip) {
    this.type = type;
    this.baseX = Math.max(24, Math.min(state.w - 24, tip.x));
    this.baseY = state.h + 10;
    this.path = [{ x: tip.x, y: tip.y }];
    this.seek = 0;
    this.seekMs = 520;
    this.active = true;
    this.bloom = 0;
    this.baked = false;
    // 花朵慢慢舒展，其它元素保持原来的节奏
    this.bloomMs = type === 'flower' ? 950 : 520;
    this.phase = Math.random() * Math.PI * 2;
    this.swayAmp = 3 + Math.random() * 4;
    this.flowerSize = 30 + Math.random() * 12;
    // 每种元素固定使用自己的主题主色，保证六种东西颜色一眼可分
    this.p = pal(type);
    this.color = this.p.main;
  }

  Stroke.prototype.update = function (dt) {
    if (this.seek < 1) this.seek = Math.min(1, this.seek + dt / this.seekMs);
    if (!this.active && this.bloom < 1) this.bloom = Math.min(1, this.bloom + dt / this.bloomMs);
  };

  // 茎从土里探出到指尖的完整生长路径：胚轴带弧度，之后才接手部轨迹
  Stroke.prototype.growthPath = function () {
    if (!this.path.length) return [];
    if (!this.baseCurve) {
      const first = this.path[0];
      // 出土点在画面下方更深的位置：胚轴更长，和手绘轨迹衔接时的曲率更缓，
      // 不会在交界处拧出一个尖角
      const root = {
        x: this.baseX,
        y: Math.max(this.baseY, first.y + 150)
      };
      // 用前 3 个点的平均方向，避免第一小段手抖影响切线
      const look = this.path[Math.min(3, this.path.length - 1)];
      let dx = look.x - first.x;
      let dy = look.y - first.y;
      if (Math.abs(dy) < Math.abs(dx) * 0.35) dy = -Math.abs(dx) * 0.55 - 20;
      const dl = Math.hypot(dx, dy) || 1;
      const dirB = { x: dx / dl, y: dy / dl };
      const side = this.phase > Math.PI ? 1 : -1;
      const dirA = { x: 0.16 * side, y: -1 };
      const al = Math.hypot(dirA.x, dirA.y);
      dirA.x /= al;
      dirA.y /= al;
      this.baseCurve = curveThrough(
        root, first, dirA, dirB,
        Math.max(8, Math.min(24, Math.round(Math.hypot(first.x - root.x, first.y - root.y) / 22)))
      );
    }
    return this.baseCurve.concat(this.path.slice(1));
  };

  // 破土过程：沿曲线一点点长出来，缓入缓出，不是整根瞬间弹出
  Stroke.prototype.revealed = function () {
    const full = this.growthPath();
    if (this.seek >= 1) return full;
    return partialPath(full, smoothstep(0, 1, this.seek));
  };

  Stroke.prototype.renderPoints = function () {
    return this.revealed();
  };

  Stroke.prototype.extend = function (tip) {
    const last = this.path[this.path.length - 1];
    if (Math.hypot(tip.x - last.x, tip.y - last.y) < 6) return;
    this.path.push({ x: tip.x, y: tip.y });
    if (this.path.length > 160) {
      this.path = this.path.filter(function (_, i, arr) { return i % 2 === 0 || i === arr.length - 1; });
    }
  };

  Stroke.prototype.draw = function (time) {
    // 蝴蝶是完全独立的模式：轨迹不可见，只有空中飞舞的蝴蝶
    if (this.type === 'butterfly') {
      this.drawButterflies(time);
      return;
    }
    // 手部轨迹 → 去碎点 → Chaikin 平滑 → Catmull-Rom 重采样 → 植物弯曲
    const raw = this.renderPoints();
    const clean = simplifyPath(raw, 9);
    const smooth = smoothPolyline(clean, 2);
    const pts = organicBend(splinePoints(smooth, 8), time, this);
    if (pts.length < 2) return;
    const m = pathMetrics(pts);
    if (m.total < 3) return;
    const top = pts[pts.length - 1];
    const bloom = this.bloom;
    const self = this;
    const p = this.p;

    if (this.type === 'pearl') {
      drawStem(pts, p.stem, 3.5, 9);
      for (let s = 18; s < m.total - 8; s += 22) {
        const q = sampleAt(pts, m, s / m.total);
        drawPearl(q.x, q.y, 3.2 + 1.4 * Math.sin(s * 0.2), 1, p.main);
      }
      drawPearl(top.x, top.y, 9, bloom, p.main);
      if (bloom > 0.5) drawPearl(top.x, top.y, 4.5, 1, p.accent);
      return;
    }

    if (this.type === 'grass') {
      // 先画两侧较短的叶，再画主叶压在上面：形成一丛的层次，不会看成"剪刀交叉"
      const base = pts[0];
      // 侧叶从画面底部（地里）冒出来，否则只能看到细弱的叶尖
      const root = { x: base.x, y: state.h + 4 };
      const mid = sampleAt(pts, m, 0.45);
      const mainSide = mid.x >= base.x ? 1 : -1;
      [-1, 1].forEach(function (side, i) {
        const away = -mainSide * (0.2 + i * 0.18);
        const len = Math.min(190, Math.max(96, m.total * (0.42 + i * 0.12)));
        const tip = { x: root.x + away * len, y: root.y - len };
        // 侧叶也走曲线 + 重采样，避免三个点连成硬折角；颜色略深，和主叶区分开
        const blade = splinePoints(curveBetween(root, tip, away * len * 0.2, 8), 10);
        const sideColor = mixHex(p.main, '#0b1a24', 0.3 + i * 0.14);
        drawRibbonBlade(blade, pathMetrics(blade), sideColor, p.accent, bloom, 12 - i * 3, 1);
      });
      // 参考图：一片宽扁的亮绿草叶，随手势轨迹弯成 S 形，不开花
      drawRibbonBlade(pts, m, p.main, p.accent, bloom, 17, 1);
      return;
    }

    if (this.type === 'vine') {
      // 参考图：细藤 + 左右交错、密密麻麻的卷叶，不开花
      drawTaperedStem(pts, m, p.stem, p.leaf, 2.8, 1, 8, this.phase);
      let k = 0;
      for (let s = 8; s < m.total - 4; s += 13) {
        const q = sampleAt(pts, m, s / m.total);
        const side = (k++ % 2 ? 1 : -1);
        const size = 15 + (k % 4) * 2;
        const leafGrow = clamp01((m.total - s) / 40 + 0.1);
        drawCurledLeaf(q.x, q.y, size, q.angle + side * (1.15 + (k % 3) * 0.08),
          k % 5 === 0 ? p.extra : p.leaf, leafGrow);
      }
      // 顶端继续冒嫩叶，而不是结出花
      drawCurledLeaf(top.x, top.y, 11, -Math.PI / 2 + 0.35, p.leaf, 1);
      return;
    }

    if (this.type === 'branch') {
      // 参考图：细长枝条上挂满小朵白花，像一条花串，顶端不再有一朵大花
      drawTaperedStem(pts, m, p.stem, p.leaf, 3.2, 1.2, 8, this.phase);
      let k = 0;
      for (let s = 14; s < m.total - 10; s += 30) {
        const q = sampleAt(pts, m, s / m.total);
        const side = (k++ % 2 ? 1 : -1);
        const a = q.angle + side * 0.95;
        const end = polar(q.x, q.y, 12, a);
        drawStem([q, end], p.stem, 1.2, 4);
        drawPetalFlower(end.x, end.y, 7 + (k % 2),
          k % 4 === 0 ? p.extra : p.accent, a, 1, p.main, p.stem);
        if (k % 2 === 0) drawCurledLeaf(q.x, q.y, 11, q.angle - side * 0.7, p.leaf, 1);
      }
      drawPetalFlower(top.x, top.y, 9, p.accent, time * 0.0003, bloom, p.main, p.stem);
      return;
    }

    // 小花：根粗梢细的曲线茎，沿茎开出 2~3 朵不同颜色的花
    drawTaperedStem(pts, m, p.stem, p.extra, 4.8, 1.4, 9, this.phase);
    let k = 0;
    for (let s = 24; s < m.total - 14; s += 50) {
      const q = sampleAt(pts, m, s / m.total);
      const side = (k++ % 2 ? 1 : -1);
      // 靠近生长点的叶子还小，随茎长过去慢慢展开
      const leafGrow = clamp01((m.total - s) / 60 + 0.1);
      drawCurledLeaf(q.x, q.y, 16, q.angle + side * 1.0,
        k % 3 === 0 ? p.extra : p.leaf, leafGrow);
    }
    const blooms = p.blooms || [p.main, p.extra, p.accent];
    // 花朵沿茎分散开，并各自略微朝外倾斜，避免整齐得像贴纸
    const specs = m.total > 240
      ? [{ t: 1, size: 1, c: 0, tilt: 0.15 }, { t: 0.64, size: 0.8, c: 1, tilt: 0.75 }, { t: 0.34, size: 0.64, c: 2, tilt: -0.6 }]
      : m.total > 110
        ? [{ t: 1, size: 1, c: 0, tilt: 0.2 }, { t: 0.55, size: 0.82, c: 1, tilt: -0.65 }]
        : [{ t: 1, size: 1, c: 0, tilt: 0 }];
    specs.forEach(function (spec, i) {
      const q = sampleAt(pts, m, spec.t);
      const flowerBloom = clamp01((bloom - i * 0.2) / (1 - i * 0.2));
      const side = i % 2 ? -1 : 1;
      // 花不直接贴在茎上：一小段带弧度的花梗托着花，更像真实植株
      const isTip = spec.t >= 0.999;
      const pedAngle = isTip
        ? q.angle + spec.tilt * 0.35
        : q.angle + side * (0.85 + spec.tilt * 0.2);
      const pedLen = isTip ? 8 : 17 + Math.abs(spec.tilt) * 14;
      const end = polar(q.x, q.y, pedLen, pedAngle);
      const ped = splinePoints(curveBetween(q, end, pedLen * 0.42 * side, 5), 5);
      drawStem(ped, p.stem, 1.5, 3);
      drawPetalFlower(end.x, end.y, (self.flowerSize + 4) * spec.size,
        blooms[spec.c % blooms.length],
        pedAngle - Math.PI / 2 + time * 0.00018,
        flowerBloom, p.accent, p.stem);
    });
  };

  // 蝴蝶：不画任何茎/花，手走过的轨迹只用来"释放"蝴蝶，它们在空中自由飘飞
  Stroke.prototype.drawButterflies = function (time) {
    const path = this.path;
    if (!path.length) return;
    const flyM = pathMetrics(path);
    const p = this.p;
    const palette = [p.main, p.extra, p.accent, p.glow, p.main, p.extra];
    const n = this.sample
      ? Math.max(5, Math.min(Math.floor(flyM.total / 46) + 1, 16))
      : Math.min(Math.floor(flyM.total / 46) + 1, 16);
    const t = time * 0.001;
    for (let i = 0; i < n; i++) {
      const anchor = flyM.total < 3
        ? path[path.length - 1]
        : sampleAt(path, flyM, n === 1 ? 1 : i / (n - 1));
      const ph = this.phase + i * 1.9;
      const sp = 0.42 + (i % 4) * 0.1;
      const rx = (this.sample ? 26 : 46) + (i % 4) * (this.sample ? 10 : 22);
      const ry = (this.sample ? 20 : 30) + (i % 3) * (this.sample ? 8 : 18);
      // 大幅飘飞：李萨如运动 + 双频漂移 + 整体上浮，营造空中感
      const bx = anchor.x + Math.sin(t * sp + ph) * rx + Math.sin(t * 0.23 + ph * 1.7) * (this.sample ? 10 : 26);
      const by = anchor.y - (this.sample ? 20 : 46) - Math.cos(t * sp * 0.8 + ph) * ry + Math.sin(t * 0.5 + ph) * 14;
      const dx = Math.cos(t * sp + ph) * rx * sp + Math.cos(t * 0.23 + ph * 1.7) * 26 * 0.23;
      const dy = Math.sin(t * sp * 0.8 + ph) * ry * sp * 0.8 + Math.cos(t * 0.5 + ph) * 14 * 0.5;
      const facing = Math.atan2(dy, dx) + Math.PI / 2;
      drawButterfly(bx, by,
        (this.sample ? 15 : 11) + (i % 3) * (this.sample ? 4 : 3),
        palette[i % palette.length], t * 9 + ph, 1, facing, p.body);
    }
  };

  /* ---------- 手部可视化 ---------- */

  const CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]
  ];

  function drawHand(lm, time) {
    const pts = lm.map(mapPoint);
    const handColor = THEME.hand || COLORS.cyan;
    const drawing = state.pinch || state.gesture === 'ok';
    ctx.save();
    ctx.strokeStyle = handColor;
    // 绘制时骨架淡到几乎看不见，让花成为画面主角；只在选菜单时保留一点提示
    ctx.globalAlpha = drawing ? 0.12 : 0.4;
    ctx.lineWidth = 1.2;
    glow(handColor, 6);
    ctx.beginPath();
    CONNECTIONS.forEach(function (pair) {
      ctx.moveTo(pts[pair[0]].x, pts[pair[0]].y);
      ctx.lineTo(pts[pair[1]].x, pts[pair[1]].y);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.globalAlpha = drawing ? 0.35 : 0.8;
    pts.forEach(function (p, i) {
      const r = i === 8 || i === 4 ? 3.4 : 1.4;
      ctx.fillStyle = i === 8 || i === 4 ? COLORS.white : handColor;
      glow(i === 8 || i === 4 ? COLORS.white : handColor, 10);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;

    const tip = pts[8];
    const isPinch = drawing;
    const isPoint = state.gesture === 'point';
    const onMenu = isPoint && !!state.hoverBtn;
    // 张手 / 未识别手势不显示交互光圈，表示"无交互"
    if (state.gesture === 'open' || state.gesture === 'none') {
      ctx.restore();
      return;
    }
    const focus = isPinch && state.pinchPoint ? state.pinchPoint : tip;
    const pulse = 11 + Math.sin(time * 0.006) * 3;
    const ringColor = isPinch ? pal(state.tool).glow : COLORS.white;
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = onMenu ? 2.2 : 1.4;
    glow(ringColor, onMenu ? 20 : 12);
    ctx.beginPath();
    ctx.arc(focus.x, focus.y, isPinch ? pulse + 5 : pulse + (onMenu ? 4 : 0), 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = 'center';
    if (isPinch) {
      ctx.fillText('👌 ' + TOOL_NAMES[state.tool] + ' · 移动绘制', focus.x, focus.y - 24);
    } else if (onMenu) {
      ctx.fillText('指向选择', tip.x, tip.y - 24);
    }
    ctx.restore();
  }

  /* ---------- 菜单手势 ---------- */

  function findToolAt(x, y) {
    const bar = tools.getBoundingClientRect();
    if (y < bar.top - 6 || y > bar.bottom + 10) return null;
    const buttons = tools.querySelectorAll('button[data-tool]');
    for (let i = 0; i < buttons.length; i++) {
      const rect = buttons[i].getBoundingClientRect();
      if (x >= rect.left - 8 && x <= rect.right + 8) return buttons[i];
    }
    return null;
  }

  function setHover(btn) {
    if (btn === state.hoverBtn) return;
    if (state.hoverBtn) state.hoverBtn.classList.remove('is-hover');
    state.hoverBtn = btn;
    state.hoverSince = btn ? performance.now() : 0;
    if (btn) btn.classList.add('is-hover');
  }

  // 只有「食指伸出、其余握拳」的指向手势能选菜单：
  // 食指尖停在按钮上约 240ms 即切换；同一按钮只触发一次，移开再指回才会再次触发
  function updatePointMenu(gesture, tip) {
    if (gesture !== 'point' || !tip) {
      setHover(null);
      state.pickedBtn = null;
      return;
    }
    const btn = findToolAt(tip.x, tip.y);
    setHover(btn);
    if (!btn) {
      state.pickedBtn = null;
      return;
    }
    if (btn !== state.pickedBtn && performance.now() - state.hoverSince > 240) {
      state.pickedBtn = btn;
      if (state.pinch) finishStroke();
      selectTool(btn.dataset.tool, btn);
    }
  }

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () {
      toast.classList.remove('is-visible');
    }, 1600);
  }

  function selectTool(tool, btn) {
    if (tool === 'clear') {
      finishStroke();
      state.strokes.length = 0;
      clearLayer();
      updateCount();
      showToast('花园已清空');
      hint.classList.remove('is-hidden');
      return;
    }
    state.tool = tool;
    tools.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('is-active', b === btn || b.dataset.tool === tool);
    });
    if (toolEl) toolEl.textContent = TOOL_NAMES[tool] || tool;
    if (window.GardenAudio) window.GardenAudio.ping();
    showToast('已切换：' + (TOOL_NAMES[tool] || tool));
    if (btn) {
      btn.classList.remove('just-picked');
      void btn.offsetWidth;
      btn.classList.add('just-picked');
    }
  }

  /* ---------- 一笔画交互 ---------- */

  function beginStroke(type, tip) {
    if (state.current) finishStroke();
    const stroke = new Stroke(type, tip);
    state.strokes.push(stroke);
    state.current = stroke;
    // 画面永久保留：不再按笔数裁剪旧的植物，只有主动点「清空」才移除
    updateCount();
    hint.classList.add('is-hidden');
    if (window.GardenAudio) window.GardenAudio.seed();
  }

  function extendStroke(tip) {
    if (state.current && tip) state.current.extend(tip);
  }

  function finishStroke() {
    if (!state.current) return;
    const stroke = state.current;
    let length = 0;
    for (let i = 1; i < stroke.path.length; i++) {
      length += Math.hypot(stroke.path[i].x - stroke.path[i - 1].x, stroke.path[i].y - stroke.path[i - 1].y);
    }
    stroke.active = false;
    state.current = null;
    updateCount();
    // 收笔绽放时配一声风铃，笔画太短（误触）则不出声
    if (window.GardenAudio && length > 36) window.GardenAudio.bloom();
  }

  function updateCount() {
    countEl.textContent = state.strokes.length + ' 笔';
  }

  // 手势分类：point=只伸食指（选菜单），ok=👌（拇指食指成圈、其余三指伸直，绘制），
  // open=五指张开（无交互），none=其他姿势（无交互）
  function classifyGesture(lm) {
    const d = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
    const size = Math.max(d(lm[0], lm[9]), 0.0001);
    const palm = { x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 };
    function extended(tip, pip) {
      return d(lm[tip], palm) > d(lm[pip], palm) * 1.08;
    }
    const index = extended(8, 6);
    const middle = extended(12, 10);
    const ring = extended(16, 14);
    const pinky = extended(20, 18);
    const circleDist = d(lm[4], lm[8]) / size;
    const circlePoint = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };

    // 👌：拇指与食指指尖靠近成圈，同时中指、无名指伸直（小指受拍摄角度影响大，放宽）
    const circle = circleDist < 0.42;
    const upright = middle && ring;
    let gesture = 'none';
    if (circle && upright) {
      gesture = 'ok';
    } else if (index && middle && ring && pinky) {
      gesture = 'open';
    } else if (index && !middle && !ring && !pinky) {
      gesture = 'point';
    }
    return { gesture: gesture, pinchPoint: circlePoint };
  }

  // 👌 状态机：连续 3 帧确认 / 连续 2 帧松手，避免一次手势产生多笔
  function updatePinch(gesture, point) {
    const now = performance.now();
    if (state.pinch) {
      if (gesture !== 'ok') {
        state.releaseFrames++;
        if (state.releaseFrames >= 2) {
          state.pinch = false;
          state.releaseFrames = 0;
          state.pinchFrames = 0;
          finishStroke();
        }
      } else {
        state.releaseFrames = 0;
        extendStroke(point);
      }
      return;
    }
    state.pinchFrames = gesture === 'ok' ? state.pinchFrames + 1 : 0;
    if (state.pinchFrames >= 3 && now - state.lastActionTime > 350) {
      state.pinch = true;
      state.pinchFrames = 0;
      state.lastActionTime = now;
      beginStroke(state.tool, point);
    }
  }

  function onResults(results) {
    state.frames++;
    const now = performance.now();
    if (now - state.fpsTime >= 1000) {
      fpsEl.textContent = Math.round(state.frames * 1000 / (now - state.fpsTime)) + ' FPS';
      state.frames = 0;
      state.fpsTime = now;
    }
    const lm = results.multiHandLandmarks && results.multiHandLandmarks[0];
    state.hand = lm || null;
    if (lm) {
      const g = classifyGesture(lm);
      state.gesture = g.gesture;
      state.tip = mapPoint(lm[8]);
      state.pinchPoint = mapPoint(g.pinchPoint);
      updatePointMenu(g.gesture, state.tip);
      updatePinch(g.gesture, state.pinchPoint);
      if (state.pinch || g.gesture === 'ok') {
        statusText.textContent = '绘制中 · ' + (TOOL_NAMES[state.tool] || state.tool);
      } else if (g.gesture === 'point') {
        statusText.textContent = state.hoverBtn ? '指向菜单' : '指向选择';
      } else if (g.gesture === 'open') {
        statusText.textContent = '张开手掌 · 无交互';
      } else {
        statusText.textContent = '已检测到手';
      }
    } else {
      state.gesture = 'none';
      state.tip = null;
      state.pinchPoint = null;
      if (state.pinch) finishStroke();
      state.pinch = false;
      state.pinchFrames = 0;
      state.releaseFrames = 0;
      setHover(null);
      state.pickedBtn = null;
      statusText.textContent = '未检测到手';
    }
  }

  // 一株完全长成后，把它画进静态层，之后每帧只做一次贴图
  function bakeStroke(plant) {
    plant.baked = true;
    withCtx(lctx, function () { plant.draw(0); });
  }

  function animate(time) {
    const dt = Math.min(48, time - state.lastTime);
    state.lastTime = time;
    ctx.clearRect(0, 0, state.w, state.h);
    ctx.drawImage(layer, 0, 0, state.w, state.h);
    state.strokes.forEach(function (plant) {
      plant.update(dt);
      if (plant.baked) return;
      plant.draw(time);
      if (!plant.active && plant.bloom >= 1 && plant.type !== 'butterfly') bakeStroke(plant);
    });
    if (state.hand) drawHand(state.hand, time);
    requestAnimationFrame(animate);
  }

  /* ---------- 启动 ---------- */

  // 背景轻音乐必须在用户手势里启动；配色示例页（?sample=1，跑在 iframe 里）不发声
  function startMusic() {
    if (!window.GardenAudio) return;
    if (document.body.classList.contains('is-sample')) return;
    if (new URLSearchParams(location.search).has('sample')) return;
    window.GardenAudio.start();
  }

  async function start() {
    if (state.started) return;
    if (typeof window.Hands === 'undefined') {
      note.textContent = '手势识别库未加载，请检查 vendor/mediapipe 目录。';
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      note.textContent = '请在 localhost 或 HTTPS 环境下打开页面。';
      return;
    }
    startBtn.disabled = true;
    startBtn.textContent = '正在启动…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      video.srcObject = stream;
      await video.play();

      const hands = new window.Hands({
        locateFile: function (file) {
          return new URL('gesture-garden/vendor/mediapipe/' + file, document.baseURI).href;
        }
      });
      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 0,
        minDetectionConfidence: 0.65,
        minTrackingConfidence: 0.55
      });
      hands.onResults(onResults);
      state.hands = hands;
      state.started = true;
      overlay.classList.add('is-hidden');
      statusDot.classList.add('is-on');
      hint.classList.remove('is-hidden');
      startMusic();
      detectLoop();
    } catch (error) {
      console.error(error);
      const name = error && error.name;
      const msg = error && error.message ? error.message : '';
      let tip;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        tip = '摄像头权限被拒绝：请点击地址栏的摄像头图标允许访问，然后重试。';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        tip = '没有找到摄像头：请确认设备已连接，或先用下方的「免摄像头」模式体验。';
      } else if (name === 'NotReadableError' || name === 'TrackStartError' || /timeout|超时|in use|占用/i.test(msg)) {
        tip = '摄像头被占用或启动超时：请关闭其他使用摄像头的程序（会议、录屏、其他网页标签），再重试；也可以直接用下方的「免摄像头」模式。';
      } else {
        tip = '摄像头启动失败（' + (name || '未知') + '）：' + msg + '。可尝试下方的「免摄像头」模式。';
      }
      note.textContent = tip;
      startBtn.disabled = false;
      startBtn.textContent = '重新尝试摄像头';
    }
  }

  // 免摄像头模式：不请求摄像头，直接用鼠标在深色画布上画，功能与手势完全一致
  function startDemo() {
    if (state.started) return;
    state.started = true;
    state.demo = true;
    stage.classList.add('is-demo');
    overlay.classList.add('is-hidden');
    statusDot.classList.add('is-on');
    statusText.textContent = '免摄像头模式';
    startMusic();
    if (hint) {
      hint.innerHTML = '<span class="hint-key">按住鼠标拖动</span> 像画画一样绘制 · 松开收笔绽放 · 点击顶部菜单切换元素';
      hint.classList.remove('is-hidden');
    }
    if (toast) {
      toast.textContent = '免摄像头模式：按住鼠标拖动即可绘制';
      toast.classList.add('is-visible');
      setTimeout(function () { toast.classList.remove('is-visible'); }, 2600);
    }
  }

  async function detectLoop() {
    if (!state.started) return;
    if (video.readyState >= 2 && !state.busy) {
      state.busy = true;
      try {
        await state.hands.send({ image: video });
      } catch (error) {
        console.warn('识别帧失败：', error);
      }
      state.busy = false;
    }
    requestAnimationFrame(detectLoop);
  }

  // 配色方案示例：?sample=1 时用真实绘制代码自动画出六种元素，供挑选页对比
  function buildThemeSamples() {
    startDemo();
    document.body.classList.add('is-sample');
    var types = ['pearl', 'flower', 'grass', 'vine', 'branch', 'butterfly'];
    types.forEach(function (type, i) {
      state.tool = type;
      var start = { x: state.w * (i + 0.5) / types.length, y: state.h * 0.72 };
      beginStroke(type, start);
      if (state.current) {
        state.current.baseY = state.h + 12;
        if (type === 'butterfly') state.current.sample = true;
      }
      for (var k = 1; k <= 18; k++) {
        var t = k / 18;
        extendStroke({
          x: start.x + Math.sin(t * Math.PI * 1.5) * 24,
          y: start.y - t * state.h * 0.42
        });
      }
      finishStroke();
    });
    state.strokes.forEach(function (s) { s.seek = 1; s.bloom = 1; });
    statusText.textContent = THEME.name;
    if (toolEl) toolEl.textContent = THEME.name + ' · 示例';
  }

  tools.addEventListener('click', function (event) {
    const btn = event.target.closest('button[data-tool]');
    if (!btn) return;
    selectTool(btn.dataset.tool, btn);
  });

  // 鼠标降级：无论摄像头是否可用，按住拖动都能"画"出植物
  canvas.addEventListener('pointerdown', function (event) {
    if (document.body.classList.contains('is-sample')) return;
    if (!state.started) startDemo();
    state.mouseDrawing = true;
    beginStroke(state.tool, { x: event.clientX, y: event.clientY });
  });
  canvas.addEventListener('pointermove', function (event) {
    if (state.mouseDrawing) extendStroke({ x: event.clientX, y: event.clientY });
  });
  window.addEventListener('pointerup', function () {
    if (state.mouseDrawing) {
      state.mouseDrawing = false;
      finishStroke();
    }
  });

  window.addEventListener('resize', resize);
  window.addEventListener('beforeunload', function () {
    if (video.srcObject) video.srcObject.getTracks().forEach(function (t) { t.stop(); });
  });

  startBtn.addEventListener('click', start);
  if (demoBtn) demoBtn.addEventListener('click', startDemo);

  /* ---------- 轻音乐开关 ---------- */

  function syncSoundBtn() {
    if (!soundBtn || !window.GardenAudio) return;
    const on = window.GardenAudio.isEnabled();
    soundBtn.classList.toggle('is-muted', !on);
    soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    soundBtn.title = on ? '轻音乐：开' : '轻音乐：关';
  }

  if (soundBtn) {
    syncSoundBtn();
    soundBtn.addEventListener('click', function () {
      if (!window.GardenAudio) return;
      window.GardenAudio.setEnabled(!window.GardenAudio.isEnabled());
      if (window.GardenAudio.isEnabled() && state.started) startMusic();
      syncSoundBtn();
      showToast(window.GardenAudio.isEnabled() ? '轻音乐已开启' : '轻音乐已关闭');
    });
  }

  resize();
  if (toolEl) toolEl.textContent = TOOL_NAMES[state.tool];
  if (new URLSearchParams(location.search).has('sample')) buildThemeSamples();
  requestAnimationFrame(animate);
})();
