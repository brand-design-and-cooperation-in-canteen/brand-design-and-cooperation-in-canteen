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
    uploadedByHash: new Map(),
    hashCache: new WeakMap(),
    activeSources: new Set(),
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
  function closeSources() {
    for (const es of state.activeSources) es.close();
    state.activeSources.clear();
  }
  document.addEventListener("yh:cutaway-change", () => {
    revision++;
    closeSources();
    els.result.replaceChildren();
    els.progressText.textContent = "配画已更改，请重新渲染";
  });
  document.addEventListener("yh:interview-withdrawn", () => {
    revision++;
    closeSources();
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

  let metaRaf = 0;
  function scheduleMeta() {
    if (metaRaf) return;
    metaRaf = requestAnimationFrame(() => { metaRaf = 0; updateMeta(); });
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
  document.addEventListener("yh:timeline-change", scheduleMeta);
  document.addEventListener("yh:brand-ready", () => {
    const brand = window.YH?.brand?.brand;
    if (brand && els.watermark && !els.watermark.value) els.watermark.value = brand.slogan || brand.name || "";
    scheduleMeta();
  });

  async function hashFile(file) {
    if (state.hashCache.has(file)) return state.hashCache.get(file);
    const promise = (async () => {
      if (crypto?.subtle?.digest) {
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const bytes = new Uint8Array(digest);
        let hex = "";
        for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, "0");
        return hex;
      }
      return `fp-${file.size}-${file.lastModified || 0}-${encodeURIComponent(file.name || "blob").slice(0, 32)}`;
    })();
    state.hashCache.set(file, promise);
    try {
      return await promise;
    } catch (error) {
      state.hashCache.delete(file);
      throw error;
    }
  }

  async function runPool(items, concurrency, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({length: Math.min(concurrency, items.length)}, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await worker(items[index], index);
      }
    });
    await Promise.all(workers);
    return results;
  }

  async function upload(assetId, file, name, signal) {
    if (assetId && state.uploaded.has(assetId)) return state.uploaded.get(assetId);
    const hash = await hashFile(file);
    const cachedByHash = state.uploadedByHash.get(hash);
    if (cachedByHash) {
      if (assetId) state.uploaded.set(assetId, cachedByHash);
      return cachedByHash;
    }
    const targetId = assetId || `h-${hash.slice(0, 14)}`;
    try {
      const head = await fetch(
        `/api/upload?session=${encodeURIComponent(state.session)}&hash=${encodeURIComponent(hash)}`,
        {method: "HEAD", signal}
      );
      if (head.ok) {
        const existingId = head.headers.get("X-Asset-Id") || targetId;
        const hasAudioHeader = head.headers.get("X-Has-Audio");
        const entry = {
          ok: true,
          assetId: existingId,
          hasAudio: hasAudioHeader === null ? true : hasAudioHeader !== "0" && hasAudioHeader !== "false",
          deduped: true
        };
        state.uploaded.set(targetId, entry);
        state.uploadedByHash.set(hash, entry);
        log(`复用已传素材：${name}`);
        return entry;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    log(`上传素材：${name}`);
    const response = await fetch("/api/upload", {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Session": state.session,
        "X-Asset": targetId,
        "X-Filename": encodeURIComponent(name),
        "X-Content-Hash": hash
      },
      body: file
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `上传失败（${name}）`);
    const entry = {...data, assetId: data.assetId || targetId};
    state.uploaded.set(targetId, entry);
    state.uploadedByHash.set(hash, entry);
    return entry;
  }

  window.YH = window.YH || {};
  window.YH.uploadSession = {
    get session() { return state.session; },
    hashFile,
    uploadFile: (file, name, preferredId, signal) => upload(preferredId || "", file, name, signal)
  };

  function appendDoneRow(payload, job) {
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

  async function pollJob(job, version, onProgress) {
    let current = job;
    let delay = 250;
    while (current.status === "queued" || current.status === "running") {
      if (version !== revision) return null;
      onProgress(Number(current.progress) || 0);
      await new Promise(resolve => setTimeout(resolve, delay));
      delay = Math.min(700, Math.round(delay * 1.4));
      const result = await fetch(`/api/render/${encodeURIComponent(current.id)}`);
      current = await result.json();
      if (!result.ok) throw new Error(current.error || "任务查询失败");
    }
    if (version !== revision) return null;
    if (current.status !== "done") throw new Error(current.message || "渲染失败");
    onProgress(100);
    return current;
  }

  function watchJob(job, version, onProgress) {
    if (job.status === "done") {
      onProgress(100);
      return Promise.resolve(job);
    }
    if (job.status !== "queued" && job.status !== "running") {
      return Promise.reject(new Error(job.message || "渲染失败"));
    }
    if (typeof EventSource === "undefined") {
      return pollJob(job, version, onProgress);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let latest = job;
      const es = new EventSource(`/api/render/${encodeURIComponent(job.id)}/events`);
      state.activeSources.add(es);
      const cleanup = () => {
        es.close();
        state.activeSources.delete(es);
      };
      es.onmessage = event => {
        if (settled) return;
        if (version !== revision) { settled = true; cleanup(); resolve(null); return; }
        try {
          latest = JSON.parse(event.data);
        } catch {
          return;
        }
        onProgress(Number(latest.progress) || 0);
        if (latest.status === "done") {
          settled = true;
          cleanup();
          onProgress(100);
          resolve(latest);
        } else if (latest.status !== "queued" && latest.status !== "running") {
          settled = true;
          cleanup();
          reject(new Error(latest.message || latest.error || "渲染失败"));
        }
      };
      es.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        if (version !== revision) return resolve(null);
        pollJob(latest, version, onProgress).then(resolve, reject);
      };
    });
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
      const ambienceStart = els.ambienceStart.valueAsNumber;
      const ambienceGain = Number(document.querySelector("#ambienceGain").value);
      if (ambient && (!Number.isFinite(ambienceStart) || !els.ambienceStart.checkValidity())) {
        throw new Error("请填写有效的环境声进入时间");
      }
      const gain = Number(document.querySelector("#musicGain").value);
      const duck = document.querySelector("#musicDuck").checked;
      const title = bridge.getProjectTitle();
      const assets = bridge.getAssets();
      const subtitles = els.subtitles.checked ? bridge.getSubtitles() : [];
      const edits = plans.map(plan => ({plan, edit: window.YH.director.arrange(
        plan.channel, clips, assets, subtitles, els.direct.checked)}));
      if (ambient && edits.some(({edit}) => ambienceStart >= edit.duration)) {
        throw new Error("环境声进入时间超出成片，请提前到最短版本结束前");
      }

      const byId = new Map(assets.map(asset => [asset.id, asset]));
      const needed = [...new Set(clips.flatMap(clip => clip.cutaway ? [clip.assetId, clip.cutaway.asset] : [clip.assetId]))];
      const uploadTasks = needed.map(assetId => {
        const asset = byId.get(assetId);
        if (!asset?.file) throw new Error("素材已失效，请重新导入视频后再渲染");
        return {kind: "video", assetId, file: asset.file, name: asset.name};
      });
      if (ambient) {
        const roomHash = await hashFile(ambient);
        uploadTasks.push({kind: "ambience", assetId: `room-${roomHash.slice(0, 12)}`, file: ambient, name: ambient.name});
      }
      if (!automatic && track) {
        const trackHash = await hashFile(track);
        uploadTasks.push({kind: "music", assetId: `music-${trackHash.slice(0, 12)}`, file: track, name: track.name});
      }
      if (automatic) {
        const bpms = [...new Set(edits.map(({edit}) => edit.bpm))];
        for (const bpm of bpms) {
          const backing = window.YH.director.score(bpm);
          uploadTasks.push({kind: "score", bpm, assetId: `score-${bpm}`, file: backing, name: backing.name});
        }
      }

      const uploadedResults = await runPool(uploadTasks, 3, async task => {
        const res = await upload(task.assetId, task.file, task.name);
        if (task.kind === "ambience" && !res.hasAudio) throw new Error("环境声文件没有音轨");
        if (task.kind === "music" && !res.hasAudio) throw new Error("配乐文件没有音轨");
        return {task, res};
      });
      if (version !== revision) return;

      const resolvedAssetIds = new Map();
      let ambienceAssetId = null;
      let trackAssetId = null;
      const scoreAssetIds = new Map();
      for (const {task, res} of uploadedResults) {
        if (task.kind === "video") resolvedAssetIds.set(task.assetId, res.assetId || task.assetId);
        else if (task.kind === "ambience") ambienceAssetId = res.assetId || task.assetId;
        else if (task.kind === "music") trackAssetId = res.assetId || task.assetId;
        else if (task.kind === "score") scoreAssetIds.set(task.bpm, res.assetId || task.assetId);
      }

      const ambience = ambienceAssetId ? {asset: ambienceAssetId, start: ambienceStart, gain: ambienceGain} : null;
      const basePayload = {
        session: state.session,
        ambience,
        soundBridge: document.querySelector("#soundBridge").checked,
        transition: document.querySelector("#chapterTransition").value,
        motionPush: document.querySelector("#motionPush").checked,
        watermark: els.watermark.value.trim(),
        cleanSpeech: document.querySelector("#speechClean").checked
      };

      const jobPayloads = edits.map(({plan, edit}) => {
        const name = batch ? `${plan.channel}-${plan.title || title}` : title;
        const musicId = automatic ? scoreAssetIds.get(edit.bpm) : trackAssetId;
        const music = musicId ? {asset: musicId, gain, duck} : null;
        const mappedClips = edit.clips.map(c => ({
          ...c,
          asset: resolvedAssetIds.get(c.asset) || c.asset,
          ...(c.cutaway ? {cutaway: {...c.cutaway, asset: resolvedAssetIds.get(c.cutaway.asset) || c.cutaway.asset}} : {})
        }));
        return {
          ...basePayload,
          music,
          clips: mappedClips,
          subtitles: edit.subtitles,
          ratio: plan.ratio,
          title: name,
          promotion: plan.enabled ? plan : null
        };
      });

      let completed = 0;
      if (batch && jobPayloads.length > 1) {
        const batchResponse = await fetch("/api/render/batch", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({session: state.session, jobs: jobPayloads})
        }).catch(() => null);
        if (batchResponse?.ok) {
          const data = await batchResponse.json();
          const jobs = data.jobs || [];
          const progresses = new Array(jobs.length).fill(0);
          const updateAggregate = () => {
            const avg = Math.round(progresses.reduce((a, b) => a + b, 0) / Math.max(1, progresses.length));
            els.progress.style.width = `${avg}%`;
            els.progressText.textContent = `并行渲染 ${jobs.length} 版 · ${avg}%`;
          };
          log(`并行提交 ${jobs.length} 个渠道渲染任务`);
          await Promise.all(jobs.map(async (job, idx) => {
            const jobPayload = jobPayloads[idx];
            try {
              const done = await watchJob(job, version, p => {
                progresses[idx] = p;
                updateAggregate();
              });
              if (!done || version !== revision) return;
              completed++;
              appendDoneRow(jobPayload, done);
            } catch (error) {
              log(`${jobPayload.title} 失败：${error.message}`);
            }
          }));
          if (version !== revision) return;
          els.progress.style.width = completed ? "100%" : "0%";
          els.progressText.textContent = `完成 ${completed}/${plans.length} 版`;
          toast(els.progressText.textContent);
          return;
        }
      }

      for (const jobPayload of jobPayloads) {
        if (version !== revision) return;
        try {
          await renderOne(jobPayload, version);
          if (version !== revision) return;
          completed++;
        } catch (error) {
          log(`${jobPayload.title} 失败：${error.message}`);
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

  async function renderOne(payload, version = revision) {
    log(`提交渲染：${payload.title} · ${payload.ratio} · ${payload.clips.length} 段`);
    const response = await fetch("/api/render", {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)
    });
    const job = await response.json();
    if (!response.ok) throw new Error(job.error || "任务创建失败");
    const done = await watchJob(job, version, p => {
      els.progress.style.width = `${p}%`;
      els.progressText.textContent = `${payload.title} · ${p}%`;
    });
    if (!done || version !== revision) return;
    els.progress.style.width = "100%";
    appendDoneRow(payload, done);
  }

  els.button.onclick = () => startRender(false);
  els.batch.onclick = () => startRender(true);
  document.addEventListener("yh:timeline-change", () => {
    const brand = window.YH?.brand?.brand;
    if (brand && els.watermark && !els.watermark.value) els.watermark.value = brand.slogan || brand.name || "";
  });
  updateMeta();
})();
