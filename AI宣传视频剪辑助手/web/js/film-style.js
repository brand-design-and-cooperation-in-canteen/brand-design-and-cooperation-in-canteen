window.YH.filmStyle = redraw => {
  const {$} = window.YH.utils;
  const fields = [$("#adBorder"), $("#adInset"), $("#adRadius"), $("#adShadow")];
  const undo = $("#adBorderUndo"), history = [];
  const defaults = ["", "6", "42", true];
  let state, storageKey;
  function apply(values, save = true) {
    state = fields.map((f, i) => {
      const v = values?.[i];
      if (f.type === "checkbox") return f.checked = typeof v === "boolean" ? v : defaults[i];
      return f.value = [...f.options].some(o => o.value === v) ? v : defaults[i];
    });
    undo.disabled = !history.length;
    if (save) {
      try { localStorage.setItem(storageKey, JSON.stringify(state)); }
      catch { $("#adStatus").textContent = "画框仅在本次编辑有效"; }
      redraw();
    }
  }
  for (const f of fields) f.onchange = () => {
    history.push(state);
    if (history.length > 50) history.shift();
    apply(fields.map(el => el.type === "checkbox" ? el.checked : el.value));
  };
  undo.onclick = () => { if (history.length) apply(history.pop()); };
  function reset(theme, restore) {
    history.length = 0;
    storageKey = "yanhu-border-v1-" + theme;
    let saved;
    try {
      if (restore) saved = JSON.parse(localStorage.getItem(storageKey));
      else localStorage.removeItem(storageKey);
    } catch { /* 本地存储不可用 */ }
    apply(saved, false);
  }

  const copy = document.createElement("canvas");
  let cached;
  function matte(w, h) {
    const key = JSON.stringify([state, w, h]);
    if (cached?.key === key) return cached;
    const [color, inset, radius, shadow] = state;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d");
    const x = 2 * Math.round(w * inset / 200), y = 2 * Math.round(h * inset / 200);
    const rect = [x, y, w - 2*x, h - 2*y];
    const unit = Math.min(w / 1080, h / 1920);
    c.fillStyle = color;
    c.fillRect(0, 0, w, h);
    c.beginPath();
    c.roundRect(...rect, radius * unit);
    if (shadow) {
      c.shadowOffsetY = 12 * unit;
      c.shadowBlur = 28 * unit;
      c.shadowColor = "rgba(0,0,0,.65)";
      c.fill();
      c.shadowColor = "transparent";
    }
    c.globalCompositeOperation = "destination-out";
    c.fill();
    return cached = {key, canvas, rect};
  }
  function frame(ctx) {
    if (!state[0]) return;
    const {width, height} = ctx.canvas;
    const {canvas, rect} = matte(width, height);
    if (copy.width !== width || copy.height !== height) {
      copy.width = width;
      copy.height = height;
    }
    copy.getContext("2d").drawImage(ctx.canvas, 0, 0);
    ctx.drawImage(copy, ...rect);
    ctx.drawImage(canvas, 0, 0);
  }
  function edlFrame(w, h) {
    if (!state[0]) return null;
    return {inset: Number(state[1]), png: matte(w, h).canvas.toDataURL().split(",")[1]};
  }
  return {reset, frame, edlFrame, key: () => state};
};
