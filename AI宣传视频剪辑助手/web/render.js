/* 盐火工作台 · 成片渲染（对应赛题「技术可行性」评分项）
 *
 * 浏览器只能预览，不能导出 MP4。这里把时间线用到的原始素材按需上传到本地服务，
 * 由 ffmpeg 完成裁切、画幅统一、拼接、字幕烧录与音轨对齐，产出可交付的成片文件。
 * 素材全程只在本机往返，不上云。
 */
(function () {
  const state = {
    session: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random()).replace(/-/g, "").slice(0, 16),
    uploaded: new Map(),
    busy: false
  };

  const els = {
    ratio: document.querySelector("#renderRatio"),
    watermark: document.querySelector("#renderWatermark"),
    subtitles: document.querySelector("#renderSubtitles"),
    button: document.querySelector("#renderBtn"),
    batch: document.querySelector("#batchRender"),
    direct: document.querySelector("#directEdit"),
    score: document.querySelector("#scoreMode"),
    plan: document.querySelector("#directorPlan"),
    music: document.querySelector("#musicFile"),
    ambience: document.querySelector("#ambienceFile"),
    ambienceStart: document.querySelector("#ambienceStart"),
    progress: document.querySelector("#renderProgress"),
    progressText: document.querySelector("#renderProgressText"),
    log: document.querySelector("#renderLog"),
    result: document.querySelector("#renderResult"),
    state: document.querySelector("#renderState"),
    meta: document.querySelector("#renderMeta")
  };

  if (!els.button) return;
  let revision = 0;
  document.addEventListener("yh:cutaway-change", () => {
    revision++;
    els.result.replaceChildren();
    els.progressText.textContent = "配画已更改，请重新渲染";
  });
  document.addEventListener("yh:interview-withdrawn", () => {
    revision++;
    els.result.replaceChildren();
    els.progressText.textContent = "采访已撤回，请重新渲染";
  });

  function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => node.classList.remove("show"), 2400);
  }

  function log(message) {
    const row = document.createElement("div");
    row.textContent = `${new Date().toLocaleTimeString("zh-CN", { hour12: false })}  ${message}`;
    els.log.prepend(row);
    while (els.log.children.length > 8) els.log.lastElementChild.remove();
  }

  function editor() {
    return window.YH?.editor || null;
  }

  function updateMeta() {
    const bridge = editor();
    if (!bridge) return;
    const clips = bridge.getTimeline();
    const total = clips.reduce((sum, clip) => sum + Math.max(0, clip.end - clip.start), 0);
    els.meta.textContent = clips.length
      ? `${clips.length} 个片段 · 成片约 ${total.toFixed(1)} 秒`
      : "时间线为空：请先在剪辑台生成粗剪";
    els.button.disabled = !clips.length || state.busy;
    els.batch.disabled = els.button.disabled;
    els.plan.hidden = !els.direct.checked && els.score.value !== "auto";
    if (els.plan.hidden) return;
    const assets = bridge.getAssets();
    els.plan.replaceChildren(...window.YH.promo.plans().map(({channel}) => {
      const edit = window.YH.director.arrange(channel, clips, assets, [], els.direct.checked);
      const row = document.createElement("div");
      const label = document.createElement("b");
      label.textContent = channel;
      const sequence = document.createElement("span");
      sequence.textContent = edit.clips.map(c => `${c.role} ${(c.end-c.start).toFixed(1)}s`).join(" → ") || "等待镜头";
      const detail = document.createElement("small");
      detail.textContent = `${edit.duration.toFixed(1)} 秒` + (els.score.value === "auto" ? ` · ${edit.bpm} BPM` : "");
      row.append(label, sequence, detail);
      return row;
    }));
  }

  els.direct.onchange = updateMeta;
  els.score.onchange = () => {
    els.music.disabled = els.score.value === "auto";
    updateMeta();
  };
  document.addEventListener("yh:timeline-change", updateMeta);
  document.addEventListener("yh:brand-ready", () => {
    const brand = window.YH?.brand?.brand;
    if (brand && els.watermark && !els.watermark.value) els.watermark.value = brand.slogan || brand.name || "";
    updateMeta();
  });

  async function upload(assetId, file, name) {
    if (state.uploaded.has(assetId)) return state.uploaded.get(assetId);
    log(`上传素材：${name}`);
    const response = await fetch("/api/upload", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Session": state.session,
        "X-Asset": assetId,
        "X-Filename": encodeURIComponent(name)
      },
      body: file
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `上传失败（${name}）`);
    state.uploaded.set(assetId, data);
    return data;
  }

  async function startRender(batch) {
    window.YH.founder.recheck();
    const version = revision;
    if (state.busy) return;
    const bridge = editor();
    if (!bridge) return toast("剪辑台尚未就绪");
    const clips = bridge.getTimeline();
    if (!clips.length) return toast("请先生成时间线");
    if (clips.length > 32) return toast("时间线超过 32 段，请先精简");
    const promotion = window.YH.promo.snapshot();
    const plans = batch ? window.YH.promo.plans() : [{...promotion, ratio: els.ratio.value}];
    const incomplete = plans.find(p => p.enabled && (!p.title || !p.store || !p.action));
    if (incomplete) return toast(`请补全${incomplete.channel}的片名、门店和片尾邀请`);

    state.busy = true;
    els.button.disabled = els.batch.disabled = true;
    els.button.textContent = "渲染中…";
    els.progress.style.width = "0%";
    els.progressText.textContent = "准备素材…";
    els.result.innerHTML = "";
    els.log.innerHTML = "";

    try {
      const automatic = els.score.value === "auto";
      const track = els.music.files[0];
      const ambient = els.ambience.files[0];
      const ambience = ambient ? {asset: "room" + window.YH.utils.uid(), start: els.ambienceStart.valueAsNumber,
        gain: Number(document.querySelector("#ambienceGain").value)} : null;
      if (ambient && (!Number.isFinite(ambience.start) || !els.ambienceStart.checkValidity())) {
        throw new Error("请填写有效的环境声进入时间");
      }
      const gain = Number(document.querySelector("#musicGain").value);
      const duck = document.querySelector("#musicDuck").checked;
      const title = bridge.getProjectTitle();
      const payload = {
        session: state.session,
        ambience,
        soundBridge: document.querySelector("#soundBridge").checked,
        transition: document.querySelector("#chapterTransition").value,
        motionPush: document.querySelector("#motionPush").checked,
        watermark: els.watermark.value.trim(),
        cleanSpeech: document.querySelector("#speechClean").checked
      };
      const assets = bridge.getAssets();
      const subtitles = els.subtitles.checked ? bridge.getSubtitles() : [];
      const edits = plans.map(plan => ({plan, edit: window.YH.director.arrange(
        plan.channel, clips, assets, subtitles, els.direct.checked)}));
      if (ambience && edits.some(({edit}) => ambience.start >= edit.duration)) {
        throw new Error("环境声进入时间超出成片，请提前到最短版本结束前");
      }
      const byId = new Map(assets.map(asset => [asset.id, asset]));
      const needed = [...new Set(clips.flatMap(clip => clip.cutaway ? [clip.assetId, clip.cutaway.asset] : [clip.assetId]))];
      for (const assetId of needed) {
        const asset = byId.get(assetId);
        if (!asset?.file) throw new Error("素材已失效，请重新导入视频后再渲染");
        await upload(assetId, asset.file, asset.name);
      }

      const trackId = "music" + window.YH.utils.uid();
      if (ambient) {
        const audio = await upload(ambience.asset, ambient, ambient.name);
        if (!audio.hasAudio) throw new Error("环境声文件没有音轨");
      }
      if (!automatic && track) {
        const audio = await upload(trackId, track, track.name);
        if (!audio.hasAudio) throw new Error("配乐文件没有音轨");
      }
      let completed = 0;
      for (const {plan, edit} of edits) {
        if (version !== revision) return;
        const name = batch ? `${plan.channel}-${plan.title || title}` : title;
        try {
          const musicId = automatic ? `score-${edit.bpm}` : trackId;
          if (automatic && !state.uploaded.has(musicId)) {
            const backing = window.YH.director.score(edit.bpm);
            await upload(musicId, backing, backing.name);
          }
          const music = automatic || track ? {asset: musicId, gain, duck} : null;
          if (version !== revision) return;
          await renderOne({...payload, music, clips: edit.clips, subtitles: edit.subtitles, ratio: plan.ratio, title: name,
            promotion: plan.enabled ? plan : null});
          if (version !== revision) return;
          completed++;
        } catch (error) {
          log(`${name} 失败：${error.message}`);
          if (!batch) throw error;
        }
      }
      els.progressText.textContent = batch ? `完成 ${completed}/${plans.length} 版` : "渲染完成";
      toast(els.progressText.textContent);
    } catch (error) {
      els.progressText.textContent = "渲染失败";
      log("失败：" + error.message);
      toast(error.message);
    } finally {
      els.button.textContent = "▶ 渲染成片 MP4";
      state.busy = false;
      updateMeta();
    }
  }

  async function renderOne(payload) {
    const version = revision;
    log(`提交渲染：${payload.title} · ${payload.ratio} · ${payload.clips.length} 段`);
    const response = await fetch("/api/render", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)
    });
    let job = await response.json();
    if (!response.ok) throw new Error(job.error || "任务创建失败");
    while (job.status === "queued" || job.status === "running") {
      if (version !== revision) return;
      els.progress.style.width = `${job.progress}%`;
      els.progressText.textContent = `${payload.title} · ${job.progress}%`;
      await new Promise(resolve => setTimeout(resolve, 700));
      const result = await fetch(`/api/render/${job.id}`);
      job = await result.json();
      if (!result.ok) throw new Error(job.error || "任务查询失败");
    }
    if (version !== revision) return;
    if (job.status !== "done") throw new Error(job.message || "渲染失败");
    els.progress.style.width = "100%";
    const row = document.createElement("div");
    row.className = "render-done";
    const title = document.createElement("b");
    title.textContent = `${payload.title} · ${payload.ratio} · ${job.duration} 秒`;
    const link = document.createElement("a");
    link.className = "button primary";
    link.textContent = "下载 MP4";
    link.href = job.downloadUrl;
    link.download = `${payload.title}.mp4`;
    const preview = document.createElement("a");
    preview.className = "button ghost";
    preview.href = job.downloadUrl;
    preview.textContent = "在线预览";
    preview.target = "_blank";
    preview.rel = "noopener";
    row.append(title, link, preview);
    els.result.append(row);
  }

  els.button.onclick = () => startRender(false);
  els.batch.onclick = () => startRender(true);
  document.addEventListener("yh:timeline-change", () => {
    const brand = window.YH?.brand?.brand;
    if (brand && els.watermark && !els.watermark.value) els.watermark.value = brand.slogan || brand.name || "";
  });
  updateMeta();
})();
