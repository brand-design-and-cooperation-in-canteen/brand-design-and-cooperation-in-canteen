window.YH.audition = function ({stop, mix, select, rate, duration}) {
  const {$} = window.YH.utils;
  const panel = $("#adMonitor"), wave = $("#adWave"), context = wave.getContext("2d");
  const take = $("#adTake"), listen = $("#adListen"), loop = $("#adLoop"), slider = $("#adStart");
  let current, player, audio, token = 0, anchor;

  function activity(buffer) {
    const data = buffer.getChannelData(0);
    const block = Math.round(buffer.sampleRate * .02);
    const floor = 10 ** (-44 / 10);
    let last = 0, gapStart = 0, gap = 0;
    for (let i = 0; i < data.length; i += block) {
      const end = Math.min(i + block, data.length);
      let energy = 0;
      for (let n = i; n < end; n++) energy += data[n] * data[n];
      if (energy <= floor * (end - i)) continue;
      const start = i / buffer.sampleRate;
      if (start - last > gap) {
        gapStart = last;
        gap = start - last;
      }
      last = end / buffer.sampleRate;
    }
    return {last, gapStart, gap};
  }
  const lastActiveCache = new WeakMap();
  const lastActive = buffer => {
    if (!buffer) return 0;
    let cached = lastActiveCache.get(buffer);
    if (cached === undefined) {
      cached = activity(buffer).last;
      lastActiveCache.set(buffer, cached);
    }
    return cached;
  };

  async function prepare(decoded) {
    const count = Math.min(decoded.length, duration * rate);
    const raw = new AudioBuffer({length: count, sampleRate: rate, numberOfChannels: 1});
    const data = raw.getChannelData(0);
    const invChannels = 1 / decoded.numberOfChannels;
    for (let i = 0; i < decoded.numberOfChannels; i++) {
      const channel = decoded.getChannelData(i);
      for (let n = 0; n < count; n++) data[n] += channel[n] * invChannels;
    }
    const result = {raw, marks: [], start: 0, end: Math.min(2, raw.duration), chosen: "raw"};
    try {
      const body = new Int16Array(count);
      for (let i = 0; i < count; i++) {
        const v = data[i];
        body[i] = Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767);
      }
      const response = await fetch("/api/studio/audition", {method: "POST", body});
      if (!response.ok) throw new Error((await response.json()).error);
      const levels = JSON.parse(response.headers.get("X-Levels"));
      const filtered = new Int16Array(await response.arrayBuffer());
      if (filtered.length !== count) throw new Error("处理音轨长度异常");
      const clean = new AudioBuffer({length: count, sampleRate: rate, numberOfChannels: 1});
      const cleanSamples = clean.getChannelData(0);
      const cleanGain = 10 ** (levels.clean.gain / 20);
      const rawGain = 10 ** (levels.raw.gain / 20);
      for (let i = 0; i < count; i++) {
        cleanSamples[i] = (filtered[i] / 32768) * cleanGain;
        data[i] *= rawGain;
      }
      lastActiveCache.delete(raw);
      Object.assign(result, {clean, levels, chosen: "clean"});
    } catch (error) {
      result.warning = error.message || "处理失败，使用原声";
    }
    return result;
  }

  function halt() {
    token++;
    player?.stop();
    player = null;
    loop.textContent = "循环选区";
  }

  const waveCache = document.createElement("canvas");
  let waveCacheBuffer = null, waveCacheW = 0, waveCacheH = 0;
  function ensureWaveCache(buffer, width, height) {
    if (waveCacheBuffer === buffer && waveCacheW === width && waveCacheH === height) return;
    waveCache.width = width;
    waveCache.height = height;
    const wctx = waveCache.getContext("2d");
    wctx.clearRect(0, 0, width, height);
    const samples = buffer.getChannelData(0);
    const len = samples.length;
    for (let x = 0; x < width; x += 3) {
      const first = Math.floor(x * len / width);
      const last = Math.floor((x + 3) * len / width);
      let peak = 0;
      for (let i = first; i < last; i++) {
        const s = samples[i];
        const a = s < 0 ? -s : s;
        if (a > peak) peak = a;
      }
      const h = Math.max(2, Math.sqrt(peak) * height);
      wctx.fillStyle = peak >= .995 ? "#ff8775" : "#d8eee6";
      wctx.fillRect(x, (height - h) / 2, 2, h);
    }
    waveCacheBuffer = buffer;
    waveCacheW = width;
    waveCacheH = height;
  }

  function draw() {
    const {start, end, raw, marks} = current;
    const {width, height} = wave, scale = width / raw.duration;
    const buffer = current[listen.value] || current[take.value];
    ensureWaveCache(buffer, width, height);
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#446760";
    context.fillRect(start * scale, 0, (end - start) * scale, height);
    context.drawImage(waveCache, 0, 0);
    context.fillStyle = "#ffb968";
    context.fillRect(Math.min(width - 3, lastActive(current[take.value]) * scale), 0, 3, height);
    for (const mark of marks) context.fillRect(mark.start * scale, 0, (mark.end - mark.start) * scale, 6);
    slider.max = Math.max(0, raw.duration - .1);
    slider.value = start;
    $("#adMark").textContent = marks.some(m => m.start === start && m.end === end) ? "移除标记" : "标记杂音";
    $("#adRange").textContent = `${start.toFixed(2)} – ${end.toFixed(2)} s`;
    const stats = current.levels?.[take.value];
    $("#adLevels").textContent = stats ? `${(stats.lufs + stats.gain).toFixed(1)} LUFS · ${(stats.peak + stats.gain).toFixed(1)} dBTP` : current.warning;
  }

  function range(a, b) {
    halt();
    current.start = Math.max(0, Math.min(a, current.raw.duration - .1));
    current.end = Math.min(current.raw.duration, Math.max(current.start + .1, b));
    draw();
  }
  const position = e => e.offsetX / wave.clientWidth * current.raw.duration;
  wave.onpointerdown = e => {
    stop();
    wave.setPointerCapture(e.pointerId);
    anchor = position(e);
    range(anchor, anchor + 2);
  };
  wave.onpointermove = e => {
    if (!wave.hasPointerCapture(e.pointerId)) return;
    const t = position(e);
    if (Math.abs(t - anchor) >= .1) range(Math.min(t, anchor), Math.max(t, anchor));
  };
  slider.oninput = () => range(Number(slider.value), Number(slider.value) + 2);
  function markers() {
    $("#adMarks").replaceChildren(...current.marks.map(mark => {
      const button = document.createElement("button");
      button.textContent = `${mark.start.toFixed(2)} s`;
      button.onclick = () => range(mark.start, mark.end);
      return button;
    }));
  }
  $("#adMark").onclick = () => {
    const {marks, start, end} = current;
    const i = marks.findIndex(m => m.start === start && m.end === end);
    if (i >= 0) marks.splice(i, 1);
    else marks.push({start, end});
    markers();
    draw();
  };
  listen.onchange = () => { halt(); draw(); };
  take.onchange = () => {
    stop();
    current.chosen = listen.value = take.value;
    select(current[take.value]);
    draw();
  };
  loop.onclick = async () => {
    if (player) return halt();
    stop();
    const id = token;
    try {
      audio ||= new AudioContext();
      await audio.resume();
      const buffer = current[listen.value] || await mix(listen.value === "music");
      if (token !== id) return;
      player = audio.createBufferSource();
      player.buffer = buffer;
      player.loop = true;
      player.loopStart = current.start;
      player.loopEnd = current.end;
      player.connect(audio.destination);
      player.start(0, current.start);
      loop.textContent = "停止复听";
    } catch { halt(); $("#adStatus").textContent = "选区复听失败"; }
  };
  $("#adSaveVoice").onclick = () => {
    const data = current[take.value].getChannelData(0);
    window.YH.subtitles.download(window.YH.director.wav(data, rate, "人声.wav"), "人声.wav", "audio/wav");
  };
  function show(item) {
    halt();
    current = item;
    panel.hidden = !item;
    select(item ? item[item.chosen] : null);
    if (!item) return;
    take.options[1].disabled = listen.options[1].disabled = !item.clean;
    take.value = listen.value = item.chosen;
    markers();
    draw();
  }
  return {show, prepare, halt, lastActive, activity};
};
