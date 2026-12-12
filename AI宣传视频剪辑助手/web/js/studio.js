(() => {
  const { $, formatTime } = window.YH.utils;
  const canvas = $("#adCanvas"), ctx = canvas.getContext("2d", {alpha: false});
  const strip = $("#adStrip"), status = $("#adStatus"), preset = $("#adPreset");
  const media = $("#adMedia"), timeline = $("#adTime"), play = $("#adPlay");
  const rate = 24000, duration = 15, fps = 24;
  const pictures = new Map();
  const names = {table: "桌边上菜", door: "木门与光影", kitchen: "筷尖特写", store: "温江门头", pork: "红烧肉", garden: "院落入口"};
  const reels = {
    origin: [
      [0, "table", "何世榴的第一家店", "只摆了三张桌子。", "in", .48],
      [3, "door", "三十平方米", "是她开店的起点。", "out", .55],
      [6.5, "store", "十三年，三家店", "温江店 · 院子店 · 自贡店", "still", .54],
      [9.5, "kitchen", "自贡味，端上桌", "这一次，想先夹给谁？", "in", .46],
      [12, "pork", "何世榴", "约上家人，来吃一桌新派自贡菜。", "out", .36]
    ],
    gather: [
      [0, "pork", "这一筷，先夹给谁？", "何世榴 · 新派自贡菜", "out", .36],
      [2.5, "garden", "找个院子，坐下来", "把一家人的时间凑在一起。", "in", .52],
      [5.5, "table", "热菜上桌", "筷子先往对面伸。", "still", .46],
      [8.5, "kitchen", "从三张桌子开始", "何世榴用了十三年，开到三家店。", "out", .48],
      [12, "door", "这顿饭，约好了", "把这条片子发给想见的人。", "in", .5]
    ]
  };
  let scenes, index, time, request, sound, started, player, voice, exporting;
  let revision = 0, activePreset = preset.value, cachedFilm;
  const ease = t => .5 - .5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));
  const endAt = i => scenes[i + 1]?.start ?? duration;

  function picture(scene, t) {
    const image = scene.photo || pictures.get(scene.key);
    if (!image) {
      ctx.fillStyle = "#382922";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const progress = scene.motion === "still" ? 0 : ease(scene.motion === "in" ? t : 1 - t);
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height) * (1 + .065 * progress);
    const w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, (canvas.width - w) * scene.x, (canvas.height - h) * scene.y, w, h);
  }

  function lettering(scene, elapsed, closing) {
    const reveal = ease((elapsed + .12) / .5);
    const base = closing ? 1260 : 1320;
    const size = Math.min(closing ? 132 : 108, 901 / Math.max(1, Array.from(scene.title).length));
    ctx.save();
    ctx.translate(0, 30 * (1 - reveal));
    ctx.globalAlpha = reveal;
    ctx.fillStyle = "#e5bd78";
    ctx.fillRect(84, base - 164, 86, 6);
    ctx.fillStyle = "#fffaf1";
    ctx.font = `bold ${size}px STKaiti, KaiTi, serif`;
    ctx.fillText(scene.title, 78, base, 916);
    ctx.font = '48px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = "#f9e6c9";
    ctx.fillText(scene.line, 84, base + 104, 910);
    if (closing) {
      ctx.font = 'bold 42px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = "#e5bd78";
      ctx.fillText($("#adLocation").value, 84, base + 218, 910);
    }
    ctx.restore();
  }

  function draw(t) {
    const i = scenes.findIndex((_, j) => t < endAt(j) || j === scenes.length - 1);
    const scene = scenes[i], elapsed = t - scene.start;
    const progress = elapsed / (endAt(i) - scene.start);
    ctx.save();
    if (i && elapsed < .28) {
      picture(scenes[i - 1], 1);
      ctx.globalAlpha = ease(elapsed / .28);
    }
    picture(scene, progress);
    ctx.restore();
    const shade = ctx.createLinearGradient(0, 0, 0, canvas.height);
    shade.addColorStop(0, "rgba(14,9,5,.55)");
    shade.addColorStop(.25, "rgba(14,9,5,0)");
    shade.addColorStop(.45, "rgba(14,9,5,.05)");
    shade.addColorStop(.72, "rgba(14,9,5,.83)");
    shade.addColorStop(1, "#110e0b");
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#b63023";
    ctx.fillRect(80, 122, 76, 76);
    ctx.font = 'bold 55px KaiTi, serif';
    ctx.fillStyle = "#fff7e9";
    ctx.fillText("榴", 90, 179);
    ctx.font = 'bold 43px "Microsoft YaHei", sans-serif';
    ctx.fillText("何世榴   /   新派自贡菜", 185, 176);
    ctx.font = '30px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = "#ddcdb9";
    ctx.fillText($("#adCredit").value, 84, 1730, 900);
    lettering(scene, elapsed, i === scenes.length - 1);
    return i;
  }

  function select(i) {
    index = i;
    const scene = scenes[i];
    $("#adTitle").value = scene.title;
    $("#adLine").value = scene.line;
    $("#adMotion").value = scene.motion;
    media.value = scene.photo ? "custom" : scene.key;
    [...strip.children].forEach((btn, j) => btn.setAttribute("aria-pressed", String(j === index)));
  }

  function seek(t) {
    time = t;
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
      const image = scene.photo || pictures.get(scene.key);
      if (image) {
        const scale = Math.max(thumb.width / image.width, thumb.height / image.height);
        const w = image.width * scale, h = image.height * scale;
        thumb.getContext("2d").drawImage(image, (thumb.width - w) * scene.x, (thumb.height - h) * scene.y, w, h);
      }
      btn.title = scene.title;
      btn.append(thumb, image ? `${scene.start}s` : "待选图");
      btn.onclick = () => { stop(); seek(scene.start + .55); };
      return btn;
    }));
    select(index);
  }

  function stop() {
    revision++;
    cancelAnimationFrame(request);
    request = null;
    player?.stop();
    player = null;
    play.textContent = "▶";
  }

  async function mix() {
    const audio = new OfflineAudioContext(1, duration * rate, rate);
    const score = window.YH.director.score(preset.value === "origin" ? 82 : 96);
    const bed = audio.createBufferSource(), volume = audio.createGain();
    bed.buffer = await audio.decodeAudioData(await score.arrayBuffer());
    bed.loop = true;
    const level = Number($("#adVolume").value) / 100 * (voice ? .37 : 1);
    volume.gain.setValueAtTime(level, 0);
    volume.gain.setValueAtTime(level, duration - 1.3);
    volume.gain.linearRampToValueAtTime(0, duration);
    bed.connect(volume).connect(audio.destination);
    bed.start();
    if (voice) {
      const narration = audio.createBufferSource();
      narration.buffer = voice;
      narration.connect(audio.destination);
      narration.start();
    }
    return audio.startRendering();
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
      player = sound.createBufferSource();
      player.buffer = audio;
      player.connect(sound.destination);
      started = sound.currentTime - time;
      player.start(0, time);
      play.textContent = "Ⅱ";
      function tick() {
        seek(Math.min(duration, sound.currentTime - started));
        if (time >= duration) stop();
        else request = requestAnimationFrame(tick);
      }
      tick();
    } catch { status.textContent = "无法播放声音，请检查浏览器音频设置"; }
  };

  function reset() {
    stop();
    cachedFilm = null;
    activePreset = preset.value;
    scenes?.forEach(scene => scene.photo?.close());
    scenes = reels[preset.value].map(([start, key, title, line, motion, x]) => ({start, key, title, line, motion, x, y: .5}));
    index = 0;
    status.textContent = "";
    thumbnails();
    seek(.6);
  }

  media.replaceChildren(...Object.entries(names).map(([key, name]) => new Option(name, key)));
  const custom = new Option("自选照片", "custom");
  custom.disabled = true;
  media.append(custom);
  media.onchange = () => {
    const shot = scenes[index];
    shot.photo?.close();
    Object.assign(shot, {photo: null, key: media.value, x: .5, y: .5});
    thumbnails();
    draw(time);
  };
  timeline.oninput = () => { stop(); seek(Number(timeline.value)); };
  $("#adSettings").onfocusin = stop;
  $("#adSettings").oninput = event => {
    if (scenes[index].quote && ["adTitle", "adLine"].includes(event.target.id)) {
      delete scenes[index].quote;
    }
    Object.assign(scenes[index], {title: $("#adTitle").value, line: $("#adLine").value, motion: $("#adMotion").value});
    strip.children[index].title = scenes[index].title;
    draw(time);
  };
  $("#adReplace").onclick = () => $("#adPhoto").click();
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
      shot.photo?.close();
      Object.assign(shot, {photo, x: .5, y: .5});
      thumbnails();
      draw(time);
      status.textContent = "";
    } catch { status.textContent = "请选择 24 MB 以内的 JPG、PNG 或 WebP 照片"; }
  };
  let drag;
  canvas.onpointerdown = e => {
    if (exporting) return;
    stop();
    canvas.setPointerCapture(e.pointerId);
    const shot = scenes[index];
    drag = {x: e.clientX, y: e.clientY, startX: shot.x, startY: shot.y};
  };
  canvas.onpointermove = e => {
    if (!drag || !canvas.hasPointerCapture(e.pointerId)) return;
    const scene = scenes[index], im = scene.photo || pictures.get(scene.key);
    if (!im) return;
    const scale = Math.max(canvas.clientWidth / im.width, canvas.clientHeight / im.height);
    scene.x = window.YH.utils.clamp(drag.startX - (e.clientX - drag.x) / Math.max(1, im.width * scale - canvas.clientWidth), 0, 1);
    scene.y = window.YH.utils.clamp(drag.startY - (e.clientY - drag.y) / Math.max(1, im.height * scale - canvas.clientHeight), 0, 1);
    draw(time);
  };
  canvas.onlostpointercapture = () => { drag = null; thumbnails(); };
  $("#adCenter").onclick = () => { Object.assign(scenes[index], {x: .5, y: .5}); thumbnails(); draw(time); };
  const quote = $("#adQuote");
  function syncQuote() {
    const source = $("#filmSource").value.trim(), words = $("#filmInterview").value.trim();
    quote.hidden = !$("#filmConsent").checked || !source || !words;
    let changed = false;
    for (const scene of scenes) {
      if (!scene.quote) continue;
      if (!quote.hidden && scene.quote.source === source && scene.quote.words === words) continue;
      scene.title = scene.quote.title;
      scene.line = scene.quote.line;
      delete scene.quote;
      changed = true;
    }
    if (changed) {
      exporting?.abort();
      select(index);
      draw(time);
    }
  }
  for (const field of [$("#filmConsent"), $("#filmSource"), $("#filmInterview")]) {
    field.addEventListener("change", syncQuote);
    field.addEventListener("input", syncQuote);
  }
  quote.onclick = () => {
    syncQuote();
    if (quote.hidden) return;
    const words = $("#filmInterview").value.trim();
    if (words.length > 30) {
      status.textContent = "请在采访整理中选取 30 字以内的原话并确认";
      return;
    }
    const shot = scenes[index];
    shot.quote ||= {source: $("#filmSource").value.trim(), words, title: shot.title, line: shot.line};
    shot.title = "何世榴说";
    shot.line = `“${words}”`;
    thumbnails();
    draw(time);
  };
  const clearVoice = $("#adClearVoice"), voiceInfo = $("#adVoiceInfo");
  $("#adVoiceBtn").onclick = () => $("#adVoice").click();
  $("#adVoice").onchange = async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const id = ++revision;
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error("旁白文件上限为 16 MB");
      const decoder = new OfflineAudioContext(1, rate, rate);
      const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
      if (id !== revision) return;
      if (decoded.duration > duration + .05) throw new Error("旁白超过 15 秒，请先精简");
      voice = decoded;
      clearVoice.hidden = false;
      voiceInfo.textContent = `${file.name} · ${voice.duration.toFixed(1)}s`;
      status.textContent = "";
    } catch (error) { status.textContent = error.message || "音频读取失败"; }
  };
  clearVoice.onclick = () => {
    voice = null;
    clearVoice.hidden = true;
    voiceInfo.textContent = "15 秒内";
  };

  function jpeg() {
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("画面生成失败"));
    }, "image/jpeg", .86));
  }
  function busy(value) {
    for (const control of [preset, play, timeline, $("#adSettings"), $("#adExport"), $("#adInsert"),
      $("#adCover"), $("#newProjectBtn"), $("#promoAd"), ...strip.children]) control.disabled = value;
    $("#adCancel").hidden = !value;
  }
  function filmKey() {
    return JSON.stringify([activePreset, $("#adLocation").value, $("#adCredit").value, $("#adVolume").value,
      scenes.map(s => [s.key, s.title, s.line, s.motion, s.x, s.y])]);
  }
  function deliver(blob, insert) {
    const name = `${scenes[0].title || "品牌短片"}.mp4`;
    if (insert) {
      const file = new File([blob], name, {type: "video/mp4"});
      document.dispatchEvent(new CustomEvent("yh:recording", {detail: {file, duration}}));
    } else window.YH.subtitles.download(blob, name, "video/mp4");
    status.textContent = insert ? "短片已加入素材库" : "已导出竖屏 MP4 · 1080 × 1920";
  }
  async function exportFilm(insert) {
    if (exporting) return;
    const missing = scenes.findIndex(s => !s.photo && !pictures.has(s.key));
    if (missing >= 0) {
      seek(scenes[missing].start + .6);
      status.textContent = `请为第 ${missing + 1} 镜选择照片`;
      return;
    }
    stop();
    const key = filmKey();
    if (cachedFilm?.key === key && cachedFilm.voice === voice &&
        scenes.every((s, i) => cachedFilm.photos[i] === s.photo)) {
      deliver(cachedFilm.blob, insert);
      return;
    }
    cachedFilm = null;
    exporting = new AbortController();
    const {signal} = exporting;
    busy(true);
    try {
      const audio = await mix();
      const pcm = new Int16Array(audio.length);
      audio.getChannelData(0).forEach((v, i) => pcm[i] = Math.round(Math.max(-1, Math.min(v, 1)) * 32767));
      const parts = [pcm];
      let size = pcm.byteLength;
      for (let i = 0; i < fps * duration; i++) {
        signal.throwIfAborted();
        draw(i / fps);
        const frame = await jpeg();
        size += frame.size;
        if (size > 200 * 1024 * 1024) throw new Error("画面数据超过 200 MB，请选用较小的照片");
        parts.push(frame);
        if (i % 6 === 0) status.textContent = `正在生成画面 ${Math.round(i * 100 / (duration * fps))}%`;
      }
      status.textContent = "正在合成声音与画面…";
      const response = await fetch("/api/studio/film", {method: "POST", signal, body: new Blob(parts)});
      if (!response.ok) throw new Error((await response.json()).error || "短片合成失败");
      const blob = await response.blob();
      signal.throwIfAborted();
      cachedFilm = {key, voice, photos: scenes.map(s => s.photo), blob};
      deliver(blob, insert);
    } catch (error) {
      status.textContent = signal.aborted ? "已取消导出" : error.message;
    } finally {
      exporting = null;
      busy(false);
      draw(time);
    }
  }
  $("#adExport").onclick = () => exportFilm(false);
  $("#adInsert").onclick = () => exportFilm(true);
  $("#adCancel").onclick = () => exporting?.abort();
  $("#adCover").onclick = async () => {
    stop();
    window.YH.subtitles.download(await jpeg(), "何世榴-封面.jpg", "image/jpeg");
  };
  function newReel() {
    clearVoice.onclick();
    $("#adLocation").value = $("#adLocation").defaultValue;
    $("#adCredit").value = $("#adCredit").defaultValue;
    $("#adVolume").value = $("#adVolume").defaultValue;
    reset();
    syncQuote();
  }
  preset.onchange = () => {
    if (!confirm("切换主题会重置当前短片的照片、文案和旁白。继续吗？")) {
      preset.value = activePreset;
      return;
    }
    newReel();
  };
  async function applyPromotion(plan, frame) {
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
    if (id !== revision || exporting) { photo.close(); return; }
    preset.value = plan.story ? "origin" : "gather";
    newReel();
    Object.assign(scenes[0], {photo, x: .5, y: .5, title: plan.hook || plan.title,
      line: [plan.detail, plan.price].filter(Boolean).join(" · ").slice(0, 32)});
    if (plan.beat) scenes[2].title = plan.beat;
    Object.assign(scenes[4], {title: plan.title, line: plan.action});
    $("#adLocation").value = plan.store;
    thumbnails();
    seek(.6);
    $("#studio").scrollIntoView();
  }
  for (const video of [$("#previewVideo"), $("#programVideo")]) {
    video.addEventListener("play", stop);
  }
  window.YH.studio = {reset: newReel, applyPromotion, stop};
  reset();
  Promise.allSettled(Object.keys(names).map(async key => {
    const response = await fetch(`/api/studio/image/${key}`);
    if (response.ok) pictures.set(key, await createImageBitmap(await response.blob()));
  })).then(() => {
    for (const option of media.options) option.disabled = !pictures.has(option.value);
    thumbnails();
    draw(time);
    if (!pictures.size) status.textContent = "请为每个镜头选择一张本地照片";
  });
})();
