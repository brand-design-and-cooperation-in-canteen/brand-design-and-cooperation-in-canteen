(() => {
  const $ = (selector, parent = document) => parent.querySelector(selector);
  const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const uid = () => Math.random().toString(36).slice(2, 9);
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const esc = (value = "") => String(value).replace(/[&<>'"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[c]);
  const formatTime = seconds => {
    const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  };

  const initialBrief = {
    subject: "招牌盐帮菜与主理人的一天",
    platform: "抖音",
    duration: "30",
    style: "烟火纪实",
    ratio: "9:16",
    sellingPoint: "在传统盐帮菜上做当代表达；鲜辣但有层次；主理人坚持每日选鲜食材。",
    personality: "热情、真诚、有手艺人的坚持"
  };

  const state = {
    brief: { ...initialBrief },
    script: null,
    assets: [],
    timeline: [],
    suggestions: [],
    selectedClipId: null,
    history: [],
    draggedClipId: null,
    timelineZoom: 28,
    analysisRunning: false,
    semanticRunning: false,
    aiStatus: null,
    captionsEnabled: false,
    program: { playing: false, currentTime: 0, clipIndex: 0, raf: 0, switching: false }
  };

  const els = {
    briefForm: $("#briefForm"), scriptEmpty: $("#scriptEmpty"), scriptOutput: $("#scriptOutput"),
    scriptMeta: $("#scriptMeta"), fileInput: $("#fileInput"), assetGrid: $("#assetGrid"),
    assetCount: $("#assetCount"), dropZone: $("#dropZone"), previewVideo: $("#previewVideo"),
    previewPlaceholder: $("#previewPlaceholder"), previewStage: $("#previewStage"), previewCaption: $("#previewCaption"),
    videoTrack: $("#videoTrack"), captionTrack: $("#captionTrack"), timelineMeta: $("#timelineMeta"),
    clipInspector: $("#clipInspector"), suggestionList: $("#suggestionList"), toast: $("#toast"),
    saveState: $("#saveState"), analyzeAllBtn: $("#analyzeAllBtn"), analysisBadge: $("#analysisBadge"),
    analyzedCount: $("#analyzedCount"), usableDuration: $("#usableDuration"), averageScore: $("#averageScore"),
    coverageScore: $("#coverageScore"), analysisLog: $("#analysisLog"), programVideo: $("#programVideo"),
    programStage: $("#programStage"), programEmpty: $("#programEmpty"), programSubtitle: $("#programSubtitle"),
    programStatus: $("#programStatus"), programPlayBtn: $("#programPlayBtn"), programScrubber: $("#programScrubber"),
    programTime: $("#programTime"), programDuration: $("#programDuration"), playhead: $("#playhead"),
    semanticAllBtn: $("#semanticAllBtn"), apiState: $("#apiState"), apiDetail: $("#apiDetail")
  };

  let toastTimer;
  function toast(message) {
    els.toast.textContent = message;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2400);
  }

  function saveLocal() {
    els.saveState.textContent = "保存中…";
    localStorage.setItem("yanhu-project", JSON.stringify({ brief: state.brief, script: state.script }));
    setTimeout(() => { els.saveState.textContent = "已自动保存"; }, 350);
  }

  function remember() {
    state.history.push(JSON.stringify({ timeline: state.timeline, suggestions: state.suggestions }));
    if (state.history.length > 15) state.history.shift();
  }

  function getBrief() {
    return Object.fromEntries(new FormData(els.briefForm).entries());
  }

  const storyPatterns = {
    "烟火纪实": {
      hook: subject => `真正的鲜辣，不在滤镜里，在 ${subject} 出锅的那一秒。`,
      music: "川味打击乐 · 由慢到快",
      shots: ["清晨门头与备菜", "食材下锅特写", "锅气与颠勺动作", "主理人自然讲述", "摆盘及热气细节", "顾客夹菜与笑脸", "招牌菜定格与门店信息"]
    },
    "菜品冲击": {
      hook: subject => `别眨眼，${subject} 最香的三秒现在开始。`,
      music: "强鼓点 · 快切卡点",
      shots: ["成品极近景开场", "辣椒与食材快切", "下锅爆炒", "颠勺慢动作", "浇汁细节", "夹菜拉近", "菜名与到店引导"]
    },
    "人物故事": {
      hook: subject => `做 ${subject} 这件事，他认真了很多年。`,
      music: "温暖木吉他 · 环境原声",
      shots: ["人物准备工作的背影", "手部动作细节", "自然采访同期声", "与团队沟通", "烹饪过程", "人物与菜同框", "一句朴素的收尾"]
    },
    "精致东方": {
      hook: subject => `一味盐，一团火，慢慢成就 ${subject}。`,
      music: "新中式器乐 · 留白节奏",
      shots: ["器皿与食材静物", "手工处理细节", "火焰升腾", "慢动作烹饪", "东方构图摆盘", "空间与人物剪影", "品牌印章式收尾"]
    }
  };

  function generateScript(brief) {
    const pattern = storyPatterns[brief.style] || storyPatterns["烟火纪实"];
    const total = Number(brief.duration);
    const shotDuration = total / pattern.shots.length;
    const shots = pattern.shots.map((name, index) => ({
      id: uid(),
      index: index + 1,
      name,
      direction: index === 0 ? "近景开场，动作先于解释" : index === pattern.shots.length - 1 ? "画面停留 1 秒，保留品牌识别" : index % 2 ? "使用近景或特写，保留环境原声" : "中近景推进，切在动作节点",
      start: index * shotDuration,
      duration: shotDuration
    }));
    return {
      hook: pattern.hook(brief.subject),
      voiceover: `我们相信，好味道不必说得太玄。${brief.sellingPoint} 这就是 ${brief.subject} 背后的日常：${brief.personality}。来盐之晟，吃一口有来处、也有新意的盐帮味。`,
      music: pattern.music,
      shots,
      tags: [brief.platform, `${brief.duration} 秒`, brief.style, brief.ratio, "品牌一致性"]
    };
  }

  function renderScript() {
    if (!state.script) return;
    els.scriptEmpty.classList.add("hidden");
    els.scriptOutput.classList.remove("hidden");
    els.scriptMeta.textContent = `${state.brief.platform} · ${state.brief.duration} 秒 · ${state.brief.style}`;
    els.previewCaption.textContent = state.script.hook;
    els.scriptOutput.innerHTML = `
      <div class="script-lead"><small>前三秒钩子 / HOOK</small><q>${esc(state.script.hook)}</q></div>
      <p class="voiceover"><b>旁白建议：</b>${esc(state.script.voiceover)}</p>
      <div class="storyboard">${state.script.shots.map(shot => `
        <article class="shot"><span class="shot-no">${String(shot.index).padStart(2, "0")}</span><div><b>${esc(shot.name)}</b><p>${esc(shot.direction)}</p></div><time>${formatTime(shot.start)}–${formatTime(shot.start + shot.duration)}</time></article>
      `).join("")}</div>
      <div class="script-tags">${state.script.tags.map(tag => `<span>${esc(tag)}</span>`).join("")}<span>♫ ${esc(state.script.music)}</span></div>`;
  }

  els.briefForm.addEventListener("submit", event => {
    event.preventDefault();
    state.brief = getBrief();
    state.script = generateScript(state.brief);
    renderScript();
    updatePreviewRatio();
    saveLocal();
    toast("剧本与分镜已生成，可继续导入真实素材");
  });

  $("#copyScriptBtn").addEventListener("click", async () => {
    if (!state.script) return toast("请先生成剧本");
    const text = `${state.script.hook}\n\n${state.script.voiceover}\n\n${state.script.shots.map(s => `${s.index}. ${s.name}：${s.direction}`).join("\n")}`;
    try { await navigator.clipboard.writeText(text); toast("剧本已复制"); } catch { toast("浏览器未允许复制，请手动选择文本"); }
  });

  function updatePreviewRatio() {
    const ratio = state.brief.ratio;
    els.previewStage.className = "preview-stage " + (ratio === "16:9" ? "ratio-horizontal" : ratio === "1:1" ? "ratio-square" : "ratio-vertical");
    els.programStage.className = "program-stage " + (ratio === "16:9" ? "ratio-horizontal" : ratio === "1:1" ? "ratio-square" : "ratio-vertical");
  }

  function handleFiles(files) {
    const videos = [...files].filter(file => file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name));
    if (!videos.length) return toast("没有识别到可播放的视频文件");
    videos.forEach(file => {
      const asset = { id: uid(), name: file.name, size: file.size, file, url: URL.createObjectURL(file), duration: 0, type: file.type || "video", status: "pending", analysis: null, semanticStatus: "pending", semantic: null, thumbnail: "" };
      state.assets.push(asset);
      const probe = document.createElement("video");
      probe.preload = "metadata"; probe.muted = true; probe.src = asset.url;
      probe.onloadedmetadata = () => { asset.duration = Number.isFinite(probe.duration) ? probe.duration : 0; renderAssets(); updateAnalysisBoard(); };
    });
    renderAssets(); updateAnalysisBoard();
    previewAsset(state.assets[state.assets.length - videos.length].id);
    toast(`已导入 ${videos.length} 个本地视频，建议先进行内容分析`);
  }

  els.fileInput.addEventListener("change", event => { handleFiles(event.target.files); event.target.value = ""; });
  ["dragenter", "dragover"].forEach(type => els.dropZone.addEventListener(type, event => { event.preventDefault(); els.dropZone.classList.add("is-dragging"); }));
  ["dragleave", "drop"].forEach(type => els.dropZone.addEventListener(type, event => { event.preventDefault(); els.dropZone.classList.remove("is-dragging"); }));
  els.dropZone.addEventListener("drop", event => handleFiles(event.dataTransfer.files));

  function renderAssets() {
    els.assetCount.textContent = `${state.assets.length} 个视频`;
    els.dropZone.classList.toggle("hidden", state.assets.length > 0);
    els.assetGrid.innerHTML = state.assets.map(asset => `
      <article class="asset-card ${asset.status === "analyzing" ? "is-analyzing" : asset.status === "ready" ? "is-analyzed" : ""}" data-id="${asset.id}" tabindex="0">
        <div class="asset-thumb">${asset.thumbnail ? `<img src="${asset.thumbnail}" alt="素材代表帧" />` : `<video src="${asset.url}" muted preload="metadata"></video>`}<span class="asset-duration">${formatTime(asset.duration)}</span></div>
        <div class="asset-info"><b title="${esc(asset.name)}">${esc(asset.name)}</b><small>${asset.status === "analyzing" ? '<span class="analysis-spinner">正在抽帧分析…</span>' : `${(asset.size / 1024 / 1024).toFixed(1)} MB · ${asset.status === "ready" ? `质量 ${asset.analysis.score} 分` : "待分析"}`}</small>
        ${asset.analysis ? `<div class="asset-quality"><span>推荐度</span><div class="quality-bar"><i style="width:${asset.analysis.score}%"></i></div></div><div class="asset-tags">${asset.analysis.tags.map(tag => `<span>${esc(tag)}</span>`).join("")}${(asset.semantic?.tags || []).slice(0,4).map(tag => `<span class="semantic">${esc(tag)}</span>`).join("")}</div>` : ""}
        ${asset.semanticStatus === "analyzing" ? '<div class="semantic-summary">✦ AI 正在理解画面与语音…</div>' : asset.semantic ? `<div class="semantic-summary">✦ ${esc(asset.semantic.summary)}</div>` : ""}</div>
        <button class="asset-add" title="添加到时间线" aria-label="添加到时间线">＋</button>
      </article>`).join("");
    $$(".asset-card", els.assetGrid).forEach(card => {
      card.addEventListener("click", event => {
        if (event.target.closest(".asset-add")) addAssetToTimeline(card.dataset.id);
        else previewAsset(card.dataset.id);
      });
      card.addEventListener("keydown", event => { if (event.key === "Enter") previewAsset(card.dataset.id); });
    });
  }

  function previewAsset(id) {
    const asset = state.assets.find(item => item.id === id);
    if (!asset) return;
    els.previewVideo.src = asset.url;
    els.previewPlaceholder.classList.add("hidden");
    els.previewVideo.play().catch(() => {});
  }

  function addAssetToTimeline(assetId) {
    const asset = state.assets.find(item => item.id === assetId);
    if (!asset) return;
    remember();
    const best = asset.analysis?.segments?.[0];
    const maxDuration = Math.max(1, Math.min(asset.duration || 5, 6));
    state.timeline.push({ id: uid(), assetId, name: asset.name, start: best?.start ?? 0, end: best?.end ?? maxDuration, locked: false, reason: best ? "本地视觉分析推荐片段" : "人工添加" });
    renderTimeline(); resetProgram(false);
    toast("镜头已添加到时间线");
  }

  function seekVideo(video, time) {
    return new Promise((resolve, reject) => {
      const done = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error("无法读取视频帧")); };
      const cleanup = () => { video.removeEventListener("seeked", done); video.removeEventListener("error", fail); };
      video.addEventListener("seeked", done, { once: true }); video.addEventListener("error", fail, { once: true });
      video.currentTime = Math.min(Math.max(0, time), Math.max(0, video.duration - .05));
    });
  }

  function measureFrame(ctx, width, height, previous) {
    const data = ctx.getImageData(0, 0, width, height).data;
    let luminance = 0, saturation = 0, edges = 0, motion = 0;
    const gray = new Uint8Array(width * height);
    for (let p = 0, i = 0; p < data.length; p += 4, i++) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b), value = (r * .299 + g * .587 + b * .114);
      gray[i] = value; luminance += value; saturation += max ? (max - min) / max : 0;
      if (previous) motion += Math.abs(value - previous[i]);
    }
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x; edges += Math.abs(gray[i + 1] - gray[i - 1]) + Math.abs(gray[i + width] - gray[i - width]);
    }
    const count = width * height;
    return { brightness: luminance / count, saturation: saturation / count * 100, sharpness: edges / ((width - 2) * (height - 2) * 2), motion: previous ? motion / count : 0, gray };
  }

  async function analyzeAsset(asset) {
    if (asset.status === "ready") return asset.analysis;
    asset.status = "analyzing"; renderAssets(); updateAnalysisBoard(`${asset.name}：读取视频帧`);
    const video = document.createElement("video"); video.src = asset.url; video.muted = true; video.preload = "auto"; video.playsInline = true;
    await new Promise((resolve, reject) => { video.onloadedmetadata = resolve; video.onerror = () => reject(new Error("视频格式暂不受浏览器支持")); });
    asset.duration = Number.isFinite(video.duration) ? video.duration : asset.duration;
    const canvas = document.createElement("canvas"), width = 160, height = Math.max(90, Math.round(width * (video.videoHeight || 90) / (video.videoWidth || 160)));
    canvas.width = width; canvas.height = height; const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const sampleCount = clamp(Math.ceil(asset.duration / 3), 5, 12), samples = []; let previous = null;
    for (let i = 0; i < sampleCount; i++) {
      const time = asset.duration * ((i + .5) / sampleCount); await seekVideo(video, time); ctx.drawImage(video, 0, 0, width, height);
      const metric = measureFrame(ctx, width, height, previous); previous = metric.gray;
      const exposure = 100 - Math.min(100, Math.abs(metric.brightness - 128) / 1.1);
      const score = Math.round(clamp(exposure * .34 + metric.sharpness * 2.1 + Math.min(metric.saturation, 60) * .42 + Math.min(metric.motion, 32) * 1.05, 0, 100));
      samples.push({ time, brightness: metric.brightness, saturation: metric.saturation, sharpness: metric.sharpness, motion: metric.motion, score });
      if (i === Math.floor(sampleCount / 2)) asset.thumbnail = canvas.toDataURL("image/jpeg", .68);
      updateAnalysisBoard(`${asset.name}：分析第 ${i + 1}/${sampleCount} 帧`);
    }
    const avg = key => samples.reduce((sum, item) => sum + item[key], 0) / samples.length;
    const tags = [];
    if (avg("brightness") < 55) tags.push("暗场"); else if (avg("brightness") > 175) tags.push("明亮"); else tags.push("曝光正常");
    if (avg("saturation") > 38) tags.push("色彩丰富"); else tags.push("自然色彩");
    if (avg("motion") > 15) tags.push("高动态"); else if (avg("motion") < 5) tags.push("稳定镜头"); else tags.push("动作适中");
    if (avg("sharpness") > 13) tags.push("细节清晰");
    const ranked = [...samples].filter(item => item.brightness > 28 && item.brightness < 225).sort((a, b) => b.score - a.score);
    const segments = [];
    for (const point of ranked) {
      const length = point.motion > 16 ? 2.2 : 3.2, start = clamp(point.time - length / 2, 0, Math.max(0, asset.duration - length));
      if (!segments.some(item => Math.abs(item.start - start) < 1.2)) segments.push({ start, end: Math.min(asset.duration, start + length), score: point.score, motion: point.motion });
      if (segments.length >= 3) break;
    }
    asset.analysis = { score: Math.round(avg("score")), brightness: Math.round(avg("brightness")), sharpness: Math.round(avg("sharpness")), saturation: Math.round(avg("saturation")), motion: Math.round(avg("motion")), tags, samples: samples.map(({ gray, ...item }) => item), segments };
    asset.status = "ready"; renderAssets(); updateAnalysisBoard(`${asset.name}：分析完成，推荐 ${segments.length} 个片段`); return asset.analysis;
  }

  async function analyzeAll() {
    if (!state.assets.length) return toast("请先导入视频素材");
    if (state.analysisRunning) return;
    state.analysisRunning = true; els.analysisBadge.textContent = "分析中"; els.analysisBadge.className = "analysis-badge is-running"; els.analyzeAllBtn.disabled = true;
    for (const asset of state.assets) { try { await analyzeAsset(asset); } catch (error) { asset.status = "error"; updateAnalysisBoard(`${asset.name}：${error.message}`); } }
    state.analysisRunning = false; els.analyzeAllBtn.disabled = false; updateAnalysisBoard(); toast("本地视觉分析已完成");
  }

  function updateAnalysisBoard(message) {
    const ready = state.assets.filter(asset => asset.status === "ready" && asset.analysis);
    els.analyzedCount.textContent = ready.length; els.usableDuration.textContent = `${Math.round(ready.reduce((sum, asset) => sum + asset.analysis.segments.reduce((s, seg) => s + seg.end - seg.start, 0), 0))}s`;
    els.averageScore.textContent = ready.length ? Math.round(ready.reduce((sum, asset) => sum + asset.analysis.score, 0) / ready.length) : "—";
    els.coverageScore.textContent = state.script ? `${Math.min(100, Math.round(ready.length / state.script.shots.length * 100))}%` : "0%";
    if (!state.analysisRunning) { els.analysisBadge.textContent = ready.length === state.assets.length && ready.length ? "分析完成" : ready.length ? "部分完成" : "未分析"; els.analysisBadge.className = `analysis-badge ${ready.length ? "is-ready" : ""}`; }
    if (message) { const div = document.createElement("div"); div.innerHTML = `<i></i><span>${esc(message)}</span>`; els.analysisLog.prepend(div); while (els.analysisLog.children.length > 6) els.analysisLog.lastElementChild.remove(); }
  }

  els.analyzeAllBtn.addEventListener("click", analyzeAll);

  async function checkAiStatus() {
    try {
      const response = await fetch("/api/status");
      if (!response.ok) throw new Error();
      state.aiStatus = await response.json();
      els.apiState.textContent = state.aiStatus.aiConfigured ? (state.aiStatus.mockMode ? "AI 联调模式已连接" : "语义 AI 已连接") : "语义 AI 尚未配置";
      els.apiDetail.textContent = state.aiStatus.aiConfigured ? `${state.aiStatus.visionModel} · ${state.aiStatus.transcribeModel}` : "设置 OPENAI_API_KEY 后启用菜品、人物、动作和语音识别";
      els.semanticAllBtn.disabled = !state.aiStatus.aiConfigured;
      els.semanticAllBtn.title = state.aiStatus.aiConfigured ? "上传到本地后端进行语义分析" : "后端未配置 OPENAI_API_KEY";
    } catch {
      state.aiStatus = null; els.apiState.textContent = "当前为纯静态模式"; els.apiDetail.textContent = "请使用 start.ps1 启动后端后启用语义识别"; els.semanticAllBtn.disabled = true;
    }
  }

  async function semanticAnalyzeAsset(asset) {
    if (asset.semanticStatus === "ready") return asset.semantic;
    if (!asset.file) throw new Error("刷新页面后需重新导入本地素材");
    asset.semanticStatus = "analyzing"; renderAssets(); updateAnalysisBoard(`${asset.name}：AI 正在理解画面与语音`);
    const context = `${state.brief.subject}；风格：${state.brief.style}；卖点：${state.brief.sellingPoint}`;
    const response = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": asset.type || "application/octet-stream", "X-Filename": encodeURIComponent(asset.name), "X-Project-Context": encodeURIComponent(context) },
      body: asset.file,
    });
    let payload;
    try { payload = await response.json(); } catch { payload = {}; }
    if (!response.ok) throw new Error(payload.detail || `AI 服务错误 ${response.status}`);
    asset.semantic = { ...payload.semantic, transcript: payload.transcript, engine: payload.engine, models: payload.models };
    asset.semanticStatus = "ready";
    if (payload.duration) asset.duration = payload.duration;
    renderAssets(); updateAnalysisBoard(`${asset.name}：识别为“${asset.semantic.category || "视频素材"}”`); return asset.semantic;
  }

  async function semanticAnalyzeAll() {
    if (!state.assets.length) return toast("请先导入视频素材");
    if (!state.aiStatus?.aiConfigured) return toast("请先配置 AI API 并通过 start.ps1 启动服务");
    if (state.semanticRunning) return;
    state.semanticRunning = true; els.semanticAllBtn.disabled = true; els.semanticAllBtn.textContent = "AI 理解中…";
    for (const asset of state.assets) {
      try { await semanticAnalyzeAsset(asset); }
      catch (error) { asset.semanticStatus = "error"; updateAnalysisBoard(`${asset.name}：AI 分析失败 - ${error.message}`); }
    }
    state.semanticRunning = false; els.semanticAllBtn.disabled = false; els.semanticAllBtn.textContent = "✦ AI 理解"; renderAssets(); toast("素材语义识别完成，结果将参与自动剪辑");
  }

  els.semanticAllBtn.addEventListener("click", semanticAnalyzeAll);

  async function autoCut() {
    if (!state.assets.length) { document.querySelector("#material").scrollIntoView(); return toast("请先导入至少一个视频片段"); }
    if (!state.script) {
      state.brief = getBrief(); state.script = generateScript(state.brief); renderScript(); saveLocal(); updateAnalysisBoard();
    }
    if (state.assets.some(asset => asset.status !== "ready")) { toast("先进行本地内容分析，再生成合理选段"); await analyzeAll(); }
    remember(); stopProgram();
    const target = Number(state.brief.duration), style = state.brief.style;
    const candidates = state.assets.flatMap(asset => {
      const semanticMoments = asset.semantic?.moments || [];
      const local = (asset.analysis?.segments || []).map(segment => {
        const closest = semanticMoments.reduce((best, moment) => Math.abs(moment.time - (segment.start + segment.end) / 2) < Math.abs((best?.time ?? 1e9) - (segment.start + segment.end) / 2) ? moment : best, null);
        const semanticBoost = closest && Math.abs(closest.time - (segment.start + segment.end) / 2) < 3 ? Number(closest.importance || .5) * 25 : 0;
        const roleBoost = asset.semantic?.story_roles?.length ? 8 : 0;
        return { asset, ...segment, semanticLabel: closest?.label || "", editorial: segment.score + semanticBoost + roleBoost + (style === "菜品冲击" ? Math.min(segment.motion * 1.4, 25) : style === "精致东方" ? Math.max(0, 18 - segment.motion) : 8) };
      });
      semanticMoments.forEach(moment => {
        if (!local.some(item => Math.abs((item.start + item.end) / 2 - moment.time) < 1.2)) {
          const length = Number(moment.importance || .5) > .8 ? 2.4 : 3.1, start = clamp(Number(moment.time) - length / 2, 0, Math.max(0, asset.duration - length));
          local.push({ asset, start, end: Math.min(asset.duration, start + length), score: asset.analysis?.score || 60, motion: asset.analysis?.motion || 8, semanticLabel: moment.label || "AI 精彩时刻", editorial: (asset.analysis?.score || 60) + Number(moment.importance || .5) * 30 });
        }
      });
      return local;
    });
    if (!candidates.length) state.assets.forEach(asset => { if (asset.duration > .5) candidates.push({ asset, start: 0, end: Math.min(asset.duration, 3), score: asset.analysis?.score || 50, motion: asset.analysis?.motion || 0, editorial: asset.analysis?.score || 50 }); });
    candidates.sort((a, b) => b.editorial - a.editorial);
    const selected = [], usage = new Map(); let elapsed = 0;
    while (elapsed < target && selected.length < 24) {
      const available = candidates.filter(item => (usage.get(item.asset.id) || 0) < Math.max(1, Math.ceil(target / Math.max(state.assets.length, 1) / 4)) && !selected.includes(item));
      if (!available.length) break;
      const pick = available.sort((a, b) => (usage.get(a.asset.id) || 0) - (usage.get(b.asset.id) || 0) || b.editorial - a.editorial)[0];
      const duration = Math.min(pick.end - pick.start, target - elapsed);
      if (duration > .35) { selected.push(pick); usage.set(pick.asset.id, (usage.get(pick.asset.id) || 0) + 1); elapsed += duration; } else break;
    }
    if (style === "菜品冲击") selected.sort((a, b) => b.motion - a.motion); else if (style === "精致东方") selected.sort((a, b) => a.motion - b.motion); else selected.sort((a, b) => b.score - a.score);
    state.timeline = selected.map((pick, index) => ({ id: uid(), assetId: pick.asset.id, name: pick.asset.name, start: pick.start, end: Math.min(pick.end, pick.start + (index === 0 ? Math.min(1.8, pick.end - pick.start) : pick.end - pick.start)), locked: false, reason: pick.semanticLabel ? `AI：${pick.semanticLabel} · 质量 ${pick.score}` : `质量 ${pick.score} · ${pick.motion > 15 ? "动作高点" : "稳定画面"}` }));
    state.suggestions = [
      { id: uid(), type: "节奏", title: "压缩开场停顿", text: "前三秒建议使用动作最强的镜头，并将单镜头控制在 1.5 秒以内。", action: "speed-opening", status: "open" },
      { id: uid(), type: "品牌", title: "保留一处人物温度", text: "在连续菜品特写后加入主理人或厨师镜头，避免成片像普通菜品广告。", action: "lock-character", status: "open" },
      { id: uid(), type: "字幕", title: "生成重点字幕", text: `建议将“${state.script.hook}”作为开场字幕，品牌名在结尾停留。`, action: "captions", status: "open" }
    ];
    state.captionsEnabled = true; renderTimeline(); renderCaptions(); renderSuggestions(); resetProgram(true);
    toast(`已按内容质量生成 ${state.timeline.length} 个片段，可连续预览成片`);
  }

  $("#autoCutBtn").addEventListener("click", autoCut);
  $("#clearTimelineBtn").addEventListener("click", () => {
    if (!state.timeline.length) return;
    remember(); stopProgram(); state.timeline = []; state.suggestions = []; state.selectedClipId = null; renderTimeline(); renderSuggestions(); resetProgram(false); toast("时间线已清空，可撤销恢复");
  });

  function clipDuration(clip) { return Math.max(.1, clip.end - clip.start); }
  function totalDuration() { return state.timeline.reduce((sum, clip) => sum + clipDuration(clip), 0); }

  function renderTimeline() {
    const total = totalDuration();
    els.timelineMeta.textContent = `总时长 ${formatTime(total)} · ${state.timeline.length} 个片段`;
    if (!state.timeline.length) {
      els.videoTrack.innerHTML = '<div class="track-empty">分析素材后点击“根据内容智能成片”，或从素材库手动添加</div>';
      els.captionTrack.innerHTML = "<span>尚未生成字幕轨</span>";
      els.clipInspector.classList.add("hidden");
      updateProgramUI(); return;
    }
    els.videoTrack.innerHTML = state.timeline.map(clip => {
      const asset = state.assets.find(item => item.id === clip.assetId);
      const width = Math.max(54, clipDuration(clip) * state.timelineZoom);
      return `<div class="timeline-clip ${clip.locked ? "is-locked" : ""} ${state.selectedClipId === clip.id ? "is-selected" : ""} ${state.program.clipIndex === state.timeline.indexOf(clip) && state.program.playing ? "is-playing" : ""}" style="width:${width}px" draggable="true" data-id="${clip.id}">
        ${asset?.thumbnail ? `<img src="${asset.thumbnail}" alt="" />` : ""}<div><b>${esc(clip.name)}</b><small>${clip.start.toFixed(1)}s – ${clip.end.toFixed(1)}s · ${esc(clip.reason || "人工片段")}</small></div></div>`;
    }).join("");
    $$(".timeline-clip", els.videoTrack).forEach(node => {
      node.addEventListener("click", () => { state.selectedClipId = node.dataset.id; const index = state.timeline.findIndex(c => c.id === node.dataset.id); seekProgram(globalStartOf(index), false); renderTimeline(); });
      node.addEventListener("dragstart", () => { state.draggedClipId = node.dataset.id; });
      node.addEventListener("dragover", event => event.preventDefault());
      node.addEventListener("drop", event => {
        event.preventDefault();
        if (!state.draggedClipId || state.draggedClipId === node.dataset.id) return;
        remember();
        const from = state.timeline.findIndex(c => c.id === state.draggedClipId), to = state.timeline.findIndex(c => c.id === node.dataset.id);
        const [moved] = state.timeline.splice(from, 1); state.timeline.splice(to, 0, moved); renderTimeline(); resetProgram(false);
      });
    });
    const playhead = document.createElement("div"); playhead.id = "playhead"; playhead.className = "playhead"; els.videoTrack.appendChild(playhead);
    renderInspector(); updateProgramUI();
  }

  function renderInspector() {
    const clip = state.timeline.find(item => item.id === state.selectedClipId);
    if (!clip) { els.clipInspector.classList.add("hidden"); return; }
    const asset = state.assets.find(item => item.id === clip.assetId);
    els.clipInspector.classList.remove("hidden");
    els.clipInspector.innerHTML = `<b>${esc(clip.name)}</b>
      <label>入点 <input id="trimStart" type="number" min="0" max="${asset?.duration || 999}" step="0.1" value="${clip.start.toFixed(1)}" /></label>
      <label>出点 <input id="trimEnd" type="number" min="0.1" max="${asset?.duration || 999}" step="0.1" value="${clip.end.toFixed(1)}" /></label>
      <span>${esc(clip.reason || "人工选段")}</span><button id="previewClip">在成片中预览</button><button id="lockClip">${clip.locked ? "解除锁定" : "锁定片段"}</button><button id="deleteClip" class="danger">删除</button>`;
    $("#trimStart").addEventListener("change", event => { remember(); clip.start = clamp(Number(event.target.value), 0, clip.end - .1); renderTimeline(); resetProgram(false); });
    $("#trimEnd").addEventListener("change", event => { remember(); clip.end = clamp(Number(event.target.value), clip.start + .1, asset?.duration || 999); renderTimeline(); resetProgram(false); });
    $("#previewClip").addEventListener("click", () => { const index = state.timeline.findIndex(item => item.id === clip.id); seekProgram(globalStartOf(index), true); });
    $("#lockClip").addEventListener("click", () => { clip.locked = !clip.locked; renderTimeline(); toast(clip.locked ? "片段已锁定，AI 不会修改" : "已解除锁定"); });
    $("#deleteClip").addEventListener("click", () => deleteSelected());
  }

  function renderCaptions() {
    if (!state.script || !state.timeline.length) return;
    state.captionsEnabled = true;
    const captions = [state.script.hook, "一味盐，一团火", "盐之晟 · 有烟火气的盐帮味"];
    els.captionTrack.innerHTML = captions.map(text => `<div class="caption-segment">${esc(text)}</div>`).join("");
  }

  function globalStartOf(index) {
    return state.timeline.slice(0, Math.max(0, index)).reduce((sum, clip) => sum + clipDuration(clip), 0);
  }

  function locateGlobal(time) {
    if (!state.timeline.length) return null;
    const safe = clamp(time, 0, Math.max(0, totalDuration() - .001)); let cursor = 0;
    for (let index = 0; index < state.timeline.length; index++) {
      const duration = clipDuration(state.timeline[index]);
      if (safe < cursor + duration || index === state.timeline.length - 1) return { index, offset: safe - cursor, globalStart: cursor };
      cursor += duration;
    }
    return null;
  }

  async function loadProgramClip(index, offset = 0, autoplay = false) {
    const clip = state.timeline[index], asset = clip && state.assets.find(item => item.id === clip.assetId);
    if (!clip || !asset) return;
    state.program.switching = true; state.program.clipIndex = index;
    const target = clamp(clip.start + offset, clip.start, clip.end - .01);
    if (els.programVideo.src !== asset.url) {
      els.programVideo.src = asset.url;
      await new Promise(resolve => { if (els.programVideo.readyState >= 1) resolve(); else els.programVideo.addEventListener("loadedmetadata", resolve, { once: true }); });
    }
    try { els.programVideo.currentTime = target; } catch {}
    state.program.currentTime = globalStartOf(index) + Math.max(0, target - clip.start);
    state.program.switching = false; els.programEmpty.classList.add("hidden");
    if (autoplay) { try { await els.programVideo.play(); state.program.playing = true; } catch { state.program.playing = false; } }
    else { els.programVideo.pause(); state.program.playing = false; }
    updateProgramUI(); renderTimeline();
  }

  function seekProgram(time, autoplay = state.program.playing) {
    const location = locateGlobal(time); if (!location) return;
    loadProgramClip(location.index, location.offset, autoplay);
  }

  function stopProgram() {
    els.programVideo.pause(); state.program.playing = false; cancelAnimationFrame(state.program.raf); updateProgramUI();
  }

  function resetProgram(loadFirst = true) {
    stopProgram(); state.program.currentTime = 0; state.program.clipIndex = 0;
    if (loadFirst && state.timeline.length) loadProgramClip(0, 0, false);
    else { els.programVideo.removeAttribute("src"); els.programVideo.load(); els.programEmpty.classList.remove("hidden"); updateProgramUI(); }
  }

  function currentSubtitle(time) {
    if (!state.captionsEnabled || !state.script || !state.timeline.length) return "";
    const location = locateGlobal(time), clip = location && state.timeline[location.index], asset = clip && state.assets.find(item => item.id === clip.assetId);
    if (asset?.semantic?.transcript?.segments?.length) {
      const sourceTime = clip.start + location.offset, segment = asset.semantic.transcript.segments.find(item => sourceTime >= Number(item.start) && sourceTime <= Number(item.end));
      if (segment?.text) return segment.text;
    }
    const ratio = time / Math.max(totalDuration(), 1);
    return ratio < .28 ? state.script.hook : ratio < .76 ? "一味盐，一团火，做一道有来处的盐帮味" : "盐之晟 · 有烟火气的盐帮味";
  }

  function updateProgramUI() {
    const total = totalDuration(), current = clamp(state.program.currentTime, 0, total || 0);
    els.programTime.textContent = `${formatTime(current)}.${Math.floor(current % 1 * 10)}`;
    els.programDuration.textContent = `${formatTime(total)}.${Math.floor(total % 1 * 10)}`;
    els.programScrubber.max = Math.max(total, .01); els.programScrubber.value = current;
    els.programPlayBtn.textContent = state.program.playing ? "Ⅱ" : "▶";
    els.programStatus.textContent = state.timeline.length ? `${state.program.clipIndex + 1}/${state.timeline.length} · ${state.program.playing ? "正在播放" : "已暂停"}` : "等待生成时间线";
    const subtitle = currentSubtitle(current); els.programSubtitle.textContent = subtitle; els.programSubtitle.classList.toggle("hidden", !subtitle);
    const head = $("#playhead"); if (head && state.timeline.length) head.style.left = `${12 + current * state.timelineZoom + state.program.clipIndex * 3}px`;
  }

  els.programVideo.addEventListener("play", () => { state.program.playing = true; updateProgramUI(); });
  els.programVideo.addEventListener("pause", () => { if (!state.program.switching) { state.program.playing = false; updateProgramUI(); } });
  els.programVideo.addEventListener("timeupdate", () => {
    const clip = state.timeline[state.program.clipIndex]; if (!clip || state.program.switching) return;
    state.program.currentTime = globalStartOf(state.program.clipIndex) + clamp(els.programVideo.currentTime - clip.start, 0, clipDuration(clip)); updateProgramUI();
    if (state.program.playing && els.programVideo.currentTime >= clip.end - .055) {
      if (state.program.clipIndex < state.timeline.length - 1) loadProgramClip(state.program.clipIndex + 1, 0, true);
      else { stopProgram(); state.program.currentTime = totalDuration(); updateProgramUI(); }
    }
  });
  els.programVideo.addEventListener("ended", () => { if (state.program.clipIndex < state.timeline.length - 1) loadProgramClip(state.program.clipIndex + 1, 0, true); });
  els.programPlayBtn.addEventListener("click", () => {
    if (!state.timeline.length) return toast("请先生成或添加时间线片段");
    if (state.program.currentTime >= totalDuration() - .05) return seekProgram(0, true);
    if (state.program.playing) stopProgram(); else if (!els.programVideo.src) loadProgramClip(state.program.clipIndex, 0, true); else els.programVideo.play().catch(() => toast("浏览器阻止了自动播放，请再次点击"));
  });
  els.programScrubber.addEventListener("input", event => seekProgram(Number(event.target.value), false));
  $("#prevClipBtn").addEventListener("click", () => seekProgram(globalStartOf(Math.max(0, state.program.clipIndex - 1)), state.program.playing));
  $("#nextClipBtn").addEventListener("click", () => seekProgram(globalStartOf(Math.min(state.timeline.length - 1, state.program.clipIndex + 1)), state.program.playing));
  $("#muteBtn").addEventListener("click", event => { els.programVideo.muted = !els.programVideo.muted; event.currentTarget.textContent = els.programVideo.muted ? "静" : "音"; });
  $("#fullscreenBtn").addEventListener("click", () => els.programStage.requestFullscreen?.());

  function deleteSelected() {
    const id = state.selectedClipId; if (!id) return toast("请先选择一个时间线片段");
    remember(); stopProgram(); state.timeline = state.timeline.filter(item => item.id !== id); state.selectedClipId = null; renderTimeline(); resetProgram(state.timeline.length > 0);
  }

  function duplicateSelected() {
    const index = state.timeline.findIndex(item => item.id === state.selectedClipId); if (index < 0) return toast("请先选择片段");
    remember(); const copy = { ...state.timeline[index], id: uid(), locked: false, reason: "复制片段" }; state.timeline.splice(index + 1, 0, copy); state.selectedClipId = copy.id; renderTimeline(); resetProgram(true); toast("片段已复制");
  }

  function splitAtPlayhead() {
    const location = locateGlobal(state.program.currentTime); if (!location) return toast("时间线上没有可分割片段");
    const clip = state.timeline[location.index], cut = clip.start + location.offset;
    if (cut - clip.start < .2 || clip.end - cut < .2) return toast("播放头距离片段边缘太近");
    remember(); const right = { ...clip, id: uid(), start: cut, reason: "播放头分割" }; clip.end = cut; state.timeline.splice(location.index + 1, 0, right); state.selectedClipId = right.id; renderTimeline(); resetProgram(true); toast("已在播放头处分割片段");
  }

  $("#deleteSelectedBtn").addEventListener("click", deleteSelected); $("#duplicateBtn").addEventListener("click", duplicateSelected); $("#splitBtn").addEventListener("click", splitAtPlayhead);
  $("#undoBtn").addEventListener("click", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true })));
  $("#timelineZoom").addEventListener("input", event => { state.timelineZoom = Number(event.target.value); renderTimeline(); });

  function renderSuggestions() {
    if (!state.suggestions.length) {
      els.suggestionList.innerHTML = '<div class="assistant-intro"><b>我会在这里解释每次建议。</b><p>先导入素材并生成粗剪，我会根据剧本和时间线给出可执行的修改建议。</p></div>';
      return;
    }
    els.suggestionList.innerHTML = state.suggestions.map(s => `<article class="suggestion-card ${s.status !== "open" ? "is-resolved" : ""}" data-id="${s.id}">
      <span class="tag">${esc(s.type)}建议${s.status === "accepted" ? " · 已采纳" : s.status === "rejected" ? " · 已忽略" : ""}</span><h4>${esc(s.title)}</h4><p>${esc(s.text)}</p>
      <div class="suggestion-actions"><button class="reject">忽略</button><button class="accept">采纳建议</button></div></article>`).join("");
    $$(".suggestion-card", els.suggestionList).forEach(card => {
      $(".reject", card)?.addEventListener("click", () => resolveSuggestion(card.dataset.id, false));
      $(".accept", card)?.addEventListener("click", () => resolveSuggestion(card.dataset.id, true));
    });
  }

  function resolveSuggestion(id, accept) {
    const suggestion = state.suggestions.find(item => item.id === id);
    if (!suggestion) return;
    remember(); suggestion.status = accept ? "accepted" : "rejected";
    if (accept) {
      if (suggestion.action === "speed-opening") {
        let used = 0;
        state.timeline.forEach(clip => { if (!clip.locked && used < 3 && clipDuration(clip) > 1.5) clip.end = clip.start + 1.5; used += clipDuration(clip); });
      }
      if (suggestion.action === "lock-character" && state.timeline.length) state.timeline[Math.floor(state.timeline.length / 2)].locked = true;
      if (suggestion.action === "captions") renderCaptions();
      if (suggestion.action === "faster") state.timeline.forEach(clip => { if (!clip.locked && clipDuration(clip) > 3) clip.end = clip.start + clipDuration(clip) * .8; });
      if (suggestion.action === "keep") { const clip = state.timeline.find(c => c.id === state.selectedClipId) || state.timeline[0]; if (clip) clip.locked = true; }
      if (suggestion.action === "warmth") { const clip = state.timeline[Math.floor(state.timeline.length / 2)]; if (clip) clip.locked = true; }
      toast("建议已应用，可继续人工调整");
    } else toast("已保留当前剪辑方案");
    renderTimeline(); renderSuggestions();
  }

  $("#commandForm").addEventListener("submit", event => {
    event.preventDefault();
    const input = $("#commandInput"), text = input.value.trim();
    if (!text) return;
    if (!state.timeline.length) return toast("请先生成一版粗剪");
    let suggestion;
    if (/快|紧凑|节奏/.test(text)) suggestion = { type: "指令", title: "整体加快节奏", text: "将未锁定且超过 3 秒的片段缩短约 20%，保留动作完成点。", action: "faster" };
    else if (/保留|锁定/.test(text)) suggestion = { type: "指令", title: "保护关键镜头", text: "锁定当前选中的片段；如果尚未选择，则锁定第一个片段。", action: "keep" };
    else if (/烟火|真实|生活/.test(text)) suggestion = { type: "指令", title: "增强烟火气", text: "建议保留更多同期声，并减少连续特效转场；基础版将锁定中段现场镜头。", action: "warmth" };
    else suggestion = { type: "指令", title: "已理解你的修改意图", text: `“${text}”已转化为剪辑建议。基础版暂不会直接执行未识别操作，请审核后手动调整。`, action: "note" };
    suggestion.id = uid(); suggestion.status = "open"; state.suggestions.unshift(suggestion); input.value = ""; renderSuggestions();
  });

  $("#exportBtn").addEventListener("click", () => {
    const exportData = {
      version: "0.2.0", exportedAt: new Date().toISOString(), engine: "local-vision-editor",
      brief: state.brief, script: state.script,
      assets: state.assets.map(({ id, name, size, duration, type, status, analysis, semanticStatus, semantic }) => ({ id, name, size, duration, type, status, analysis, semanticStatus, semantic })),
      editDecisionList: state.timeline.map((clip, order) => ({ order, ...clip, duration: clipDuration(clip) })),
      suggestions: state.suggestions
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `盐火剪辑项目-${new Date().toISOString().slice(0,10)}.json`; link.click(); URL.revokeObjectURL(link.href); toast("项目 JSON 已导出");
  });

  $("#newProjectBtn").addEventListener("click", () => {
    if (!confirm("确定新建项目？当前素材与时间线会被清空。")) return;
    state.assets.forEach(asset => URL.revokeObjectURL(asset.url));
    stopProgram(); Object.assign(state, { brief: { ...initialBrief }, script: null, assets: [], timeline: [], suggestions: [], selectedClipId: null, history: [], analysisRunning: false, captionsEnabled: false, program: { playing: false, currentTime: 0, clipIndex: 0, raf: 0, switching: false } });
    Object.entries(initialBrief).forEach(([key, value]) => { els.briefForm.elements[key].value = value; });
    els.scriptEmpty.classList.remove("hidden"); els.scriptOutput.classList.add("hidden"); els.scriptMeta.textContent = "等待生成";
    renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false); localStorage.removeItem("yanhu-project"); toast("已创建空白项目");
  });

  $$(".step").forEach(step => step.addEventListener("click", () => document.querySelector(`#${step.dataset.target}`).scrollIntoView()));
  const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { $$(".step").forEach(s => s.classList.toggle("is-active", s.dataset.target === entry.target.id)); } }), { rootMargin: "-25% 0px -65%", threshold: 0 });
  $$(".workspace-section").forEach(section => observer.observe(section));

  document.addEventListener("keydown", event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && state.history.length) {
      event.preventDefault(); const previous = JSON.parse(state.history.pop()); state.timeline = previous.timeline; state.suggestions = previous.suggestions; renderTimeline(); renderSuggestions(); resetProgram(state.timeline.length > 0); toast("已撤销上一步操作");
    }
    if (event.code === "Space" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { event.preventDefault(); els.programPlayBtn.click(); }
    if ((event.key === "Delete" || event.key === "Backspace") && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) deleteSelected();
  });

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem("yanhu-project"));
      if (saved?.brief) { state.brief = saved.brief; Object.entries(saved.brief).forEach(([key, value]) => { if (els.briefForm.elements[key]) els.briefForm.elements[key].value = value; }); }
      if (saved?.script) { state.script = saved.script; renderScript(); }
    } catch {}
    updatePreviewRatio(); renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false); checkAiStatus();
  }
  restore();
})();
