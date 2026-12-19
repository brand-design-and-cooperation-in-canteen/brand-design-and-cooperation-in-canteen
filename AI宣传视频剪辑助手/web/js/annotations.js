/* 镜头内标注：菜品名、价格标签与引导箭头。
   预览、浏览器导出与服务端 EDL 叠加层共用 draw() 这一个出口；
   没有标注或开关关闭时，draw() 在触碰任何画布状态之前返回，默认输出逐像素不变。 */
(() => {
  const { $, clamp, uid, stripQuote } = window.YH.utils;
  const FULL_W = 1080, FULL_H = 1920;
  const KEY = "yanhu-studio-annot-v1:";
  const MAX_PER_SHOT = 12;
  const DIRS = { down: "向下", up: "向上", left: "向左", right: "向右" };
  const KINDS = {
    dish: { label: "菜品名", text: "招牌盐帮菜", max: 14, x: .5, y: .4 },
    price: { label: "价格", text: "¥38", max: 12, x: .5, y: .52 },
    arrow: { label: "箭头", text: "", max: 0, x: .5, y: .3 }
  };

  let host = null;      // 宿主接口，由 studio.js 注入
  let enabled = true;   // 面板开关：关闭时不绘制，也不进入导出
  let lastTheme = null;
  let lastScene = null;
  let lastSignature = "";
  let measure = null;
  let drag = null;
  let frame = 0;
  const born = new WeakMap();  // 快照 → 生成时的撤回轮次
  let round = 0;               // 每撤回一次采访授权 +1

  const canvas = $("#adCanvas");
  const list = $("#adAnnotList");
  const info = $("#adAnnotInfo");
  const toggle = $("#adAnnotOn");

  function measuring() {
    if (!measure) measure = document.createElement("canvas").getContext("2d");
    return measure;
  }
  function valid(item) {
    return !!item && Object.prototype.hasOwnProperty.call(KINDS, item.type) &&
      Number.isFinite(item.x) && Number.isFinite(item.y);
  }
  function fontOf(type) {
    return type === "price" ? 'bold 62px "Microsoft YaHei", sans-serif' : 'bold 54px "Microsoft YaHei", sans-serif';
  }
  function sizeOf(item) {
    if (item.type === "arrow") {
      const vertical = item.dir === "up" || item.dir === "down";
      return vertical ? { w: 68, h: 176 } : { w: 176, h: 68 };
    }
    const m = measuring();
    m.font = fontOf(item.type);
    const width = m.measureText(item.text || "").width;
    return { w: Math.min(FULL_W - 40, width + 80), h: item.type === "price" ? 108 : 96 };
  }
  // 绘制与命中都用纯函数定位，避免在导出途中改写镜头参数。
  function frameOf(item, dw = FULL_W, dh = FULL_H) {
    const { w, h } = sizeOf(item);
    const halfW = Math.min(.5, w / 2 / dw), halfH = Math.min(.5, h / 2 / dh);
    return { x: clamp(item.x, halfW, 1 - halfW) * dw - w / 2, y: clamp(item.y, halfH, 1 - halfH) * dh - h / 2, w, h };
  }
  function settle(item) {
    const { w, h } = sizeOf(item);
    const halfW = Math.min(.5, w / 2 / FULL_W), halfH = Math.min(.5, h / 2 / FULL_H);
    item.x = clamp(item.x, halfW, 1 - halfW);
    item.y = clamp(item.y, halfH, 1 - halfH);
  }

  function plate(target, x, y, w, h, r) {
    target.beginPath();
    target.moveTo(x + r, y);
    target.arcTo(x + w, y, x + w, y + h, r);
    target.arcTo(x + w, y + h, x, y + h, r);
    target.arcTo(x, y + h, x, y, r);
    target.arcTo(x, y, x + w, y, r);
    target.closePath();
  }
  function drawDish(target, item, x, y, w, h) {
    plate(target, x, y, w, h, 18);
    target.fillStyle = "rgba(18,12,8,.8)";
    target.fill();
    target.fillStyle = "#e5bd78";
    target.fillRect(x + 20, y + 20, 8, h - 40);
    target.font = fontOf("dish");
    target.textAlign = "left";
    target.textBaseline = "middle";
    target.fillStyle = "#fffaf1";
    target.fillText(item.text || "", x + 44, y + h / 2 + 2, w - 64);
  }
  function drawPrice(target, item, x, y, w, h) {
    plate(target, x, y, w, h, 28);
    target.fillStyle = "#b63023";
    target.fill();
    target.lineWidth = 4;
    target.strokeStyle = "rgba(255,247,233,.62)";
    plate(target, x + 9, y + 9, w - 18, h - 18, 20);
    target.stroke();
    target.font = fontOf("price");
    target.textAlign = "center";
    target.textBaseline = "middle";
    target.fillStyle = "#fff7e9";
    target.fillText(item.text || "", x + w / 2, y + h / 2 + 2, w - 40);
  }
  function drawArrow(target, item, x, y, w, h) {
    const angle = { down: 0, left: Math.PI / 2, up: Math.PI, right: -Math.PI / 2 }[item.dir] || 0;
    const half = 88, head = 58, headHalf = 34, shaftHalf = 11;
    target.save();
    target.translate(x + w / 2, y + h / 2);
    target.rotate(angle);
    target.beginPath();
    target.moveTo(-shaftHalf, -half);
    target.lineTo(shaftHalf, -half);
    target.lineTo(shaftHalf, half - head);
    target.lineTo(headHalf, half - head);
    target.lineTo(0, half);
    target.lineTo(-headHalf, half - head);
    target.lineTo(-shaftHalf, half - head);
    target.closePath();
    target.lineJoin = "round";
    target.lineWidth = 6;
    target.strokeStyle = "rgba(18,12,8,.72)";
    target.stroke();
    target.fillStyle = "#e5bd78";
    target.fill();
    target.restore();
  }

  function draw(target, scene) {
    const items = scene && scene.annot;
    if (!enabled || !items || !items.length) return;
    const outW = target.canvas.width, outH = target.canvas.height;
    const u = Math.min(outW / FULL_W, outH / FULL_H);
    const dw = outW / u, dh = outH / u;
    target.save();
    target.scale(u, u);
    for (const item of items) {
      if (!valid(item)) continue;
      const { x, y, w, h } = frameOf(item, dw, dh);
      if (item.type === "dish") drawDish(target, item, x, y, w, h);
      else if (item.type === "price") drawPrice(target, item, x, y, w, h);
      else drawArrow(target, item, x, y, w, h);
    }
    target.restore();
  }

  function clean(item) {
    // 文字上限与输入框 maxlength 一致，避免本地保存里的超长文字把定位框撑满画面。
    const max = Object.prototype.hasOwnProperty.call(KINDS, item.type) ? KINDS[item.type].max ?? 24 : 24;
    const out = {
      id: String(item.id || uid()),
      type: item.type,
      text: String(item.text ?? "").slice(0, max),
      x: clamp(Number(item.x), 0, 1),
      y: clamp(Number(item.y), 0, 1)
    };
    if (item.type === "arrow") out.dir = Object.prototype.hasOwnProperty.call(DIRS, item.dir) ? item.dir : "down";
    if (item.quote) out.quote = String(item.quote);
    return out;
  }
  function store(theme) {
    try { return JSON.parse(localStorage.getItem(KEY + theme) || "null"); } catch { return null; }
  }
  function persist() {
    if (!host) return;
    const scenes = host.scenes() || [];
    try {
      localStorage.setItem(KEY + host.theme(), JSON.stringify({
        v: 1,
        shots: scenes.map(scene => (scene.annot || []).filter(valid).map(clean))
      }));
    } catch { /* 隐私模式或配额已满：标注只保留在本次会话 */ }
  }
  function drop(theme) {
    if (!theme) return;
    try { localStorage.removeItem(KEY + theme); } catch { /* 同上 */ }
  }
  function apply(scenes, saved) {
    if (!saved || saved.v !== 1 || !Array.isArray(saved.shots)) return;
    scenes.forEach((scene, i) => {
      const items = (saved.shots[i] || []).filter(valid).slice(0, MAX_PER_SHOT).map(clean);
      if (items.length) scene.annot = items;
    });
  }
  function reset(scenes, theme, restore) {
    const previous = lastTheme;
    lastTheme = theme;
    lastScene = null;
    lastSignature = "";
    if (restore) apply(scenes, store(theme));
    else { drop(previous); drop(theme); }
  }
  function snapshot(scene) {
    const items = scene && scene.annot;
    if (!items || !items.length) return undefined;
    const copy = items.map(item => ({ ...item }));
    born.set(copy, round);
    return copy;
  }

  function current() {
    return host ? (host.scenes() || [])[host.current()] : null;
  }
  function signature(scene) {
    const items = scene && scene.annot;
    return JSON.stringify([enabled, items ? items.map(i => [i.id, i.type, i.text, i.x, i.y, i.dir, i.quote || ""]) : null]);
  }
  function sync(scene) {
    if (!list) return;
    if (scene === lastScene && signature(scene) === lastSignature) return;
    lastScene = scene;
    lastSignature = signature(scene);
    const all = (scene && scene.annot) || [];
    // 非法条目既不绘制也不入列表，避免 KINDS[type] 取不到时抛错；删除按钮仍按原下标对齐。
    const shown = all.map((item, i) => ({ item, i })).filter(({ item }) => valid(item));
    list.replaceChildren(...shown.map(({ item, i }) => row(scene, item, i)));
    if (info) {
      info.textContent = shown.length
        ? `本镜 ${shown.length} 处标注 · 在预览画面上拖动定位，↶ 可撤销`
        : "本镜暂无标注 · 添加后可在预览画面上拖动定位";
    }
  }
  function row(scene, item, i) {
    const el = document.createElement("div");
    el.className = "annot-row";
    const kind = document.createElement("span");
    kind.className = "annot-kind";
    kind.textContent = KINDS[item.type].label;
    el.append(kind);
    if (item.type === "arrow") {
      const select = document.createElement("select");
      select.setAttribute("aria-label", "箭头方向");
      for (const [value, label] of Object.entries(DIRS)) select.append(new Option(label, value));
      select.value = item.dir || "down";
      select.onchange = () => {
        const before = snapshot(scene);
        item.dir = select.value;
        remember(scene, before);
        touch();
        sync(scene);
      };
      el.append(select);
    } else {
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = KINDS[item.type].max;
      input.value = item.text || "";
      input.setAttribute("aria-label", `${KINDS[item.type].label}文字`);
      let before;
      input.onfocus = () => { before = snapshot(scene); };
      input.oninput = () => { item.text = input.value; touch(); };
      input.onchange = () => {
        const changed = JSON.stringify(before) !== JSON.stringify(snapshot(scene));
        if (changed) remember(scene, before);
        before = undefined;
        touch();
      };
      el.append(input);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button ghost annot-remove";
    remove.textContent = "✕";
    remove.setAttribute("aria-label", `删除${KINDS[item.type].label}`);
    remove.onclick = () => {
      const before = snapshot(scene);
      scene.annot.splice(i, 1);
      if (!scene.annot.length) delete scene.annot;
      remember(scene, before);
      touch();
      sync(scene);
    };
    el.append(remove);
    return el;
  }

  function remember(scene, before) {
    if (!host || before === undefined) return;
    // 撤回之前生成、撤回之后才提交的快照不得写入撤销槽：它可能带着已撤回原话，
    // 「↶ 撤销」会把它写回画面、导出帧与本地保存。
    if (born.get(before) !== round) { host.syncUndo(); return; }
    host.remember(scene, before);
    host.syncUndo();
  }
  function touch() {
    if (!host) return;
    host.invalidate();
    host.redraw();
    persist();
  }
  function add(type) {
    if (!host || host.busy()) return;
    const scene = current();
    if (!scene) return;
    const items = scene.annot || (scene.annot = []);
    if (items.length >= MAX_PER_SHOT) {
      if (info) info.textContent = `每镜最多 ${MAX_PER_SHOT} 处标注`;
      return;
    }
    const before = snapshot(scene);
    const kind = KINDS[type];
    const step = items.length % 3;
    const item = { id: uid(), type, text: kind.text, x: kind.x + .05 * step, y: kind.y + .07 * step };
    if (type === "arrow") item.dir = "down";
    // 在带采访原话的镜头上新增的标注，随该原话一起承担授权约束。
    const quote = scene.quote?.words || scene.promoQuote || "";
    if (quote) item.quote = quote;
    items.push(item);
    settle(item);
    remember(scene, before);
    touch();
    sync(scene);
  }
  function clearShot() {
    if (!host || host.busy()) return;
    const scene = current();
    if (!scene || !scene.annot || !scene.annot.length) return;
    const before = snapshot(scene);
    delete scene.annot;
    remember(scene, before);
    touch();
    sync(scene);
  }

  function hit(scene, nx, ny) {
    const items = scene && scene.annot;
    if (!enabled || !items || !items.length) return null;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (!valid(item)) continue;
      const { x, y, w, h } = frameOf(item);
      const px = nx * FULL_W, py = ny * FULL_H;
      if (px >= x - 8 && px <= x + w + 8 && py >= y - 8 && py <= y + h + 8) return item;
    }
    return null;
  }
  function onDown(event) {
    if (!host || !enabled || host.busy() || event.button !== 0 || event.target !== canvas) return;
    const scene = current();
    if (!scene) return;
    const rect = canvas.getBoundingClientRect();
    const item = hit(scene, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    if (!item) return;
    // 命中标注时截断事件，避免同时触发画面的拖动取景。
    event.preventDefault();
    event.stopPropagation();
    host.halt();
    canvas.setPointerCapture(event.pointerId);
    drag = {
      scene, item, pointer: event.pointerId,
      x: event.clientX, y: event.clientY,
      startX: item.x, startY: item.y,
      before: snapshot(scene), moved: false
    };
  }
  function onMove(event) {
    if (!drag || !canvas.hasPointerCapture(event.pointerId)) return;
    const rect = canvas.getBoundingClientRect();
    const dx = (event.clientX - drag.x) / rect.width, dy = (event.clientY - drag.y) / rect.height;
    if (dx || dy) drag.moved = true;
    drag.item.x = drag.startX + dx;
    drag.item.y = drag.startY + dy;
    settle(drag.item);
    if (!frame) {
      frame = requestAnimationFrame(() => { frame = 0; if (host) host.redraw(); });
    }
  }
  function onUp(event) {
    if (!drag) return;
    const state = drag;
    drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (state.moved) {
      remember(state.scene, state.before);
      touch();
      sync(state.scene);
    }
  }

  // 采访授权撤回：文字等于被撤回原话或经 stripQuote 判定命中、或绑定该原话的标注一并清除，且不再写入本地保存。
  // stripQuote 对单字与纯标点原话不做替换，绑定字段必须再走一次精确与子串匹配。
  // quoteOnly：只按绑定字段判定、不碰自由文本。促销镜头的二次清洗用它——promoQuote 是原话子串，
  // 按自由文本再洗一遍会把其它镜头上文字含该子串、但与采访无关的标注一并删掉。
  // 只认布尔 true：字符串 "yes"、数字 1 这类真值若也按收窄生效，会让调用方以为仍在全量清洗。
  function linked(item, words, quoteOnly) {
    if (!words || !item || typeof item !== "object") return false;
    if (quoteOnly !== true) {
      const text = typeof item.text === "string" ? item.text : "";
      if (text && (text === words || stripQuote(text, words) !== text)) return true;
    }
    const quote = typeof item.quote === "string" ? item.quote : "";
    return !!quote && (quote === words || quote.includes(words) || stripQuote(quote, words) !== quote);
  }
  // 返回清洗后的新数组；没有命中时返回 null，调用方据此判断是否需要改写。
  function scrubList(items, words, quoteOnly) {
    if (!Array.isArray(items) || !items.length) return null;
    const kept = items.filter(item => !linked(item, words, quoteOnly));
    return kept.length === items.length ? null : kept;
  }
  // 其它主题的本地保存同样要清，否则切回该主题时被撤回原话会重新出现。
  // 单键损坏或写入失败只跳过这一条，不能让后面的主题键漏洗。
  function scrubStore(words, quoteOnly) {
    let count;
    try { count = localStorage.length; } catch { return; }
    for (let i = count - 1; i >= 0; i--) {
      try {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(KEY)) continue;
        const saved = JSON.parse(localStorage.getItem(key) || "null");
        if (!saved || saved.v !== 1 || !Array.isArray(saved.shots)) continue;
        let changed = false;
        const shots = saved.shots.map(items => {
          const kept = scrubList(items, words, quoteOnly);
          if (!kept) return items;
          changed = true;
          return kept;
        });
        if (changed) localStorage.setItem(key, JSON.stringify({ ...saved, shots }));
      } catch { /* 这一条读不出或写不进：继续清洗其余主题键 */ }
    }
  }
  function purge(words, quoteOnly) {
    if (!host) return;
    const scenes = host.scenes() || [];
    const text = typeof words === "string" ? words.trim() : "";
    let removed = 0;
    for (const scene of scenes) {
      const kept = scrubList(scene.annot, text, quoteOnly);
      if (kept) {
        removed += scene.annot.length - kept.length;
        if (kept.length) scene.annot = kept; else delete scene.annot;
      }
      // 撤销快照一并清洗：否则「↶ 撤销」会把已撤回原话写回画面、导出帧与本地保存。
      const undo = scene.undoFocus;
      if (undo && Array.isArray(undo.annot)) {
        const left = scrubList(undo.annot, text, quoteOnly);
        if (left) { if (left.length) undo.annot = left; else delete undo.annot; }
      }
    }
    scrubStore(text, quoteOnly);
    if (text) round++;
    host.syncUndo();
    if (!removed) return;
    host.invalidate();
    host.abortExport();
    lastSignature = "";
    sync(current());
    persist();
    host.redraw();
  }

  if (canvas) {
    canvas.parentElement?.addEventListener("pointerdown", onDown, true);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("lostpointercapture", onUp);
  }
  $("#adAnnotDish")?.addEventListener("click", () => add("dish"));
  $("#adAnnotPrice")?.addEventListener("click", () => add("price"));
  $("#adAnnotArrow")?.addEventListener("click", () => add("arrow"));
  $("#adAnnotClear")?.addEventListener("click", clearShot);
  toggle?.addEventListener("change", () => { enabled = toggle.checked; lastSignature = ""; touch(); sync(current()); });
  document.addEventListener("yh:interview-withdrawn", event => purge(event.detail));

  window.YH.annotations = Object.freeze({
    attach(api) { host = api; },
    draw, sync, reset, snapshot, persist, purge,
    get enabled() { return enabled; },
    get host() { return host; }
  });
})();
