(() => {
  const { $, formatTime } = window.YH.utils;
  const FULL_W = 1080, FULL_H = 1920;
  // 一次导出的四份画幅，渠道比例定义见 promo.js:9-20。
  const RATIOS = [
    {name: "9:16", width: 1080, height: 1920},
    {name: "1:1", width: 1080, height: 1080},
    {name: "16:9", width: 1920, height: 1080},
    {name: "4:5", width: 1080, height: 1350}
  ];
  const canvas = $("#adCanvas"), ctx = canvas.getContext("2d", {alpha: false});
  const strip = $("#adStrip"), status = $("#adStatus"), preset = $("#adPreset");
  const media = $("#adMedia"), timeline = $("#adTime"), play = $("#adPlay");
  const creditInput = $("#adCredit"), locationInput = $("#adLocation");
  const framingDetails = $("#adFraming"), volumeInput = $("#adVolume"), speechLevelInput = $("#adSpeechLevel");
  const evLabel = $("#adEVLabel"), warmLabel = $("#adWarmLabel");
  const gifFps = $("#adGifFps"), gifWidth = $("#adGifWidth");
  const rate = 24000, duration = 15, fps = 24;
  const pictures = new Map();
  const footage = window.YH.liveShots;
  const templates = window.YH.templates;
  const framing = window.YH.framing, focusMap = $("#adFocusMap"), fit = $("#adFit");
  const grader = framing.createGrader();
  let tracking, anchor;
  const inPoint = $("#adIn"), liveGain = $("#adLiveGain"), spotPanel = $("#adSpot");
  const visual = scene => scene.live?.video || scene.photo || pictures.get(scene.key);
  let singleEnd = null;
  const transition = $("#adTransition"), length = $("#adLength");
  const incoming = document.createElement("canvas");
  const layer = incoming.getContext("2d");
  const exportSurfaces = new Map();
  function getExportSurface(width = FULL_W, height = FULL_H) {
    const key = `${width}x${height}`;
    let surface = exportSurfaces.get(key);
    if (!surface) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      surface = {canvas, ctx: canvas.getContext("2d", {alpha: false})};
      exportSurfaces.set(key, surface);
    }
    return surface;
  }
  // 等比缩放 1080×1920 版式：画幅再宽也只平移不拉伸，设计空间恒不小于 1080×1920，文字不会溢出或重叠。
  function design(target) {
    const outW = target.canvas.width, outH = target.canvas.height;
    const u = Math.min(outW / FULL_W, outH / FULL_H);
    return {outW, outH, u, dw: outW / u, dh: outH / u};
  }
  // 画幅比 9:16 更宽时放宽文字列上限，9:16 保持原值。
  const widen = (base, d) => d.dw > FULL_W * 1.01 ? Math.min(d.dw - 168, base * 2) : base;
  function syncPreviewSize() {
    const cssW = canvas.clientWidth || 322;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.min(FULL_W, Math.max(322, Math.round(cssW * dpr)));
    const h = Math.round(w * FULL_H / FULL_W);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      return true;
    }
    return false;
  }
  syncPreviewSize();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      if (syncPreviewSize() && scenes) scheduleDraw();
    }).observe(canvas);
  }
  const ev = $("#adEV"), warm = $("#adWarm");
  let reference;
  const names = {table: "桌边上菜", door: "木门与光影", kitchen: "筷尖特写", store: "温江门头", pork: "红烧肉",
    garden: "院落入口", court: "庭院绿意", zigong: "自贡店标", soup: "热汤上桌"};
  const scripts = {
    origin: "何世榴最早那家店，三十平米，摆了三张桌子。十三年，开到了三家店。这个周末，带爸妈来温江，吃顿自贡菜吧。",
    gather: "小时候，每次吃红烧肉，妈妈总把第一块夹到我碗里。今天我请妈妈来何世榴吃饭，这第一块，换我夹给她。"
  };
  const reels = {
    origin: [
      [0, "table", "何世榴的第一家店", "从三张桌子开始", "in", .48, "cut", 0, "何世榴的第一家店有多大？"],
      [3, "door", "三十平方米", "小店里只摆了三张桌子。", "out", .55, "wipe", .75, "三十平米，三张桌子。"],
      [6.5, "store", "十三年，三家店", "温江店 · 院子店 · 自贡店", "pan", .54, "dissolve", .5, "十三年后，开了三家店。"],
      [9.5, "kitchen", "这个周末", "和家人一起，来温江坐坐。", "in", .33, "cut", .25, "周末来温江吧。"],
      [12, "pork", "何世榴", "带上家人，尝尝新派自贡菜。", "out", .36, "dissolve", .75, "一起尝尝自贡菜。"]
    ],
    gather: [
      [0, "pork", "第一块红烧肉", "小时候，妈妈总留给我。", "out", .36, "cut", 0, "第一块肉。"],
      [2.5, "kitchen", "每次一上桌", "第一块就到了我碗里。", "in", .33, "dissolve", .75, "妈总留给我。"],
      [5.5, "garden", "今天我请妈妈吃饭", "何世榴 · 新派自贡菜", "still", .46, "wipe", .5, "今天我请客。"],
      [8.5, "table", "何世榴的红烧肉", "这回，换我给她夹。", "out", .48, "cut", .25, "妈，这块给你。"],
      [12, "door", "下次，带妈妈来", "何世榴 · 新派自贡菜", "in", .5, "dissolve", .75, "来何世榴聚聚。"]
    ]
  };
  let scenes, index, time, request, sound, started, player, voice, exporting;
  let templateStarts = null, templateApplied = false, templateRhythm = false;
  let revision = 0, activePreset = preset.value, cachedFilm;
  const ease = t => .5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));
  const endAt = i => scenes[i + 1]?.start ?? duration;

  function subject(scene, t) {
    const box = scene.box || {x: .5, y: .5, w: .2, h: .25};
    return scene.track ? {...box, ...framing.position(scene.track, t - scene.start)} : box;
  }

  function shotCrop(scene, image, ratio, clock, frameWidth = FULL_W) {
    if (scene.fit === "contain") return {x: 0, y: 0, width: 1, height: 1};
    const box = subject(scene, clock);
    if (scene.fit === "follow") return framing.crop(image, ratio, box);
    const i = scenes.indexOf(scene);
    const start = scene.start - overlap(scene);
    const end = endAt(i) + overlap(scenes[i + 1]);
    const t = (clock - start) / (end - start);
    const pan = scene.motion === "pan";
    const progress = pan ? 1 : scene.motion === "still" ? 0 : ease(scene.motion === "in" ? t : 1 - t);
    const {width, height} = framing.crop(image, ratio, box, 1 + .065 * progress);
    const shift = pan ? (ease(t) - .5) * Math.min(142 * width / frameWidth, 1 - width) : 0;
    const x = window.YH.utils.clamp((1 - width) * scene.x + shift, 0, 1 - width);
    return {x, y: (1 - height) * scene.y, width, height};
  }

  function picture(scene, target, clock, settings) {
    const outW = target.canvas.width, outH = target.canvas.height;
    const image = visual(scene);
    if (!image) {
      target.fillStyle = "#382922";
      target.fillRect(0, 0, outW, outH);
      return;
    }
    const adjust = settings && (settings.ev || settings.warm);
    if (scene.fit === "contain") {
      const scale = Math.min(outW / image.width, outH / image.height);
      const w = image.width * scale, h = image.height * scale;
      const dx = (outW - w) / 2, dy = (outH - h) / 2;
      target.fillStyle = "#201a16";
      target.fillRect(0, 0, outW, outH);
      if (adjust) grader.draw(target, image, {x: 0, y: 0, width: 1, height: 1}, settings, dx, dy, w, h);
      else target.drawImage(image, dx, dy, w, h);
      return;
    }
    // 预览画布只有 322 px 宽：移镜幅度按 1080 设计空间归一，预览才和导出面一致
    // （否则预览里的移镜是成片的 3.4 倍，也更容易撞上 clamp 边界）。导出面仍按自己的画宽；
    // wipe 用的 layer 与预览同尺寸，所以「与预览画布同尺寸」这一条同时覆盖它。
    const frameWidth = outW === canvas.width && outH === canvas.height ? FULL_W : outW;
    const frame = shotCrop(scene, image, outW / outH, clock, frameWidth);
    if (adjust) {
      grader.draw(target, image, frame, settings, 0, 0, outW, outH);
    } else {
      target.drawImage(image, frame.x * image.width, frame.y * image.height, frame.width * image.width,
        frame.height * image.height, 0, 0, outW, outH);
    }
  }

  const overlayCache = {canvas: document.createElement("canvas"), key: ""};
  function drawStaticOverlay(target, closing) {
    const d = design(target);
    const {outW, outH} = d;
    const hasSeal = pictures.has("seal");
    const showBadge = !closing || !hasSeal;
    const credit = creditInput.value;
    const key = `${outW}x${outH}|${showBadge ? 1 : 0}|${credit}`;
    if (overlayCache.key !== key) {
      const ov = overlayCache.canvas;
      if (ov.width !== outW || ov.height !== outH) { ov.width = outW; ov.height = outH; }
      const octx = ov.getContext("2d");
      octx.clearRect(0, 0, outW, outH);
      octx.save();
      octx.scale(d.u, d.u);
      const shade = octx.createLinearGradient(0, 0, 0, FULL_H);
      shade.addColorStop(0, "rgba(14,9,5,.68)");
      shade.addColorStop(.09, "rgba(14,9,5,.5)");
      shade.addColorStop(.25, "rgba(14,9,5,0)");
      shade.addColorStop(.45, "rgba(14,9,5,.05)");
      shade.addColorStop(.72, "rgba(14,9,5,.83)");
      shade.addColorStop(1, "#110e0b");
      octx.fillStyle = shade;
      octx.fillRect(0, 0, d.dw, d.dh);
      if (showBadge) {
        octx.fillStyle = "#b63023";
        octx.fillRect(80, 122, 76, 76);
        octx.font = 'bold 55px KaiTi, serif';
        octx.fillStyle = "#fff7e9";
        octx.fillText("榴", 90, 179);
        octx.font = 'bold 43px "Microsoft YaHei", sans-serif';
        octx.fillText("何世榴   /   新派自贡菜", 185, 176);
      }
      octx.font = '30px "Microsoft YaHei", sans-serif';
      octx.fillStyle = "#ddcdb9";
      octx.fillText(credit, 84, 1730, widen(900, d));
      octx.restore();
      overlayCache.key = key;
    }
    target.drawImage(overlayCache.canvas, 0, 0);
  }

  function lettering(scene, reveal, closing, target = ctx) {
    if (reveal <= 0) return;
    const d = design(target);
    const base = d.dh - (closing ? 620 : 600);
    const size = Math.min(closing ? 132 : 108, 901 / Math.max(1, Array.from(scene.title).length));
    target.save();
    target.scale(d.u, d.u);
    target.translate(0, 30 * (1 - reveal));
    target.globalAlpha = reveal;
    if (closing && pictures.has("seal")) {
      const logo = pictures.get("seal");
      const w = 270 * logo.width / logo.height;
      target.drawImage(logo, d.dw - 100 - w, 140, w, 270);
    }
    target.fillStyle = "#e5bd78";
    target.fillRect(84, base - 164, 86, 6);
    target.fillStyle = "#fffaf1";
    target.font = `bold ${size}px STKaiti, KaiTi, serif`;
    target.fillText(scene.title, 78, base, widen(916, d));
    target.font = '48px "Microsoft YaHei", sans-serif';
    target.fillStyle = "#f9e6c9";
    target.fillText(scene.line, 84, base + 104, widen(910, d));
    if (closing) {
      target.font = 'bold 42px "Microsoft YaHei", sans-serif';
      target.fillStyle = "#e5bd78";
      target.fillText(locationInput.value, 84, base + 218, widen(910, d));
    }
    target.restore();
  }

  const SPOT_CACHE_LIMIT = 2;
  const spotMaskCache = new Map();
  let spotHole = null;
  function spotSettings(scene) {
    const spot = scene?.spot;
    if (!spot || !spot.on) return null;
    const {clamp} = window.YH.utils;
    const num = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
    const dim = clamp(num(spot.dim, .55), 0, 1);
    if (dim <= 0) return null;
    return {
      x: clamp(num(spot.x, .5), 0, 1), y: clamp(num(spot.y, .5), 0, 1),
      w: clamp(num(spot.w, .4), .02, 1), h: clamp(num(spot.h, .4), .02, 1),
      dim, feather: clamp(num(spot.feather, .08), 0, .5),
      shape: spot.shape === "ellipse" ? "ellipse" : "rounded",
      follow: !!spot.follow
    };
  }
  function traceSpot(c, cx, cy, w, h, shape) {
    const x = cx - w / 2, y = cy - h / 2;
    c.beginPath();
    if (shape === "ellipse") {
      c.ellipse(cx, cy, w / 2, h / 2, 0, 0, Math.PI * 2);
      return;
    }
    const r = Math.min(w, h) * .08;
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.arcTo(x + w, y, x + w, y + r, r);
    c.lineTo(x + w, y + h - r);
    c.arcTo(x + w, y + h, x + w - r, y + h, r);
    c.lineTo(x + r, y + h);
    c.arcTo(x, y + h, x, y + h - r, r);
    c.lineTo(x, y + r);
    c.arcTo(x, y, x + r, y, r);
    c.closePath();
  }
  function paintSpotHole(h, cx, cy, bw, bh, feather, shape) {
    const white = alpha => `rgba(255,255,255,${alpha})`;
    h.fillStyle = "#fff";
    traceSpot(h, cx, cy, bw, bh, shape);
    h.fill();
    h.globalCompositeOperation = "lighter";
    if (shape === "ellipse") {
      // Equal-width band: concentric rings are stroked additively, so the feather
      // measures the same on every side as the rounded rectangle. A radial gradient
      // under scale(rx, ry) would stretch it by rx/ry along the long axis instead.
      const rx = bw / 2, ry = bh / 2;
      const steps = Math.min(64, Math.max(1, Math.round(feather / 1.5)));
      const step = feather / steps;
      h.lineWidth = step;
      for (let i = 0; i < steps; i++) {
        h.strokeStyle = white(1 - (i + .5) / steps);
        h.beginPath();
        h.ellipse(cx, cy, rx + (i + .5) * step, ry + (i + .5) * step, 0, 0, Math.PI * 2);
        h.closePath();
        h.stroke();
      }
    } else {
      const x0 = cx - bw / 2, y0 = cy - bh / 2;
      const r = Math.min(bw, bh) * .08;
      const bandW = Math.max(0, bw - 2 * r), bandH = Math.max(0, bh - 2 * r);
      if (bandW > 0) {
        let g = h.createLinearGradient(0, y0, 0, y0 - feather);
        g.addColorStop(0, white(1)); g.addColorStop(1, white(0));
        h.fillStyle = g; h.fillRect(x0 + r, y0 - feather, bandW, feather);
        g = h.createLinearGradient(0, y0 + bh, 0, y0 + bh + feather);
        g.addColorStop(0, white(1)); g.addColorStop(1, white(0));
        h.fillStyle = g; h.fillRect(x0 + r, y0 + bh, bandW, feather);
      }
      if (bandH > 0) {
        let g = h.createLinearGradient(x0, 0, x0 - feather, 0);
        g.addColorStop(0, white(1)); g.addColorStop(1, white(0));
        h.fillStyle = g; h.fillRect(x0 - feather, y0 + r, feather, bandH);
        g = h.createLinearGradient(x0 + bw, 0, x0 + bw + feather, 0);
        g.addColorStop(0, white(1)); g.addColorStop(1, white(0));
        h.fillStyle = g; h.fillRect(x0 + bw, y0 + r, feather, bandH);
      }
      const corners = [
        [x0 + r, y0 + r, x0 - feather, y0 - feather],
        [x0 + bw - r, y0 + r, x0 + bw - r, y0 - feather],
        [x0 + r, y0 + bh - r, x0 - feather, y0 + bh - r],
        [x0 + bw - r, y0 + bh - r, x0 + bw - r, y0 + bh - r]
      ];
      for (const [ccx, ccy, sx, sy] of corners) {
        const g = h.createRadialGradient(ccx, ccy, r, ccx, ccy, r + feather);
        g.addColorStop(0, white(1)); g.addColorStop(1, white(0));
        h.fillStyle = g;
        h.fillRect(sx, sy, r + feather, r + feather);
      }
    }
    h.globalCompositeOperation = "source-over";
  }
  function buildSpotMask(outW, outH, box, dim, feather, shape) {
    const cx = box.x * outW, cy = box.y * outH;
    const bw = Math.max(2, box.w * outW), bh = Math.max(2, box.h * outH);
    const featherPx = Math.max(0, feather * Math.min(outW, outH));
    let mask = null;
    if (spotMaskCache.size >= SPOT_CACHE_LIMIT) {
      const oldest = spotMaskCache.keys().next().value;
      mask = spotMaskCache.get(oldest);
      spotMaskCache.delete(oldest);
    }
    if (!mask) mask = document.createElement("canvas");
    if (mask.width !== outW || mask.height !== outH) {
      mask.width = outW;
      mask.height = outH;
    }
    const m = mask.getContext("2d");
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.globalAlpha = 1;
    m.globalCompositeOperation = "source-over";
    m.clearRect(0, 0, outW, outH);
    m.fillStyle = `rgba(0,0,0,${dim})`;
    m.fillRect(0, 0, outW, outH);
    m.globalCompositeOperation = "destination-out";
    if (featherPx <= .01) {
      m.fillStyle = "#000";
      traceSpot(m, cx, cy, bw, bh, shape);
      m.fill();
    } else {
      let hole = spotHole;
      if (!hole) spotHole = hole = document.createElement("canvas");
      if (hole.width !== outW || hole.height !== outH) {
        hole.width = outW;
        hole.height = outH;
      }
      const h = hole.getContext("2d");
      h.setTransform(1, 0, 0, 1, 0, 0);
      h.globalAlpha = 1;
      h.globalCompositeOperation = "source-over";
      h.clearRect(0, 0, outW, outH);
      paintSpotHole(h, cx, cy, bw, bh, featherPx, shape);
      m.drawImage(hole, 0, 0);
    }
    m.globalCompositeOperation = "source-over";
    return mask;
  }
  // Off = zero drawing: return before touching target or any canvas state.
  function projectSpotBox(scene, clock, box, outW, outH) {
    const image = visual(scene);
    if (!image || !image.width || !image.height) return box;
    if (scene.fit === "contain") {
      const scale = Math.min(outW / image.width, outH / image.height);
      const dw = image.width * scale, dh = image.height * scale;
      const ox = (outW - dw) / 2, oy = (outH - dh) / 2;
      return {
        x: (ox + box.x * dw) / outW,
        y: (oy + box.y * dh) / outH,
        w: (box.w * dw) / outW,
        h: (box.h * dh) / outH,
      };
    }
    const frameWidth = outW === canvas.width && outH === canvas.height ? FULL_W : outW;
    const frame = shotCrop(scene, image, outW / outH, clock ?? scene.start, frameWidth);
    return {
      x: (box.x - frame.x) / frame.width,
      y: (box.y - frame.y) / frame.height,
      w: box.w / frame.width,
      h: box.h / frame.height,
    };
  }
  function drawSpotlight(scene, clock, target, frozen = false) {
    const spot = spotSettings(scene);
    if (!spot) return;
    const outW = target.canvas.width, outH = target.canvas.height;
    const rawBox = spot.follow
      ? (frozen ? (scene.box || {x: .5, y: .5, w: .2, h: .25}) : subject(scene, clock ?? scene.start))
      : spot;
    const box = spot.follow ? projectSpotBox(scene, clock, rawBox, outW, outH) : rawBox;
    const cx = box.x * outW, cy = box.y * outH;
    const bw = Math.max(2, box.w * outW), bh = Math.max(2, box.h * outH);
    const featherPx = Math.max(0, spot.feather * Math.min(outW, outH));
    const key = `${outW}x${outH}|${cx.toFixed(2)}|${cy.toFixed(2)}|${bw.toFixed(2)}|${bh.toFixed(2)}|${spot.dim.toFixed(3)}|${featherPx.toFixed(2)}|${spot.shape}`;
    let mask = spotMaskCache.get(key);
    if (mask) {
      spotMaskCache.delete(key);
      spotMaskCache.set(key, mask);
    } else {
      mask = buildSpotMask(outW, outH, box, spot.dim, spot.feather, spot.shape);
      spotMaskCache.set(key, mask);
    }
    target.save();
    target.globalAlpha = 1;
    target.globalCompositeOperation = "source-over";
    if (typeof target.imageSmoothingEnabled === "boolean") target.imageSmoothingEnabled = true;
    target.drawImage(mask, 0, 0, outW, outH);
    target.restore();
  }

  function overlap(scene) {
    return scene ? footage.handle(scenes[scenes.indexOf(scene) - 1], scene) : 0;
  }

  function drawShot(i, t, target) {
    picture(scenes[i], target, t, scenes[i].grade);
  }

  function blend(i, t, target) {
    const outW = target.canvas.width, outH = target.canvas.height;
    const scene = scenes[i];
    const p = ease(.5 + (t - scene.start) / (2 * overlap(scene)));
    target.save();
    if (scene.transition === "dip") {
      drawShot(t < scene.start ? i - 1 : i, t, target);
      target.fillStyle = `rgba(18,12,8,${1 - Math.abs(2 * p - 1)})`;
      target.fillRect(0, 0, outW, outH);
    } else {
      drawShot(i - 1, t, target);
      if (scene.transition === "wipe") {
        if (incoming.width !== outW || incoming.height !== outH) {
          incoming.width = outW;
          incoming.height = outH;
        }
        drawShot(i, t, layer);
        const scaleX = outW / FULL_W;
        const edge = p * (outW + 480 * scaleX) - 240 * scaleX;
        const feather = 210 * scaleX;
        const mask = layer.createLinearGradient(edge - feather, 0, edge + feather, 0);
        mask.addColorStop(0, "black");
        mask.addColorStop(1, "transparent");
        layer.save();
        layer.globalCompositeOperation = "destination-in";
        layer.fillStyle = mask;
        layer.fillRect(0, 0, outW, outH);
        layer.restore();
        target.drawImage(incoming, 0, 0);
      } else {
        target.globalAlpha = p;
        drawShot(i, t, target);
      }
    }
    target.restore();
  }

  let drawRaf = 0;
  function scheduleDraw() {
    if (drawRaf) return;
    drawRaf = requestAnimationFrame(() => {
      drawRaf = 0;
      if (scenes) draw(time);
    });
  }

  const redrawFilm = () => { cachedFilm = null; draw(time); };
  const filmStyle = window.YH.filmStyle(redrawFilm);
  const captions = window.YH.filmCaptions(redrawFilm, fps, duration);

  function draw(t, target = ctx, skipFocus = false) {
    t = frameTime(t);
    const i = scenes.findIndex((_, j) => t < endAt(j) || j === scenes.length - 1);
    const scene = scenes[i];
    const boundary = scenes.findIndex(s => Math.abs(t - s.start) < overlap(s));
    if (boundary > 0) blend(boundary, t, target);
    else drawShot(i, t, target);
    drawSpotlight(scene, t, target);
    const closing = i === scenes.length - 1;
    drawStaticOverlay(target, closing);
    const enter = ease((t - scene.start - overlap(scene) * .45) / .34);
    const exit = scenes[i + 1] ? ease((endAt(i) - t - overlap(scenes[i+1]) * .55) / .22) : 1;
    lettering(scene, enter * exit, closing, target);
    window.YH.annotations.draw(target, scene);
    captions.draw(target, t, scenes);
    filmStyle.frame(target);
    if (!skipFocus && !exporting && !tracking && framingDetails.open) drawFocus(scene, t);
    return i;
  }

  function select(i) {
    if (spotPickMode || spotDrag) leaveSpotPick();
    index = i;
    const scene = scenes[i];
    $("#adTitle").value = scene.title;
    $("#adLine").value = scene.line;
    $("#adMotion").value = scene.motion;
    fit.value = scene.fit || "manual";
    ev.value = scene.grade?.ev || 0;
    warm.value = scene.grade?.warm || 0;
    $("#adEVLabel").textContent = `${Number(ev.value).toFixed(2)} EV`;
    $("#adWarmLabel").textContent = warm.value;
    $("#adMotion").disabled = fit.value !== "manual";
    $("#adUndoFocus").disabled = !scene.undoFocus;
    $("#adTrack").hidden = !scene.live;
    transition.disabled = i === 0;
    transition.value = scene.transition;
    length.disabled = scene.transition === "cut";
    length.value = String(scene.length || .5);
    const notes = [];
    for (const j of [i, i + 1]) {
      const next = scenes[j];
      if (!next || !j || next.transition === "cut" || next.transition === "dip") continue;
      const span = 2 * overlap(next);
      if (span + .0001 < next.length) notes.push(`第 ${j + 1} 镜余量不足，${span ? `衔接缩至 ${span.toFixed(2)} 秒` : "直接切换"}`);
    }
    $("#adHandles").hidden = !notes.length;
    $("#adHandles").textContent = notes.join(" · ");
    media.value = scene.photo || scene.live ? "custom" : scene.key;
    syncSpotUI(scene);
    $("#adLive").hidden = !scene.live;
    if (scene.live) {
      const {video, offset, audio, level, name} = scene.live;
      const span = endAt(i) - scene.start;
      const next = scenes[i + 1];
      const extension = next?.transition === "dip" ? 0 : overlap(next);
      const hold = Math.max(0, span + offset + extension - video.duration);
      inPoint.max = Math.max(0, video.duration - .1);
      inPoint.value = offset;
      liveGain.value = level;
      liveGain.disabled = !audio;
      $("#adSource").textContent = `${name} · ${video.duration.toFixed(1)} 秒` + (hold > .04 ? ` · 末帧定格 ${hold.toFixed(1)} 秒` : "");
      $("#adInLabel").textContent = `${offset.toFixed(2)} s`;
      $("#adLiveLevel").textContent = audio ? `${level}%` : video.duration > 180 ? "超过 3 分钟，仅画面" : "无可用音轨";
    }
    [...strip.children].forEach((btn, j) => btn.setAttribute("aria-pressed", String(j === index)));
    window.YH.annotations.sync(scene);
  }

  // The scrubber includes 15.00, but frame 359 is the last exported picture.
  function frameTime(t) {
    return Math.min(t, duration - 1 / fps);
  }

  function inFrame(scene, i, t) {
    const next = scenes[i + 1];
    const lead = scene.transition === "dip" ? 0 : overlap(scene);
    const tail = next?.transition === "dip" ? 0 : overlap(next);
    return scene.live && t >= scene.start - lead && t < endAt(i) + tail;
  }

  async function prepareFrame(t, signal) {
    t = frameTime(t);
    await Promise.all(scenes.filter((scene, i) => inFrame(scene, i, t)).map(scene => footage.frame(scene, t, signal)));
  }

  function seek(t) {
    time = t;
    const at = frameTime(t);
    scenes.forEach((scene, i) => {
      if (inFrame(scene, i, at)) footage.sync(scene, at, !!player && t < duration);
      else scene.live?.video.pause();
    });
    timeline.value = t;
    $("#adClock").textContent = `${formatTime(t)} / 00:15`;
    const i = draw(t);
    if (i !== index) select(i);
  }

  function thumbnails() {
    strip.replaceChildren(...scenes.map((scene, i) => {
      const btn = document.createElement("button");
      const thumb = document.createElement("canvas");
      thumb.width = 192;
      thumb.height = 136;
      const image = visual(scene);
      if (image) {
        const scale = Math.max(thumb.width / image.width, thumb.height / image.height);
        const w = image.width * scale, h = image.height * scale;
        thumb.getContext("2d").drawImage(image, (thumb.width - w) * scene.x, (thumb.height - h) * scene.y, w, h);
      }
      btn.title = scene.title;
      btn.append(thumb, image ? `${scene.live ? "▶ " : ""}${scene.start}s` : "待选图");
      btn.onclick = () => { stop(); seek(scene.start + .55); };
      return btn;
    }));
    select(index);
    // 素材、拖拽取景、居中这些改动都走 thumbnails()，顺手让构图报告跟上。
    refreshRatioReport();
  }

  function stop() {
    singleEnd = null;
    scenes?.forEach(scene => scene.live?.video.pause());
    audition.halt();
    if (recording) {
      if (recording.state !== "inactive") recording.stop();
      return;
    }
    revision++;
    cancelAnimationFrame(request);
    request = null;
    player?.stop();
    player = null;
    play.textContent = "▶";
  }

  let underscoreCache = {key: "", samples: null};
  function underscore(audio) {
    const key = `${activePreset}|${scenes.map(s => s.start).join(",")}`;
    let cached = underscoreCache.key === key ? underscoreCache.samples : null;
    if (!cached) {
      cached = new Float32Array(rate * duration);
      const family = activePreset === "gather";
      const chords = family ? [[50,57,66], [47,54,62], [43,50,59], [45,52,61], [50,57,66]]
                            : [[48,55,64], [45,52,60], [41,48,57], [43,50,59], [48,55,64]];
      function note(start, pitch, sustain, level) {
        const first = Math.round(start * rate);
        const last = Math.min(cached.length, first + sustain * rate);
        const omega = 2 * Math.PI * 440 * 2 ** ((pitch - 69) / 12);
        const invRate = 1 / rate;
        const decay = -3.8 / sustain;
        for (let n = first; n < last; n++) {
          const t = (n - first) * invRate;
          const amp = level * Math.min(1, t / .024) * Math.exp(decay * t) * Math.min(1, (sustain - t) / .15);
          const angle = omega * t;
          cached[n] += amp * (Math.sin(angle) + .26 * Math.sin(2.002 * angle) + .09 * Math.sin(3 * angle));
        }
      }
      scenes.forEach((scene, i) => {
        const chord = chords[i];
        chord.forEach((pitch, k) => note(scene.start + k * .085, pitch, 4.1, .18 - k * .025));
        if (i !== 2) note(endAt(i) - (i === 4 ? 2.3 : .68), chord[1] + 12, 2.1, .12);
      });
      underscoreCache = {key, samples: cached};
    }
    const bed = audio.createBuffer(1, rate * duration, rate);
    bed.copyToChannel(cached, 0);
    return bed;
  }

  function addMusic(audio, speech, speechLevel, level) {
    const bed = audio.createBufferSource(), volume = audio.createGain();
    bed.buffer = underscore(audio);
    // Look ahead one short window. Let the bed return gradually between sentences.
    let duck = 1;
    const stepSamples = Math.round(rate / 40);
    const blockCount = duration * 40 + 4;
    let blockPeaks = null;
    if (speech && speechLevel) {
      blockPeaks = new Float32Array(blockCount);
      for (let b = 0; b < blockCount; b++) {
        const s0 = b * stepSamples;
        const s1 = Math.min(speech.length, s0 + stepSamples);
        let p = 0;
        for (let n = s0; n < s1; n++) {
          const v = speech[n];
          const a = v < 0 ? -v : v;
          if (a > p) p = a;
        }
        blockPeaks[b] = p;
      }
    }
    for (let step = 0; step <= duration * 40; step++) {
      const t = step / 40;
      let peak = 0;
      if (blockPeaks) {
        const p0 = blockPeaks[step], p1 = blockPeaks[step + 1], p2 = blockPeaks[step + 2], p3 = blockPeaks[step + 3];
        peak = Math.max(p0, p1, p2, p3);
      }
      const target = peak * speechLevel > .025 ? .32 : 1;
      duck += (target - duck) * (target < duck ? .58 : .042);
      const envelope = ease(t / .32) * ease((duration - t) / 1.2);
      volume.gain.linearRampToValueAtTime(level * duck * envelope, t);
    }
    bed.connect(volume).connect(audio.destination);
    bed.start();
  }

  async function mix(musicOnly = false) {
    const audio = new OfflineAudioContext(1, duration * rate, rate);
    if (activeTake && timing.value === "mute") return audio.startRendering();
    const take = voice;
    const level = Number(volumeInput.value) / 100;
    const speechLevel = Number(speechLevelInput.value) / 100;
    if (level) addMusic(audio, take?.getChannelData(0), speechLevel, level);
    if (!musicOnly) scenes.forEach((scene, i) => {
      if (scene.live) footage.mix(audio, scene, endAt(i));
    });
    if (take && !musicOnly) {
      const narration = audio.createBufferSource();
      narration.buffer = take;
      const gain = audio.createGain();
      gain.gain.value = speechLevel;
      gain.connect(audio.destination);
      narration.connect(gain);
      narration.start();
      if (activeTake.greeting) {
        const greeting = audio.createBufferSource();
        greeting.buffer = activeTake.greeting;
        greeting.connect(gain);
        greeting.start(activeTake.greetingAt);
      }
    }
    const mixed = await audio.startRendering();
    const data = mixed.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    if (peak > .94) {
      const scale = .94 / peak;
      for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
    return mixed;
  }

  play.onclick = async () => {
    if (request) return stop();
    $("#previewVideo").pause();
    $("#programVideo").pause();
    window.YH.founder.pause();
    const id = ++revision;
    try {
      sound ||= new AudioContext();
      await sound.resume();
      const audio = await mix();
      if (revision !== id || exporting) return;
      if (time >= duration) seek(0);
      await prepareFrame(time);
      if (revision !== id || exporting) return;
      player = sound.createBufferSource();
      player.buffer = audio;
      player.connect(sound.destination);
      started = sound.currentTime - time;
      const until = singleEnd ?? duration;
      player.start(0, time, until - time);
      play.textContent = "Ⅱ";
      function tick() {
        const elapsed = sound.currentTime - started;
        seek(Math.min(singleEnd ? until - 1 / fps : until, elapsed));
        if (elapsed >= until) stop();
        else request = requestAnimationFrame(tick);
      }
      tick();
    } catch (error) {
      if (id !== revision) return;
      stop();
      status.textContent = error.message || "无法播放，请检查素材与浏览器设置";
    }
  };

  function reset(restore = false) {
    stop();
    reference = null;
    templateStarts = null;
    templateApplied = false;
    templateRhythm = false;
    // 切换主题 / 新建项目会清掉模板节奏，下拉也要跟着回落，否则会一直停在「固定分镜」。
    // 现有两条调用路径（newReel() 与初始化）走到这里时 activeTake 必为 null，这行恒等于 auto；
    // activeTake?.timing 只是给将来直接调 reset() 留的兜底（对外暴露的 window.YH.studio.reset 是 newReel）。
    timing.value = activeTake?.timing || "auto";
    $("#adGradeInfo").textContent = "";
    $("#adBalance").textContent = "自动校正";
    cachedFilm = null;
    activePreset = preset.value;
    filmStyle.reset(activePreset, restore);
    captions.reset(activePreset, restore);
    scenes?.forEach(footage.release);
    scenes = reels[preset.value].map(([start, key, title, line, motion, x, transition, length, words]) =>
      ({start, key, title, line, motion, x, y: .5, transition, length, words}));
    if (spotPickMode || spotDrag) leaveSpotPick();
    if (restore) {
      restoreSpots();
      const savedPromo = readPromoQuotes()[activePreset];
      if (savedPromo && scenes[2]) scenes[2].promoQuote = savedPromo;
    } else clearSpots();
    window.YH.annotations.reset(scenes, activePreset, restore);
    index = 0;
    status.textContent = "";
    thumbnails();
    renderScript();
    seek(.6);
  }

  // 模板模式下替换素材保留模板的取景与调色；跟随采样点绑定旧素材，必须丢弃。
  function swapMedia(shot, patch, defaults) {
    const keep = templateApplied
      ? {fit: shot.fit, box: shot.box, grade: shot.grade, x: shot.x, y: shot.y, motion: shot.motion}
      : defaults;
    footage.release(shot);
    Object.assign(shot, keep, patch);
  }

  media.replaceChildren(...Object.entries(names).map(([key, name]) => new Option(name, key)));
  const custom = new Option("本地素材", "custom");
  custom.disabled = true;
  media.append(custom);
  media.onchange = () => {
    const shot = scenes[index];
    swapMedia(shot, {key: media.value}, {x: media.value === "kitchen" ? .33 : .5, y: .5});
    thumbnails();
    draw(time);
  };
  timeline.oninput = () => { stop(); seek(Number(timeline.value)); };
  transition.onchange = length.onchange = () => {
    const scene = scenes[index];
    scene.transition = transition.value;
    scene.length = Number(length.value);
    length.disabled = scene.transition === "cut";
    select(index);
    seek(scene.start + .55);
    refreshRatioReport();
  };
  $("#adSettings").addEventListener("focusin", event => {
    if (!speechJob && !event.target.closest("#adLoop, #adShotPlay, #adTailPlay")) stop();
  });
  $("#adSettings").oninput = event => {
    const ref = scenes[index].quote;
    if (ref && event.target.id === "adTitle") ref.titleEdited = true;
    Object.assign(scenes[index], {title: $("#adTitle").value, line: $("#adLine").value, motion: $("#adMotion").value});
    strip.children[index].title = scenes[index].title;
    draw(time);
  };
  // 运镜提交后报告也要重算：oninput 只重绘画面，报告仍指着旧运镜算出来的最差镜头
  // （评审实测：第 4 镜 in → pan，面板仍写 9:16 第 4 镜 64%，实际是 9:16 第 4 镜 55% / 4:5 第 4 镜 92%）。
  // 单独挂 change 而不是塞进 oninput：输入或拖动过程中不逐次重算。
  $("#adMotion").onchange = () => refreshRatioReport();
  $("#adReplace").onclick = () => $("#adPhoto").click();
  $("#adVideoBtn").onclick = () => $("#adVideo").click();
  $("#adVideo").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    stop();
    const shot = scenes[index], id = revision;
    status.textContent = "正在读取本地视频…";
    try {
      const live = await footage.open(file, rate);
      if (revision !== id || shot !== scenes[index]) { footage.release({live}); return; }
      cachedFilm = null;
      swapMedia(shot, {live}, {x: .5, y: .5, motion: "still"});
      live.video.onseeked = () => {
        if (!tracking && !exporting && !player && !play.disabled && shot.live === live) {
          draw(time);
          if (shot === scenes[index]) thumbnails();
        }
      };
      thumbnails();
      seek(shot.start + .55);
      status.textContent = "";
    } catch (error) { if (id === revision) status.textContent = error.message; }
  };
  inPoint.oninput = () => {
    const shot = scenes[index];
    shot.live.offset = Number(inPoint.value);
    shot.track = shot.undoFocus = null;
    select(index);
    seek(shot.start);
  };
  liveGain.oninput = () => {
    scenes[index].live.level = Number(liveGain.value);
    $("#adLiveLevel").textContent = `${liveGain.value}%`;
  };
  $("#adShotPlay").onclick = () => {
    stop();
    singleEnd = endAt(index);
    seek(scenes[index].start);
    play.onclick();
  };
  $("#adPhoto").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const shot = scenes[index], id = ++revision;
    try {
      if (file.size > 24 * 1024 * 1024) throw new Error("照片过大");
      let photo = await createImageBitmap(file);
      if (photo.width * photo.height > 8000000) {
        const scale = Math.sqrt(8000000 / (photo.width * photo.height));
        const smaller = await createImageBitmap(photo, {resizeWidth: Math.round(photo.width * scale),
          resizeHeight: Math.round(photo.height * scale), resizeQuality: "high"});
        photo.close();
        photo = smaller;
      }
      if (id !== revision) { photo.close(); return; }
      swapMedia(shot, {photo}, {x: .5, y: .5});
      thumbnails();
      draw(time);
      status.textContent = "";
    } catch { status.textContent = "请选择 24 MB 以内的 JPG、PNG 或 WebP 照片"; }
  };
  function setGrade(settings, immediate = true) {
    scenes[index].grade = settings;
    cachedFilm = null;
    if (immediate) {
      updateFocus();
    } else {
      evLabel.textContent = `${Number(ev.value).toFixed(2)} EV`;
      warmLabel.textContent = warm.value;
      scheduleDraw();
    }
  }
  ev.oninput = warm.oninput = () => setGrade({ev: Number(ev.value), warm: Number(warm.value)}, false);
  $("#adOriginal").onclick = () => setGrade(null);
  $("#adReference").onclick = () => {
    try {
      reference = framing.sample(visual(scenes[index]));
      $("#adGradeInfo").textContent = `参考 · 第 ${index+1} 镜 ${time.toFixed(2)} 秒`;
      $("#adBalance").textContent = "匹配参考";
    } catch (error) { status.textContent = error.message; }
  };
  $("#adBalance").onclick = () => {
    try { setGrade(framing.balance(visual(scenes[index]), reference)); }
    catch (error) { status.textContent = error.message; }
  };

  function drawFocus(scene, clock) {
    const image = visual(scene);
    if (!image) return;
    const c = focusMap.getContext("2d");
    const w = focusMap.width = Math.round(480 * Math.min(1, image.width / image.height));
    const h = focusMap.height = Math.round(w * image.height / image.width);
    focusMap.style.maxWidth = `${w}px`;
    c.drawImage(image, 0, 0, w, h);
    const box = subject(scene, clock);
    const frame = shotCrop(scene, image, Number($("#adRatioCheck").value), clock);
    c.lineWidth = 2;
    c.strokeStyle = "#71ffce";
    c.strokeRect(frame.x*w, frame.y*h, frame.width*w, frame.height*h);
    c.strokeStyle = "#ffbd55";
    c.strokeRect((box.x-box.w/2)*w, (box.y-box.h/2)*h, box.w*w, box.h*h);
    const lost = scene.track?.filter(point => point.lost).length || 0;
    $("#adFocusInfo").textContent = `主体保留 ${framing.retention(box, frame)}%` + (lost ? ` · ${lost} 个采样点失跟，已保持位置` : "");
  }
  function rememberFocus(scene) {
    const {fit, box, track, x, y, spot} = scene;
    scene.undoFocus = {fit, box, track, x, y, spot: spot ? {...spot} : null, annot: window.YH.annotations.snapshot(scene)};
    cachedFilm = null;
  }
  // 报告只在已经显示时重算：取景或素材一变就刷新，避免出现「报告还指着旧镜头」的过期读数
  // （评审实测：改完取景报告仍写第 4 镜 64%，点导出才重算成第 5 镜 75%，用户会照着报告改错镜头）。
  function refreshRatioReport() {
    if (!$("#adRatioReport").hidden) showRatioReport();
  }
  function updateFocus() { select(index); draw(time); refreshRatioReport(); }
  // 每个目标比例都用导出时的同一套裁切几何逐镜取最差保留率，结果由真实几何算出而非预设。
  function composition(width, height) {
    let worst = {keep: 100, shot: 0, missing: 0};
    scenes.forEach((scene, i) => {
      const image = visual(scene);
      if (!image) { worst.missing++; return; }
      const from = Math.max(0, scene.start - overlap(scene));
      const to = Math.min(frameTime(duration), endAt(i) + overlap(scenes[i + 1]));
      for (let clock = from; clock <= to + 1e-6; clock += .25) {
        const keep = framing.retention(subject(scene, clock), shotCrop(scene, image, width / height, clock, width));
        if (keep < worst.keep) worst = {keep, shot: i + 1, missing: worst.missing};
      }
    });
    return worst;
  }
  function ratioReport() {
    return RATIOS.map(ratio => ({...ratio, ...composition(ratio.width, ratio.height)}));
  }
  function showRatioReport(report = ratioReport()) {
    const box = $("#adRatioReport");
    box.replaceChildren(...report.map(ratio => {
      const line = document.createElement("div");
      const size = `${ratio.name}（${ratio.width} × ${ratio.height}）`;
      line.textContent = ratio.missing ? `${size} · 有 ${ratio.missing} 镜未选素材，无法检查`
        : ratio.keep >= 100 ? `${size} · 构图检查通过 · 主体保留 100%`
        : `${size} · 构图检查未通过 · 第 ${ratio.shot} 镜主体仅保留 ${ratio.keep}%`;
      return line;
    }));
    box.hidden = !report.length;
    return report;
  }
  $("#adFraming").ontoggle = () => {
    if ($("#adFraming").open) { drawFocus(scenes[index], frameTime(time)); showRatioReport(); }
  };
  $("#adRatioCheck").onchange = updateFocus;
  fit.onchange = () => { rememberFocus(scenes[index]); scenes[index].fit = fit.value; updateFocus(); };
  $("#adUndoFocus").onclick = () => {
    const scene = scenes[index];
    Object.assign(scene, scene.undoFocus, {undoFocus: null});
    cachedFilm = null;
    saveSpots();
    window.YH.annotations.persist();
    updateFocus();
  };
  const SPOT_STORAGE = "yanhu-studio-spot-v1";
  const spotOn = $("#adSpotOn"), spotShape = $("#adSpotShape"), spotFollow = $("#adSpotFollow");
  const spotDim = $("#adSpotDim"), spotFeather = $("#adSpotFeather");
  const spotDimLabel = $("#adSpotDimLabel"), spotFeatherLabel = $("#adSpotFeatherLabel"), spotInfo = $("#adSpotInfo");
  const spotPickButton = $("#adSpotPick");
  let spotPickMode = false, spotDrag = null;
  function sanitizeSpot(raw) {
    const {clamp} = window.YH.utils;
    const num = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
    raw = raw && typeof raw === "object" ? raw : {};
    return {
      on: !!raw.on,
      x: clamp(num(raw.x, .5), 0, 1), y: clamp(num(raw.y, .5), 0, 1),
      w: clamp(num(raw.w, .4), .02, 1), h: clamp(num(raw.h, .4), .02, 1),
      dim: clamp(num(raw.dim, .55), 0, 1),
      feather: clamp(num(raw.feather, .08), 0, .5),
      shape: raw.shape === "ellipse" ? "ellipse" : "rounded",
      follow: !!raw.follow
    };
  }
  function ensureSpot(scene) {
    scene.spot = sanitizeSpot(scene.spot);
    return scene.spot;
  }
  // Each theme keeps its own slot, so switching themes never drops another theme's spots.
  function spotKey() { return `${SPOT_STORAGE}:${activePreset}`; }
  function saveSpots() {
    try {
      localStorage.setItem(spotKey(), JSON.stringify({
        preset: activePreset,
        spots: scenes.map(scene => scene.spot ? sanitizeSpot(scene.spot) : null)
      }));
    } catch {}
  }
  function restoreSpots() {
    try {
      const saved = JSON.parse(localStorage.getItem(spotKey()) || "null");
      if (!saved || saved.preset !== activePreset || !Array.isArray(saved.spots)) return;
      scenes.forEach((scene, i) => {
        const raw = saved.spots[i];
        // Restore mirrors save: a switched-off spotlight keeps its shape and feather.
        if (raw && typeof raw === "object") scene.spot = sanitizeSpot(raw);
      });
    } catch {}
  }
  function clearSpots() {
    try { localStorage.removeItem(spotKey()); } catch {}
  }
  // Pick mode only waits for a box on the preview: Esc, the button again, another
  // control, or a shot change leaves it, so a later click can never silently move
  // the spotlight. Leaving keeps the spotlight as it is; 撤销取景 still reverts it.
  function leaveSpotPick(note = "") {
    spotPickMode = false;
    spotDrag = null;
    spotPickButton.setAttribute("aria-pressed", "false");
    status.textContent = note;
  }
  function syncSpotUI(scene) {
    $("#adUndoFocus").disabled = !scene?.undoFocus;
    const spot = scene?.spot && typeof scene.spot === "object" ? sanitizeSpot(scene.spot) : null;
    spotOn.checked = !!spot?.on;
    spotShape.value = spot?.shape === "ellipse" ? "ellipse" : "rounded";
    spotFollow.checked = !!spot?.follow;
    spotDim.value = String(spot?.dim ?? .55);
    spotFeather.value = String(spot?.feather ?? .08);
    spotDimLabel.textContent = `${Math.round((spot?.dim ?? .55) * 100)}%`;
    spotFeatherLabel.textContent = `${Math.round((spot?.feather ?? .08) * 100)}%`;
    spotInfo.textContent = !spot?.on ? "关闭"
      : spot.follow ? "跟随主体框"
      : `中心 ${Math.round(spot.x * 100)}% / ${Math.round(spot.y * 100)}% · 范围 ${Math.round(spot.w * 100)}% × ${Math.round(spot.h * 100)}%`;
  }
  function updateSpot(mutate, remember = true) {
    const scene = scenes[index];
    if (remember) rememberFocus(scene);
    mutate(ensureSpot(scene));
    cachedFilm = null;
    saveSpots();
    syncSpotUI(scene);
    draw(time);
  }
  spotOn.onchange = () => updateSpot(spot => { spot.on = spotOn.checked; });
  spotShape.onchange = () => updateSpot(spot => { spot.shape = spotShape.value === "ellipse" ? "ellipse" : "rounded"; });
  spotFollow.onchange = () => updateSpot(spot => { spot.follow = spotFollow.checked; });
  for (const input of [spotDim, spotFeather]) {
    input.addEventListener("pointerdown", () => rememberFocus(scenes[index]));
    input.addEventListener("keydown", e => { if (!e.repeat) rememberFocus(scenes[index]); });
    input.oninput = () => {
      const spot = ensureSpot(scenes[index]);
      if (input === spotDim) spot.dim = Number(spotDim.value);
      else spot.feather = Number(spotFeather.value);
      cachedFilm = null;
      saveSpots();
      syncSpotUI(scenes[index]);
      scheduleDraw();
    };
  }
  spotPickButton.onclick = () => {
    if (spotPickMode) { leaveSpotPick("已取消框选聚光灯"); return; }
    const scene = scenes[index];
    rememberFocus(scene);
    const spot = ensureSpot(scene);
    spot.on = true;
    spotPickMode = true;
    spotPickButton.setAttribute("aria-pressed", "true");
    cachedFilm = null;
    saveSpots();
    syncSpotUI(scene);
    status.textContent = "请在预览画面上拖动框选聚光灯区域，按 Esc 取消";
    draw(time);
  };
  $("#adSpotSubject").onclick = () => {
    const box = subject(scenes[index], frameTime(time));
    updateSpot(spot => { Object.assign(spot, {on: true, follow: true, x: box.x, y: box.y, w: box.w, h: box.h}); });
  };
  // Any pointer that goes down anywhere but the preview or the pick button ends the
  // wait, so the status hint never outlives the pick.
  document.addEventListener("pointerdown", event => {
    if (spotPickMode && event.target !== canvas && !spotPickButton.contains(event.target)) leaveSpotPick();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && (spotPickMode || spotDrag)) leaveSpotPick("已取消框选聚光灯");
  });
  function spotPoint(e) {
    const r = canvas.getBoundingClientRect(), {clamp} = window.YH.utils;
    return {x: clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1),
      y: clamp((e.clientY - r.top) / Math.max(1, r.height), 0, 1)};
  }
  function cursor(e) {
    const r = focusMap.getBoundingClientRect();
    return {x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height};
  }
  focusMap.onpointerdown = e => {
    if (play.disabled) return;
    stop();
    anchor = cursor(e);
    focusMap.setPointerCapture(e.pointerId);
  };
  focusMap.onpointerup = e => {
    if (!anchor || !focusMap.hasPointerCapture(e.pointerId)) return;
    const scene = scenes[index], end = cursor(e), {clamp} = window.YH.utils;
    const w = clamp(Math.abs(end.x-anchor.x) || .2, .06, 1);
    const h = clamp(Math.abs(end.y-anchor.y) || .25, .06, 1);
    rememberFocus(scene);
    scene.box = {x: clamp((end.x+anchor.x)/2, w/2, 1-w/2), y: clamp((end.y+anchor.y)/2, h/2, 1-h/2), w, h};
    scene.track = anchor = null;
    scene.fit = "follow";
    updateFocus();
  };
  $("#adTrack").onclick = async () => {
    const scene = scenes[index];
    if (!scene.live || tracking) return;
    stop();
    tracking = new AbortController();
    busy(true);
    status.textContent = "正在跟随主体…";
    try {
      const at = frameTime(time);
      const points = await framing.track(scene, subject(scene, at), at, scene.start - overlap(scene),
        endAt(index) + overlap(scenes[index+1]), tracking.signal);
      rememberFocus(scene);
      scene.track = points;
      scene.fit = "follow";
      status.textContent = `跟随完成 · ${points.length} 个采样点`;
    } catch (error) { status.textContent = tracking.signal.aborted ? "已取消跟随" : error.message; }
    finally { tracking = null; busy(false); select(index); seek(time); refreshRatioReport(); }
  };
  let drag;
  canvas.onpointerdown = e => {
    if (play.disabled) return;
    const scene = scenes[index];
    if (spotPickMode || (spotPanel.open && !!scene.spot?.on)) {
      stop();
      canvas.setPointerCapture(e.pointerId);
      spotDrag = {anchor: spotPoint(e), moved: false};
      return;
    }
    if (fit.value !== "manual") return;
    stop();
    canvas.setPointerCapture(e.pointerId);
    const shot = scenes[index];
    drag = {x: e.clientX, y: e.clientY, startX: shot.x, startY: shot.y};
  };
  canvas.onpointermove = e => {
    if (spotDrag && canvas.hasPointerCapture(e.pointerId)) {
      const scene = scenes[index], end = spotPoint(e), {clamp} = window.YH.utils;
      if (!spotDrag.moved && (Math.abs(end.x - spotDrag.anchor.x) > .004 || Math.abs(end.y - spotDrag.anchor.y) > .004)) {
        rememberFocus(scene);
        spotDrag.moved = true;
      }
      if (!spotDrag.moved) return;
      const w = clamp(Math.abs(end.x - spotDrag.anchor.x), .06, 1);
      const h = clamp(Math.abs(end.y - spotDrag.anchor.y), .06, 1);
      const spot = ensureSpot(scene);
      Object.assign(spot, {
        on: true, follow: false,
        x: clamp((end.x + spotDrag.anchor.x) / 2, w / 2, 1 - w / 2),
        y: clamp((end.y + spotDrag.anchor.y) / 2, h / 2, 1 - h / 2),
        w, h
      });
      cachedFilm = null;
      saveSpots();
      syncSpotUI(scene);
      scheduleDraw();
      return;
    }
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    const scene = scenes[index], im = visual(scene);
    if (!im) return;
    const scale = Math.max(canvas.clientWidth / im.width, canvas.clientHeight / im.height);
    scene.x = window.YH.utils.clamp(drag.startX - (e.clientX - drag.x) / Math.max(1, im.width * scale - canvas.clientWidth), 0, 1);
    scene.y = window.YH.utils.clamp(drag.startY - (e.clientY - drag.y) / Math.max(1, im.height * scale - canvas.clientHeight), 0, 1);
    scheduleDraw();
  };
  canvas.onlostpointercapture = () => {
    if (spotDrag) {
      const scene = scenes[index];
      if (!spotDrag.moved) {
        const {clamp} = window.YH.utils;
        rememberFocus(scene);
        const spot = ensureSpot(scene), w = spot.w, h = spot.h;
        Object.assign(spot, {
          on: true, follow: false,
          x: clamp(spotDrag.anchor.x, w / 2, 1 - w / 2),
          y: clamp(spotDrag.anchor.y, h / 2, 1 - h / 2)
        });
      }
      leaveSpotPick();
      cachedFilm = null;
      saveSpots();
      syncSpotUI(scene);
      select(index);
      draw(time);
      return;
    }
    drag = null;
    thumbnails();
  };
  $("#adCenter").onclick = () => { Object.assign(scenes[index], {x: .5, y: .5}); thumbnails(); draw(time); };
  const quote = $("#adQuote");
  function syncQuote() {
    const source = $("#filmSource").value.trim(), words = $("#filmInterview").value.trim();
    quote.hidden = !$("#filmConsent").checked || !source || !words;
    let changed = false;
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (!scene.quote) continue;
      if (!quote.hidden && scene.quote.source === source && scene.quote.words === words) continue;
      const ref = scene.quote;
      if (!ref.titleEdited || window.YH.utils.stripQuote(scene.title, ref.words) !== scene.title) scene.title = ref.title;
      // The subtitle is an attributed field until withdrawal, even after edits.
      scene.line = ref.line;
      if (scene.words && window.YH.utils.stripQuote(scene.words, ref.words) !== scene.words) {
        scene.words = reels[activePreset]?.[i]?.[8] || "";
        const scriptInput = $("#adScript").querySelectorAll("input")[i];
        if (scriptInput) scriptInput.value = scene.words;
      }
      delete scene.quote;
      changed = true;
    }
    if (changed) {
      exporting?.abort();
      cachedFilm = null;
      thumbnails();
      draw(time);
    }
  }
  const PROMO_QUOTES_KEY = "yanhu-studio-promo-quotes-v1";
  function readPromoQuotes() {
    try {
      const data = JSON.parse(localStorage.getItem(PROMO_QUOTES_KEY) || "{}");
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch { return {}; }
  }
  function writePromoQuote(theme, words) {
    try {
      const map = readPromoQuotes();
      if (words) map[theme] = words;
      else delete map[theme];
      if (Object.keys(map).length) localStorage.setItem(PROMO_QUOTES_KEY, JSON.stringify(map));
      else localStorage.removeItem(PROMO_QUOTES_KEY);
    } catch { /* 存储不可用时仅清理内存态 */ }
  }
  document.addEventListener("yh:interview-withdrawn", () => {
    captions.clear();
    syncQuote();
    cachedFilm = null;
    const storedQuotes = new Set(Object.values(readPromoQuotes()).filter(q => typeof q === "string" && q.trim()));
    if (scenes[2].promoQuote) {
      const words = scenes[2].promoQuote;
      storedQuotes.add(words);
      delete scenes[2].promoQuote;
      exporting?.abort();
      stop();
      if (activeTake?.script) clearVoice.onclick();
      previousTake = null;
      $("#adHistory").hidden = true;
      if (speechJob) cancelSpeech();
      $("#adDiff").textContent = "";
      const fallback = reels[activePreset][2];
      const scene = scenes[2];
      scene.title = fallback[2];
      scene.words = fallback[8];
      const cleaned = window.YH.utils.stripQuote(paragraph.value, words).trim();
      const rebuilt = scenes.map(s => s.words).filter(Boolean).map(w => /[。！？]$/.test(w) ? w : w + "。").join("");
      paragraph.value = cleaned && cleaned !== paragraph.value.trim() ? cleaned : rebuilt;
      $("#adScript").querySelectorAll("input")[2].value = scenes[2].words;
      if (index === 2) select(2);
      thumbnails();
      draw(time);
    }
    try { localStorage.removeItem(PROMO_QUOTES_KEY); } catch { /* 忽略 */ }
    for (const pq of storedQuotes) window.YH.annotations.purge(pq, true);
  });
  for (const field of [$("#filmConsent"), $("#filmSource"), $("#filmInterview")]) {
    field.addEventListener("change", syncQuote);
    field.addEventListener("input", syncQuote);
  }
  quote.onclick = () => {
    syncQuote();
    const words = window.YH.founder.recheck();
    if (quote.hidden || !words) return;
    if (words.length > 30) {
      status.textContent = "请在采访整理中选取 30 字以内的原话并确认";
      return;
    }
    const shot = scenes[index];
    shot.quote ||= {source: $("#filmSource").value.trim(), words, title: shot.title, line: shot.line};
    shot.quote.titleEdited = false;
    shot.title = "何世榴说";
    shot.line = `“${words}”`;
    thumbnails();
    draw(time);
  };
  const clearVoice = $("#adClearVoice"), voiceInfo = $("#adVoiceInfo");
  const speak = $("#adSpeak"), record = $("#adRecord"), speaker = $("#adSpeaker");
  const reading = $("#adReading"), paragraph = $("#adParagraph"), speed = $("#adSpeed");
  const provider = $("#adProvider"), style = $("#adStyle"), engineInfo = $("#adEngine");
  const localSpeakers = [...speaker.options];
  let engines = {};
  const timing = $("#adTiming"), tail = $("#adTail");
  const audition = window.YH.audition({stop, mix, rate, duration, select: buffer => {
    if (voice !== buffer) captions.clear();
    voice = buffer;
    syncTiming();
  }});
  let recording, activeTake, previousTake, speechJob;
  function syncTiming() {
    if (!scenes) return;
    const muted = timing.value === "mute";
    const end = voice ? audition.lastActive(voice) : 0;
    const greeting = activeTake?.greeting;
    const finalSound = greeting ? activeTake.greetingAt + audition.lastActive(greeting) : end;
    const gap = duration - finalSound;
    const fixed = templateStarts || reels[activePreset].map(row => row[0]);
    const follow = end > 0 && timing.value === "auto" && activeTake?.script?.mode !== "shots";
    // 兜底：模板节奏仍在库里却走到跟随口播分支时必须给出提示，不能静默改写起点。
    if (follow && templateStarts) status.textContent = "模板分镜节奏已停用 · 当前按口播长度重排起点";
    const closing = Math.min(12.7, Math.max(8, finalSound - 1.8));
    const invitation = greeting ? Math.min(closing - 1.2, Math.max(6.5, end)) : closing * .78;
    const starts = follow ? [0, invitation * .31, invitation * .65, invitation, closing] : fixed;
    scenes.forEach((scene, i) => { scene.start = Math.round(starts[i] * 10) / 10; });
    $("#adScript").querySelectorAll("label").forEach((label, i) => { label.firstChild.textContent = `${scenes[i].start} s`; });
    tail.dataset.warning = String(gap > 2 && !muted && timing.value !== "keep");
    tail.textContent = muted ? "导出静音版" : `人声至 ${finalSound.toFixed(2)} 秒 · 余 ${gap.toFixed(2)} 秒 · 落版 ${scenes[4].start} 秒`;
    $("#adGreetingBtn").hidden = muted || !!greeting || !voice || end > duration - .6;
    $("#adRemoveGreeting").hidden = !greeting;
    cachedFilm = null;
    thumbnails();
    seek(time);
  }
  timing.onchange = () => {
    stop();
    // 没有旁白时 #adMonitor 整段隐藏，界面点不到这个下拉；这里仍然加护栏，
    // 免得脚本或后续改动触发 change 时在 activeTake 上抛错并中断 syncTiming()。
    if (activeTake) activeTake.timing = timing.value;
    // 只有切到「跟随口播」才算放弃模板节奏：keep / mute 不按口播重排起点，模板起点仍在生效。
    // 若按「是否 fixed」判定，状态栏会说反，下一次导入旁白还会把用户选的档位打回 auto。
    templateRhythm = templateStarts !== null && timing.value !== "auto";
    if (templateStarts) {
      status.textContent = timing.value === "auto"
        ? "已改回跟随口播 · 模板的分镜节奏不再生效"
        : timing.value === "fixed"
          ? "已切回固定分镜 · 模板的分镜节奏重新生效"
          : `已切换到${timing.value === "keep" ? "保留留白" : "静音门店版"} · 模板的分镜节奏仍生效`;
    }
    syncTiming();
  };
  $("#adTailPlay").onclick = () => { stop(); seek(Math.max(0, scenes[3].start - .7)); play.onclick(); };
  $("#adGreetingBtn").onclick = () => $("#adGreeting").click();
  $("#adGreeting").onchange = async event => {
    const file = event.target.files[0], item = activeTake;
    event.target.value = "";
    if (!file || !item) return;
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error("现场招呼文件上限 16 MB");
      const audio = new OfflineAudioContext(1, rate, rate);
      const clip = await audio.decodeAudioData(await file.arrayBuffer());
      if (activeTake !== item || exporting) return;
      if (!audition.lastActive(clip)) throw new Error("招呼音频没有可听内容，请换一段录音");
      const earliest = audition.lastActive(voice) + .12;
      if (earliest + clip.duration > duration) throw new Error(`招呼过长，最多可补 ${(duration - earliest).toFixed(1)} 秒`);
      item.greetingAt = Math.max(earliest, duration - .5 - clip.duration);
      item.greeting = clip;
      status.textContent = `招呼从 ${item.greetingAt.toFixed(1)} 秒开始`;
      syncTiming();
    } catch (error) { status.textContent = error.message; }
  };
  $("#adRemoveGreeting").onclick = () => { delete activeTake.greeting; syncTiming(); };
  $("#adInvite").onclick = () => {
    const place = $("#adLocation").value.split(/[·、，]/)[0].trim() || "店里";
    const text = paragraph.value.trim();
    if (/周末|带爸妈|带家人|约上|来尝|来吃/.test(text)) return status.textContent = "稿中已有邀请，请直接修改结尾";
    const next = text + (text && !/[。！？]$/.test(text) ? "。" : "") + `这个周末，带家人来${place}，吃顿自贡菜吧。`;
    if (next.length > paragraph.maxLength) return status.textContent = "请精简前文，给邀请留些时间";
    paragraph.value = next;
    invalidateVoice();
    paragraph.focus();
  };
  function scriptState() {
    return {text: paragraph.value, lines: scenes.map(s => s.words), mode: reading.value,
      speaker: speaker.value, speed: speed.value, engine: provider.value, style: style.value};
  }
  function showTake(item) {
    activeTake = item;
    // 套用模板后分镜节奏归模板管：导入 / 录制 / 生成旁白与「还原」都会走到这里，
    // 而 audition.prepare() 返回的 take 不带 timing 字段，沿用 item?.timing 会把它打回
    // 「跟随口播」，syncTiming() 随即按口播长度静默重算起点，模板节奏丢失。
    // 用户手动选过的 keep / mute 档位同样要保留，不能一律打回 fixed。
    timing.value = templateRhythm ? (timing.value === "auto" ? "fixed" : timing.value) : (item?.timing || "auto");
    audition.show(item);
    clearVoice.hidden = !item;
    voiceInfo.textContent = item ? `${item.label} · ${voice.duration.toFixed(1)}s` : "15 秒内";
    $("#adDraftState").textContent = item?.script ? "已生成" : previousTake?.script ? "稿件已修改，待生成" : "";
    $("#adHistory").hidden = !previousTake;
    if (previousTake) {
      const copy = state => state.mode === "flow" ? state.text : state.lines.join(" / ");
      const old = previousTake.script && copy(previousTake.script);
      const now = copy(scriptState());
      $("#adDiff").textContent = old && old !== now ? `原稿　${old}\n现稿　${now}` : previousTake.label;
    }
  }
  function invalidateVoice() {
    if (speechJob) cancelSpeech();
    if (activeTake?.script) previousTake = activeTake;
    showTake(activeTake?.script ? null : activeTake);
  }
  $("#adRestore").onclick = () => {
    stop();
    const item = previousTake;
    previousTake = activeTake;
    if (item.script) {
      const state = item.script;
      provider.value = state.engine;
      syncProvider();
      style.value = state.style;
      paragraph.value = state.text;
      speed.value = state.speed;
      speaker.value = state.speaker;
      reading.value = state.mode;
      syncReading();
      $("#adScript").querySelectorAll("input").forEach((input, i) => {
        scenes[i].words = input.value = state.lines[i];
      });
    }
    showTake(item);
    status.textContent = "";
  };
  function renderScript(text = scripts[activePreset]) {
    paragraph.value = text;
    reading.value = "flow";
    syncReading();
    if (provider.value === "kokoro") speaker.value = activePreset === "gather" ? "31" : "68";
    speed.value = "1";
    $("#adScript").replaceChildren(...scenes.map(scene => {
      const row = document.createElement("label");
      const input = document.createElement("input");
      input.value = scene.words;
      input.maxLength = 32;
      input.oninput = () => {
        scene.words = input.value;
        invalidateVoice();
      };
      row.append(`${scene.start} s`, input);
      return row;
    }));
  }
  async function loadVoice(blob, label, id, generated = false) {
    if (blob.size > 16 * 1024 * 1024) throw new Error("旁白文件上限为 16 MB");
    const decoder = new OfflineAudioContext(1, rate, rate);
    const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    if (id !== revision) return;
    if (decoded.duration > duration + .05 && !recording) throw new Error("旁白超过 15 秒，请先精简");
    const item = await audition.prepare(decoded);
    if (id !== revision) return;
    if (activeTake) previousTake = activeTake;
    const take = {...item, label, script: generated ? scriptState() : null};
    // 模板节奏生效期间，新 take 要记下当前档位，否则 timing.onchange 记账与后续还原会对不上。
    if (templateRhythm) take.timing = timing.value;
    showTake(take);
    // 模板节奏停用时也要留提示：syncTiming() 刚写的说明不能被这里清掉。
    status.textContent = templateRhythm ? "旁白已导入 · 模板分镜节奏保持不变"
      : templateStarts ? "旁白已导入 · 模板分镜节奏已停用，按口播长度重排起点" : "";
  }
  function syncProvider() {
    const engine = engines[provider.value];
    const local = provider.value === "kokoro";
    reading.hidden = speed.hidden = !local;
    style.hidden = !engine?.style;
    $("#adResample").hidden = provider.value !== "qwen";
    if (local) {
      speaker.replaceChildren(...localSpeakers);
      speaker.value = activePreset === "gather" ? "31" : "68";
    } else {
      reading.value = "flow";
      speed.value = "1";
      speaker.replaceChildren(...Object.entries(engine?.speakers || {}).map(([key, name]) => new Option(name, key)));
    }
    syncReading();
    speak.disabled = !engine;
    engineInfo.textContent = engine ? engine.label : "可导入或录制旁白";
  }
  fetch("/api/status").then(res => res.json()).then(info => {
    engines = info.voiceEngines || (info.narration ? {kokoro: {label: "Kokoro · 本机"}} : {});
    provider.replaceChildren(...Object.entries(engines).map(([key, spec]) => new Option(spec.label, key)));
    provider.hidden = speaker.hidden = !provider.options.length;
    syncProvider();
  }).catch(() => { engineInfo.textContent = "本地配音服务未连接"; });
  provider.onchange = () => { syncProvider(); invalidateVoice(); };
  style.oninput = invalidateVoice;
  speaker.onchange = speed.onchange = paragraph.oninput = invalidateVoice;
  function syncReading() {
    paragraph.hidden = reading.value !== "flow";
    $("#adInvite").hidden = paragraph.hidden;
    $("#adScript").hidden = !paragraph.hidden;
  }
  reading.onchange = () => { syncReading(); invalidateVoice(); };
  function cancelSpeech() {
    const job = speechJob;
    if (!job) return;
    speechJob = null;
    revision++;
    job.controller.abort();
    busy(false);
    status.textContent = "已取消配音";
    if (job.engine === "qwen") {
      fetch("/api/studio/voice/cancel", {method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({jobId: job.id})}).catch(() => {});
    }
  }
  async function generateVoice(regenerate) {
    if (speechJob || recording || exporting) return;
    const engine = provider.value;
    if (engine === "api" && !confirm("将本段朗读稿发给已配置的语音 API 合成？")) return;
    stop();
    const id = revision;
    const job = {engine, id: crypto.randomUUID?.() || window.YH.utils.uid() + window.YH.utils.uid(), controller: new AbortController()};
    speechJob = job;
    busy(true);
    if (reading.value === "flow") {
      $("#adSettings").disabled = false;
      for (const input of $("#adSettings").querySelectorAll("input,select,button,textarea")) {
        if (input === paragraph || input.disabled) continue;
        input.disabled = true;
        input.dataset.voiceBusy = "1";
      }
    }
    $("#adCancel").textContent = "取消配音";
    const continuous = reading.value === "flow";
    const script = continuous ? {text: paragraph.value} : {lines: scenes.map(s => s.words)};
    const voiceRequest = {engine, jobId: job.id, regenerate, preset: activePreset, raw: true, speed: Number(speed.value), ...script,
      speaker: engine === "kokoro" ? Number(speaker.value) : speaker.value};
    if (!style.hidden) voiceRequest.style = style.value;
    status.textContent = engine === "qwen" ? "正在本机加载 Qwen 并生成旁白，可能需要几分钟…" : "正在生成旁白…";
    try {
      const response = await fetch("/api/studio/voice", {method: "POST", signal: job.controller.signal, headers: {"Content-Type": "application/json"},
        body: JSON.stringify(voiceRequest)});
      if (!response.ok) throw new Error((await response.json()).error || "配音失败");
      const info = JSON.parse(response.headers.get("X-Voice-Info") || "{}");
      const blob = await response.blob();
      if (speechJob !== job || id !== revision) return;
      const details = info.device === "cuda:0" ? `GPU · 峰值 ${info.peakMiB} MiB` :
        info.reason === "low-memory" ? "CPU · 空闲显存不足" : "CPU";
      const label = speaker.selectedOptions[0].text + (info.device ? ` · ${info.cached ? "缓存" : details}` : "");
      await loadVoice(blob, label, id, true);
      if (id === revision) { seek(0); await play.onclick(); }
    } catch (error) {
      if (speechJob === job) status.textContent = error.message;
    } finally {
      if (speechJob === job) { speechJob = null; busy(false); }
    }
  }
  speak.onclick = () => generateVoice(false);
  $("#adResample").onclick = () => generateVoice(true);

  record.disabled = !(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  record.onclick = async () => {
    stop();
    $("#previewVideo").pause();
    $("#programVideo").pause();
    window.YH.founder.pause();
    const id = revision;
    let stream;
    busy(true);
    $("#adCancel").hidden = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: true}});
      if (id !== revision) throw new Error("已取消录音");
      const recorder = new MediaRecorder(stream);
      recording = recorder;
      const parts = [];
      let discard = false, recordingFrame;
      const start = performance.now();
      const stopTake = () => { if (recorder.state !== "inactive") recorder.stop(); };
      $("#adStop").onclick = stopTake;
      $("#adDiscard").onclick = () => { discard = true; stopTake(); };
      recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      recorder.onerror = () => { discard = true; status.textContent = "录音中断，请重新录制"; };
      recorder.onstop = async () => {
        clearTimeout(deadline);
        cancelAnimationFrame(recordingFrame);
        stream.getTracks().forEach(track => track.stop());
        try {
          if (!discard && parts.length) await loadVoice(new Blob(parts, {type: recorder.mimeType}), "现场录音", id);
        } catch (error) { status.textContent = error.message; }
        finally {
          recording = null;
          $("#adRecording").hidden = true;
          $("#adStop").onclick = $("#adDiscard").onclick = null;
          busy(false);
          seek(0);
        }
      };
      recorder.start();
      const deadline = setTimeout(stopTake, duration * 1000);
      $("#adRecording").hidden = false;
      status.textContent = "";
      function tick() {
        seek(Math.min(duration, (performance.now() - start) / 1000));
        $("#adTimer").textContent = `录音中 ${time.toFixed(1)} s`;
        if (time < duration) recordingFrame = requestAnimationFrame(tick);
      }
      tick();
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      recording = null;
      busy(false);
      status.textContent = "录音未开始，请检查麦克风或权限";
    }
  };
  window.addEventListener("pagehide", () => recording?.stream.getTracks().forEach(track => track.stop()));
  $("#adVoiceBtn").onclick = () => $("#adVoice").click();
  $("#adVoice").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const id = ++revision;
    try {
      await loadVoice(file, file.name, id);
    } catch (error) { status.textContent = error.message || "音频读取失败"; }
  };
  clearVoice.onclick = () => {
    stop();
    previousTake = null;
    showTake(null);
  };

  const templateName = $("#adTemplateName"), templateList = $("#adTemplateList");
  function syncTemplates(selected) {
    const items = templates.list();
    templateList.replaceChildren(...(items.length
      ? items.map(item => new Option(item.name, item.name))
      : [new Option("暂无模板", "")]));
    if (selected) templateList.value = selected;
    $("#adTemplateApply").disabled = $("#adTemplateDelete").disabled = $("#adTemplateExport").disabled = !items.length;
  }
  function findTemplate() {
    const item = templates.list().find(entry => entry.name === templateList.value);
    if (!item) status.textContent = "请先选择模板";
    return item;
  }
  $("#adTemplateSave").onclick = () => {
    try {
      const item = templates.capture(templateName.value, {credit: creditInput.value, location: locationInput.value}, scenes);
      if (templates.list().some(entry => entry.name === item.name) && !confirm(`已存在模板「${item.name}」，覆盖吗？`)) {
        status.textContent = `已取消覆盖模板「${item.name}」`;
        return;
      }
      templates.save(item);
      syncTemplates(item.name);
      status.textContent = `已保存模板「${item.name}」`;
    } catch (error) { status.textContent = error.message; }
  };
  $("#adTemplateApply").onclick = () => {
    const item = findTemplate();
    if (!item) return;
    if (exporting || tracking || speechJob || recording) { status.textContent = "请先结束正在进行的任务"; return; }
    stop();
    try {
      templates.apply(scenes, item);
    } catch (error) { status.textContent = error.message; return; }
    creditInput.value = item.film.credit;
    locationInput.value = item.film.location;
    templateStarts = item.shots.map(shot => shot.start);
    templateApplied = true;
    templateRhythm = true;
    // 模板自带分镜节奏：auto 提升为固定分镜后不会再被口播长度改写。
    // 用户已选的 keep / mute 不能被静默改写，否则「静音门店版」套模板后会变成带人声的
    // 固定分镜（mix() 只按 timing.value === "mute" 决定是否出静音轨）。与 showTake() 的口径一致。
    const appliedTiming = timing.value === "auto" ? "fixed" : timing.value;
    timing.value = appliedTiming;
    if (activeTake) activeTake.timing = appliedTiming;
    cachedFilm = null;
    syncTiming();
    select(index);
    status.textContent = appliedTiming === "fixed"
      ? `已套用模板「${item.name}」· 分镜节奏已固定 · 素材与文案保持不变`
      : `已套用模板「${item.name}」· 分镜节奏已固定 · 片尾仍为「${appliedTiming === "keep" ? "保留留白" : "静音门店版"}」`;
  };
  $("#adTemplateDelete").onclick = () => {
    const item = findTemplate();
    if (!item) return;
    if (!confirm(`删除模板「${item.name}」？`)) { status.textContent = `已取消删除模板「${item.name}」`; return; }
    templates.remove(item.name);
    syncTemplates();
    status.textContent = `已删除模板「${item.name}」`;
  };
  $("#adTemplateExport").onclick = () => {
    const item = findTemplate();
    if (!item) return;
    window.YH.subtitles.download(templates.serialize(item), templates.fileName(item.name), "application/json");
    status.textContent = `已导出模板「${item.name}」`;
  };
  $("#adTemplateImport").onclick = () => $("#adTemplateFile").click();
  $("#adTemplateFile").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > templates.limits.maxFileBytes) { status.textContent = `模板文件超过 ${templates.limits.maxFileBytes / 1024} KB`; return; }
    try {
      const item = templates.parse(await file.text(), file.size);
      if (templates.list().some(entry => entry.name === item.name) && !confirm(`已存在模板「${item.name}」，覆盖吗？`)) {
        status.textContent = `已取消导入模板「${item.name}」`;
        return;
      }
      templates.save(item);
      syncTemplates(item.name);
      status.textContent = `已导入模板「${item.name}」，点「套用」生效`;
    } catch (error) { status.textContent = error.message; }
  };
  syncTemplates();

  function jpeg(sourceCanvas = canvas) {
    return new Promise((resolve, reject) => sourceCanvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("画面生成失败"));
    }, "image/jpeg", .86));
  }
  function bytesToBase64(bytes) {
    let bin = "";
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + step)));
    }
    return btoa(bin);
  }
  async function renderOverlayPngBase64(scene, closing) {
    const ov = document.createElement("canvas");
    ov.width = FULL_W;
    ov.height = FULL_H;
    const octx = ov.getContext("2d");
    drawSpotlight(scene, null, octx, true);
    drawStaticOverlay(octx, closing);
    lettering(scene, 1, closing, octx);
    window.YH.annotations.draw(octx, scene);
    const blob = await new Promise((resolve, reject) => ov.toBlob(b => b ? resolve(b) : reject(new Error("标题层生成失败")), "image/png"));
    return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  }
  function audioToPcmInt16(audio) {
    const src = audio.getChannelData(0);
    const pcm = new Int16Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      pcm[i] = Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767);
    }
    return pcm;
  }
  async function tryExportEdl(pcm, signal) {
    const uploader = window.YH.uploadSession;
    if (!uploader) return null;
    if (!scenes.some(s => s.live?.file)) return null;
    if (scenes.some(s => s.track || s.photo || (s.live && !s.live.file))) return null;
    status.textContent = "正在准备直出素材…";
    const uploadedAssets = new Map();
    for (const scene of scenes) {
      if (!scene.live?.file) continue;
      signal.throwIfAborted();
      if (!uploadedAssets.has(scene.live.file)) {
        const res = await uploader.uploadFile(scene.live.file, scene.live.name, "", signal);
        uploadedAssets.set(scene.live.file, res.assetId);
      }
    }
    status.textContent = "正在生成标题层…";
    const scenePayload = [];
    for (let i = 0; i < scenes.length; i++) {
      signal.throwIfAborted();
      const s = scenes[i];
      const overlayPngBase64 = await renderOverlayPngBase64(s, i === scenes.length - 1);
      scenePayload.push({
        start: s.start,
        end: endAt(i),
        source: s.live
          ? {kind: "upload", asset: uploadedAssets.get(s.live.file), offset: s.live.offset || 0}
          : {kind: "preset", key: s.key},
        fit: s.fit === "contain" ? "contain" : s.fit === "follow" ? "follow" : "cover",
        motion: s.motion,
        x: s.x,
        y: s.y,
        box: s.box || {x: .5, y: .5, w: .2, h: .25},
        grade: s.grade || {ev: 0, warm: 0},
        transition: s.transition,
        length: s.length || 0,
        overlayPngBase64
      });
    }
    status.textContent = "正在本机直出合成 MP4…";
    const pcmBytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    const response = await fetch("/api/studio/film-edl", {
      method: "POST",
      signal,
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({
        session: uploader.session,
        pcmBase64: bytesToBase64(pcmBytes),
        duration,
        fps,
        width: FULL_W,
        height: FULL_H,
        captions: captions.atlas(scenes),
        frame: filmStyle.edlFrame(FULL_W, FULL_H),
        scenes: scenePayload
      })
    });
    if (!response.ok) return null;
    return await response.blob();
  }
  async function tryExportWebCodecs(pcm, signal) {
    if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
    let chosenConfig = null;
    for (const hardwareAcceleration of ["prefer-hardware", "prefer-software"]) {
      const candidate = {
        codec: "avc1.640028",
        width: FULL_W,
        height: FULL_H,
        bitrate: 8_000_000,
        framerate: fps,
        hardwareAcceleration,
        avc: {format: "annexb"}
      };
      const support = await VideoEncoder.isConfigSupported(candidate).catch(() => ({supported: false}));
      if (support?.supported) { chosenConfig = candidate; break; }
    }
    if (!chosenConfig) return null;
    const surface = getExportSurface();
    const chunks = [];
    let encodeError = null;
    const encoder = new VideoEncoder({
      output: chunk => {
        const buf = new Uint8Array(chunk.byteLength);
        chunk.copyTo(buf);
        chunks.push(buf);
      },
      error: err => { encodeError = err; }
    });
    try {
      encoder.configure(chosenConfig);
      const totalFrames = fps * duration;
      const frameDurUs = Math.round(1_000_000 / fps);
      for (let i = 0; i < totalFrames; i++) {
        signal.throwIfAborted();
        if (encodeError) throw encodeError;
        await prepareFrame(i / fps, signal);
        draw(i / fps, surface.ctx, true);
        const vf = new VideoFrame(surface.canvas, {timestamp: Math.round(i * 1_000_000 / fps), duration: frameDurUs});
        encoder.encode(vf, {keyFrame: i % (fps * 2) === 0});
        vf.close();
        if (encoder.encodeQueueSize > 8) await new Promise(r => setTimeout(r, 0));
        if (i % 6 === 0) status.textContent = `正在硬件编码画面 ${Math.round(i * 100 / totalFrames)}%`;
      }
      await encoder.flush();
      if (encodeError) throw encodeError;
      status.textContent = "正在封装声音与画面…";
      const response = await fetch("/api/studio/film-mux", {
        method: "POST",
        signal,
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Video-Codec": "h264",
          "X-Fps": String(fps),
          "X-Audio-Bytes": String(pcm.byteLength)
        },
        body: new Blob([pcm, ...chunks])
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || `封装返回 HTTP ${response.status}`);
      }
      return await response.blob();
    } catch (error) {
      if (signal.aborted) throw error;
      lastWebCodecsError = error?.message || "封装失败";
      return null;
    } finally {
      try { if (encoder.state !== "closed") encoder.close(); } catch {}
    }
  }
  function busy(value) {
    if (!value) {
      for (const input of $("#adSettings").querySelectorAll("[data-voice-busy]")) {
        input.disabled = false;
        delete input.dataset.voiceBusy;
      }
    }
    for (const control of [preset, play, timeline, $("#adSettings"), $("#adExport"), $("#adInsert"), $("#adMulti"),
      $("#adCover"), $("#newProjectBtn"), $("#promoAd"), $("#adGif"), gifFps, gifWidth, ...strip.children]) control.disabled = value;
    if (!value && scenes) select(index);
    $("#adCancel").hidden = !value;
    $("#adCancel").textContent = "取消";
  }
  function filmState() {
    const key = JSON.stringify([captions.key(scenes), filmStyle.key(), activePreset, timing.value, activeTake?.greetingAt, locationInput.value,
      creditInput.value, volumeInput.value, speechLevelInput.value, Boolean(window.YH.annotations?.enabled),
      scenes.map(s => [s.start, s.key, s.title, s.line, s.motion, s.x, s.y, s.transition, s.length,
        s.fit, s.box, s.track, s.grade, s.live?.offset, s.live?.level, s.spot, s.annot])]);
    const sources = [voice, activeTake?.greeting, pictures.get("seal"), ...scenes.map(visual)];
    return {key, sources};
  }
  function matchesFilm(a, b) {
    return a?.key === b.key && a.sources.every((source, i) => source === b.sources[i]);
  }
  function deliver(blob, insert) {
    const name = `${scenes[0].title || "品牌短片"}.mp4`;
    if (insert) {
      const file = new File([blob], name, {type: "video/mp4"});
      document.dispatchEvent(new CustomEvent("yh:recording", {detail: {file, duration}}));
    } else window.YH.subtitles.download(blob, name, "video/mp4");
    status.textContent = insert ? "短片已加入素材库" : "已导出竖屏 MP4 · 1080 × 1920";
  }
  // 一份混音供所有导出共用；warn=false 时跳过音频告警（GIF 无声），用户放弃低电平提示时返回 null。
  async function exportPcm(warn = true) {
    if (captions.missing()) throw new Error("请先导入逐词 SRT，或切换普通字幕样式");
    const audio = await mix();
    if (warn) {
      const {last, gapStart, gap} = audition.activity(audio);
      const warnings = [];
      if (!last) warnings.push("全片静音");
      if (gap > 2) warnings.push(`从 ${gapStart.toFixed(1)} 秒起连续 ${gap.toFixed(1)} 秒低电平`);
      if (last && timing.value !== "keep" && duration - last > 2) {
        warnings.push(`片尾约 ${(duration - last).toFixed(1)} 秒低电平`);
      }
      if (!(activeTake && timing.value === "mute") && warnings.length &&
          !confirm(warnings.join("，") + "。仍要导出吗？")) {
        status.textContent = "已暂停导出，请复听混音或补入现场招呼";
        return null;
      }
    }
    return audioToPcmInt16(audio);
  }
  let lastWebCodecsError = "";
  // 15 秒 MP4 直出：优先 EDL，其次 WebCodecs 封装，最后 MJPEG 流式合成
  async function produceFilm(signal, warn = true) {
    lastWebCodecsError = "";
    const pcm = await exportPcm(warn);
    if (!pcm) return null;
    let blob = await tryExportEdl(pcm, signal).catch(err => {
      if (signal.aborted) throw err;
      return null;
    });
    if (!blob) {
      signal.throwIfAborted();
      blob = await tryExportWebCodecs(pcm, signal);
    }
    if (!blob) {
      if (lastWebCodecsError) status.textContent = `WebCodecs 档不可用（${lastWebCodecsError}），已回退到 JPEG 合成…`;
      const surface = getExportSurface();
      const parts = [pcm];
      let size = pcm.byteLength;
      for (let i = 0; i < fps * duration; i++) {
        signal.throwIfAborted();
        await prepareFrame(i / fps, signal);
        draw(i / fps, surface.ctx, true);
        const frame = await jpeg(surface.canvas);
        size += frame.size;
        if (size > 200 * 1024 * 1024) throw new Error("画面数据超过 200 MB，请更换素材后重试");
        parts.push(frame);
        if (i % 6 === 0) status.textContent = `正在生成画面 ${Math.round(i * 100 / (duration * fps))}%`;
      }
      status.textContent = "正在合成声音与画面…";
      const response = await fetch("/api/studio/film", {method: "POST", signal, body: new Blob(parts)});
      if (!response.ok) throw new Error((await response.json()).error || "短片合成失败");
      blob = await response.blob();
    }
    return blob;
  }
  async function exportFilm(insert) {
    await ensurePresetImages();
    window.YH.founder.recheck();
    if (exporting) return;
    const missing = scenes.findIndex(s => !visual(s));
    if (missing >= 0) {
      seek(scenes[missing].start + .6);
      status.textContent = `请为第 ${missing + 1} 镜选择素材`;
      return;
    }
    stop();
    const initial = filmState();
    if (matchesFilm(cachedFilm, initial)) {
      deliver(cachedFilm.blob, insert);
      return;
    }
    cachedFilm = null;
    exporting = new AbortController();
    const {signal} = exporting;
    busy(true);
    try {
      const blob = await produceFilm(signal);
      if (!blob) return;
      signal.throwIfAborted();
      window.YH.founder.recheck();
      signal.throwIfAborted();
      if (!matchesFilm(initial, filmState())) throw new Error("导出期间素材或参数已变化，请重新导出");
      cachedFilm = {...initial, blob};
      deliver(blob, insert);
    } catch (error) {
      status.textContent = signal.aborted ? "已取消导出" : error.message;
    } finally {
      exporting = null;
      busy(false);
      seek(time);
    }
  }
  $("#adExport").onclick = () => exportFilm(false);
  $("#adInsert").onclick = () => exportFilm(true);
  // GIF 导出：复用已直出的 15 秒 MP4（缓存命中则不再重渲染），交由服务端调色板量化并控制体积
  async function exportGif() {
    await ensurePresetImages();
    window.YH.founder.recheck();
    if (exporting) return;
    const missing = scenes.findIndex(s => !visual(s));
    if (missing >= 0) {
      seek(scenes[missing].start + .6);
      status.textContent = `请为第 ${missing + 1} 镜选择素材`;
      return;
    }
    stop();
    const initial = filmState();
    exporting = new AbortController();
    const {signal} = exporting;
    busy(true);
    try {
      const reuse = matchesFilm(cachedFilm, initial);
      const blob = reuse ? cachedFilm.blob : await produceFilm(signal, false);
      if (!blob) return;
      signal.throwIfAborted();
      window.YH.founder.recheck();
      signal.throwIfAborted();
      if (!matchesFilm(initial, filmState())) throw new Error("导出期间素材或参数已变化，请重新导出");
      if (!reuse) cachedFilm = {...initial, blob};
      status.textContent = "正在生成 GIF…";
      let response;
      try {
        response = await fetch("/api/studio/gif", {
          method: "POST",
          signal,
          headers: {"Content-Type": "video/mp4", "X-Gif-Fps": gifFps.value, "X-Gif-Width": gifWidth.value},
          body: blob
        });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new Error("无法连接本地服务，请确认工作台仍在运行后重试");
      }
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "GIF 生成失败，请重试");
      const gif = await response.blob();
      let info = null;
      try { info = JSON.parse(response.headers.get("X-Gif-Info") || "null"); } catch { info = null; }
      window.YH.subtitles.download(gif, `${scenes[0].title || "品牌短片"}.gif`, "image/gif");
      const applied = info ? `${info.width} × ${info.height} · ${info.fps} 帧/秒 · ${(info.bytes / 1000000).toFixed(1)} MB` : "";
      status.textContent = !info ? "已导出 GIF"
        : info.downgraded ? `已导出 GIF（体积超限，已自动降档为 ${applied}）`
        : `已导出 GIF · ${applied}`;
    } catch (error) {
      status.textContent = signal.aborted ? "已取消导出" : (error.message || "GIF 导出失败，请重试");
    } finally {
      exporting = null;
      busy(false);
      seek(time);
    }
  }
  // 四比例统一走 MJPEG 档：同一档才能保证四份成片的帧率、时长与音频逐参数一致。
  async function renderRatio(ratio, pcm, signal) {
    const surface = getExportSurface(ratio.width, ratio.height);
    const parts = [pcm];
    let size = pcm.byteLength;
    for (let i = 0; i < fps * duration; i++) {
      signal.throwIfAborted();
      await prepareFrame(i / fps, signal);
      draw(i / fps, surface.ctx, true);
      const frame = await jpeg(surface.canvas);
      size += frame.size;
      if (size > 200 * 1024 * 1024) throw new Error("画面数据超过 200 MB，请更换素材后重试");
      parts.push(frame);
      if (i % 6 === 0) status.textContent = `正在生成 ${ratio.name} 画面 ${Math.round(i * 100 / (duration * fps))}%`;
    }
    status.textContent = `正在合成 ${ratio.name} 声音与画面…`;
    const response = await fetch("/api/studio/film", {
      method: "POST", signal,
      headers: {"X-Width": String(ratio.width), "X-Height": String(ratio.height)},
      body: new Blob(parts)
    });
    if (!response.ok) throw new Error((await response.json()).error || "短片合成失败");
    return await response.blob();
  }
  async function exportRatios() {
    await ensurePresetImages();
    window.YH.founder.recheck();
    if (exporting) return;
    const missing = scenes.findIndex(s => !visual(s));
    if (missing >= 0) {
      seek(scenes[missing].start + .6);
      status.textContent = `请为第 ${missing + 1} 镜选择素材`;
      return;
    }
    stop();
    const report = showRatioReport();
    const failed = report.filter(ratio => ratio.keep < 100);
    if (failed.length && !confirm(`${failed.map(ratio => `${ratio.name} 第 ${ratio.shot} 镜主体仅保留 ${ratio.keep}%`).join("；")}。主体会被裁掉，仍要导出吗？`)) {
      status.textContent = "已暂停导出，请调整取景后重试";
      return;
    }
    exporting = new AbortController();
    const {signal} = exporting;
    busy(true);
    try {
      const pcm = await exportPcm(true);
      if (!pcm) return;
      const initial = filmState();
      const films = [];
      for (const [i, ratio] of RATIOS.entries()) {
        signal.throwIfAborted();
        status.textContent = `正在导出 ${ratio.name}（${i + 1}/${RATIOS.length}）…`;
        const blob = await renderRatio(ratio, pcm, signal);
        signal.throwIfAborted();
        if (!matchesFilm(initial, filmState())) throw new Error("导出期间素材或参数已变化，请重新导出");
        films.push({ratio, blob});
      }
      window.YH.founder.recheck();
      signal.throwIfAborted();
      for (const {ratio, blob} of films) {
        window.YH.subtitles.download(blob, `${scenes[0].title || "品牌短片"}-${ratio.name.replace(":", "x")}.mp4`, "video/mp4");
      }
      status.textContent = `已导出四比例 MP4 · ${RATIOS.map(ratio => `${ratio.width} × ${ratio.height}`).join(" / ")}`;
    } catch (error) {
      status.textContent = signal.aborted ? "已取消导出" : error.message;
    } finally {
      exporting = null;
      busy(false);
      seek(time);
    }
  }
  $("#adGif").onclick = () => exportGif();
  $("#adMulti").onclick = () => exportRatios();
  $("#adCancel").onclick = () => speechJob ? cancelSpeech() : (tracking || exporting)?.abort();
  $("#adCover").onclick = async () => {
    await ensurePresetImages();
    window.YH.founder.recheck();
    stop();
    const id = revision;
    try {
      await prepareFrame(time);
      if (id !== revision) return;
      const surface = getExportSurface();
      draw(time, surface.ctx, true);
      const initial = filmState();
      const blob = await jpeg(surface.canvas);
      window.YH.founder.recheck();
      if (matchesFilm(initial, filmState())) window.YH.subtitles.download(blob, "何世榴-封面.jpg", "image/jpeg");
    } catch (error) { status.textContent = error.message; }
  };
  function newReel(restore = false) {
    clearVoice.onclick();
    $("#adLocation").value = $("#adLocation").defaultValue;
    $("#adCredit").value = $("#adCredit").defaultValue;
    $("#adVolume").value = $("#adVolume").defaultValue;
    $("#adSpeechLevel").value = $("#adSpeechLevel").defaultValue;
    reset(restore);
    syncQuote();
  }
  preset.onchange = () => {
    if (!confirm("切换主题会重置当前短片的照片、文案和旁白；聚光灯按主题分别保留。继续吗？")) {
      preset.value = activePreset;
      return;
    }
    newReel(true);
  };
  async function applyPromotion(plan, frame) {
    if (plan.interviewQuote && !window.YH.founder.recheck().includes(plan.interviewQuote)) return;
    if (exporting || !confirm("用当前宣传资料重新编排短片？原来的短片照片、文字和旁白将替换。")) return;
    stop();
    const id = revision;
    let photo;
    try {
      photo = await createImageBitmap(frame);
    } catch {
      $("#promoStatus").textContent = "无法读取封面，请重新选择照片";
      return;
    }
    if (id !== revision || exporting || (plan.interviewQuote && !window.YH.founder.recheck().includes(plan.interviewQuote))) { photo.close(); return; }
    preset.value = plan.story ? "origin" : "gather";
    newReel();
    Object.assign(scenes[0], {photo, x: .5, y: .5, title: plan.hook || plan.title,
      line: [plan.detail, plan.price].filter(Boolean).join(" · ").slice(0, 32)});
    if (plan.beat) scenes[2].title = plan.beat;
    if (plan.interviewQuote) {
      scenes[2].promoQuote = plan.interviewQuote;
      writePromoQuote(activePreset, plan.interviewQuote);
    }
    Object.assign(scenes[4], {title: plan.title, line: plan.action});
    const dish = plan.hook && plan.hook !== plan.title ? plan.title : "";
    const cues = [plan.hook || plan.title, plan.detail, plan.beat, [dish, plan.price].filter(Boolean).join("，"), plan.action];
    scenes.forEach((s, i) => { s.words = (cues[i] || "").slice(0, 32); });
    renderScript([...new Set(cues.filter(Boolean))].map(cue => /[。！？]$/.test(cue) ? cue : cue + "。").join(""));
    $("#adLocation").value = plan.store;
    ensurePresetImages();
    thumbnails();
    seek(.6);
    $("#studio").scrollIntoView();
  }
  for (const video of [$("#previewVideo"), $("#programVideo")]) {
    video.addEventListener("play", stop);
  }
  // 标注模块的宿主接口：只读访问镜头与当前状态，标注变化时让导出缓存失效。
  function rememberAnnot(scene, annot) {
    rememberFocus(scene);
    scene.undoFocus.annot = annot;
  }
  window.YH.annotations.attach({
    scenes: () => scenes,
    current: () => index,
    theme: () => activePreset,
    busy: () => play.disabled,
    halt: stop,
    redraw: () => draw(time),
    invalidate: () => { cachedFilm = null; },
    abortExport: () => exporting?.abort(),
    remember: rememberAnnot,
    syncUndo: () => { $("#adUndoFocus").disabled = !scenes[index].undoFocus; },
    // 回归核对出口：按同一参数重绘浏览器导出档与 EDL 叠加层，供逐像素比对。
    exportFrame: at => { const surface = getExportSurface(); draw(at, surface.ctx, true); return surface.canvas; },
    overlayPng: (i, closing) => renderOverlayPngBase64(scenes[i], closing ?? i === scenes.length - 1)
  });
  window.YH.studio = {reset: newReel, applyPromotion, stop};
  reset(true);
  let presetLoadPromise = null;
  function ensurePresetImages() {
    if (presetLoadPromise) return presetLoadPromise;
    presetLoadPromise = Promise.allSettled([...Object.keys(names), "seal"].map(async key => {
      const response = await fetch(`/api/studio/image/${key}`);
      if (response.ok) pictures.set(key, await createImageBitmap(await response.blob()));
    })).then(() => {
      for (const option of media.options) option.disabled = !pictures.has(option.value);
      thumbnails();
      draw(time);
      if (!Object.keys(names).some(key => pictures.has(key))) status.textContent = "请为每个镜头选择本地素材";
    });
    return presetLoadPromise;
  }
  const studioSection = $("#studio");
  if (typeof IntersectionObserver !== "undefined" && studioSection) {
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        io.disconnect();
        ensurePresetImages();
      }
    }, {rootMargin: "300px"});
    io.observe(studioSection);
  } else {
    ensurePresetImages();
  }
})();
