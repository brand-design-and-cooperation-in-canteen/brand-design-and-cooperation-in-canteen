// The cue interval is half-open. Both renderers switch on the first frame at or after its start.
window.YH.filmCaptions = (redraw, fps, duration) => {
  const {$} = window.YH.utils;
  const select = $("#adCaption"), file = $("#adCueFile"), undo = $("#adCaptionUndo");
  const info = $("#adCueStatus"), history = [];
  const width = 864, height = 112, y = 700;
  const frame = t => Math.ceil(t * fps - 1e-8);
  let style, storage, cues = [], generation = 0;
  function describe() {
    info.textContent = cues.length ? `已载入 ${cues.length} 条时间码，仅本次使用` :
      style === "word" ? "逐词高亮需导入逐词 SRT" : "未载入时间码";
    undo.disabled = !history.length;
  }
  function clear() {
    generation++;
    cues = [];
    file.value = "";
    describe();
    redraw();
  }
  function reset(theme, restore) {
    generation++;
    cues = [];
    history.length = 0;
    storage = "yanhu-caption-v1-" + theme;
    let saved;
    try {
      if (restore) saved = localStorage.getItem(storage);
      else localStorage.removeItem(storage);
    } catch { /* storage is optional */ }
    style = select.value = [...select.options].some(o => o.value === saved) ? saved : "";
    describe();
  }
  function change(value) {
    style = select.value = value;
    describe();
    try { localStorage.setItem(storage, style); }
    catch { info.textContent += " · 样式保存失败"; }
    redraw();
  }
  select.onchange = () => {
    history.push(style);
    if (history.length > 50) history.shift();
    change(select.value);
  };
  undo.onclick = () => { if (history.length) change(history.pop()); };
  $("#adCueClear").onclick = clear;
  file.onchange = async () => {
    const input = file.files[0], id = ++generation;
    file.value = "";
    if (!input) return;
    try {
      if (input.size > 65536) throw new Error("SRT 不能超过 64 KB");
      const source = await input.text();
      if (id !== generation) return;
      const parsed = window.YH.subtitles.parseSrt(source, duration);
      if (parsed.length > 120) throw new Error("请控制在 120 条以内");
      const next = [];
      for (const {start, end, text} of parsed) {
        if (frame(end) <= frame(start) || frame(start) < (next.at(-1)?.end ?? 0))
          throw new Error("时间码重叠或没有可显示帧");
        const word = text.replace(/\s+/gu, " ");
        if (Array.from(word).length > 16) throw new Error("每条最多 16 字，请拆分时间码");
        next.push({start: frame(start), end: frame(end), text: word});
      }
      cues = next;
      describe();
      redraw();
    } catch (error) { info.textContent = error.message + "，原时间码未变"; }
  };
  function rows(scenes) {
    if (!style) return [];
    if (!cues.length) return style === "word" ? [] : scenes.map((s, i) => ({
      start: frame(s.start), end: frame(scenes[i+1]?.start ?? duration), text: s.words
    })).filter(r => r.text);
    if (style !== "word") return cues;
    // Short adjacent words share a line. Silence never borrows the next word.
    const result = [];
    for (let i = 0; i < cues.length;) {
      let j = i + 1, length = cues[i].text.length;
      while (j < cues.length && cues[j].start - cues[j-1].end < 8 &&
             length + cues[j].text.length <= 14) length += cues[j++].text.length;
      const words = cues.slice(i, j).map(c => c.text);
      for (let k = i; k < j; k++) result.push({...cues[k], words, active: k-i});
      i = j;
    }
    return result;
  }
  function paint(c, row) {
    if (!row.words && Array.from(row.text).length > 16) {
      const chars = Array.from(row.text);
      c.save();
      c.scale(1, .95);
      paint(c, {text: chars.slice(0,16).join("")});
      c.translate(0, height);
      paint(c, {text: chars.slice(16).join("")});
      c.restore();
      return;
    }
    const words = row.words || [row.text];
    c.save();
    c.font = 'bold 52px "Microsoft YaHei", sans-serif';
    c.textBaseline = "middle";
    const sizes = words.map(w => c.measureText(w).width);
    const total = sizes.reduce((a,b) => a+b, 0);
    const scale = Math.min(1, (width-54) / Math.max(1,total));
    if (style !== "outline") {
      c.fillStyle = style === "gold" ? "#ffdb91" : "rgba(18,12,10,.88)";
      c.beginPath();
      c.roundRect(4, 5, width-8, height-10, 16);
      c.fill();
    }
    c.translate((width-total*scale)/2, height/2);
    c.scale(scale, 1);
    words.forEach((word, i) => {
      if (style === "outline") {
        c.lineJoin = "round";
        c.lineWidth = 9;
        c.strokeStyle = "#17120d";
        c.strokeText(word, 0, 0);
      }
      c.fillStyle = style === "gold" ? "#311a10" : i === row.active ? "#ffcd42" : "#fff";
      c.fillText(word, 0, 0);
      c.translate(sizes[i], 0);
    });
    c.restore();
  }
  function draw(c, t, scenes) {
    const n = Math.floor(t*fps + 1e-8);
    const row = rows(scenes).find(r => n >= r.start && n < r.end);
    if (!row) return;
    const u = Math.min(c.canvas.width/1080, c.canvas.height/1920);
    c.save();
    c.translate((c.canvas.width-width*u)/2, y*u);
    c.scale(u,u);
    paint(c,row);
    c.restore();
  }
  function atlas(scenes) {
    const lines = rows(scenes);
    if (!lines.length) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    const stride = cues.length ? height : 2*height;
    canvas.height = stride * (lines.length+1);
    const c = canvas.getContext("2d");
    for (const line of lines) {
      c.translate(0,stride);
      paint(c,line);
    }
    return {stride, png: canvas.toDataURL().split(",")[1], ranges: lines.map(r => [r.start,r.end])};
  }
  return {draw, reset, clear, atlas, missing: () => style === "word" && !cues.length,
    key: scenes => style && [style, cues.length ? cues : scenes.map(s => s.words)]};
};
