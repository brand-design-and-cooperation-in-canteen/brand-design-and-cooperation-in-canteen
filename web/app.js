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
    sellingPoint: "展示备菜、下锅和装盘三个环节。",
    personality: "热情、真诚、有手艺人的坚持"
  };

  const state = {
    brief: { ...initialBrief },
    script: null,
    assets: [],
    timeline: [],
    suggestions: [],
    selectedClipId: null,
    history: [], redo: [],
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

  function editSnapshot() {
    return JSON.stringify({timeline: state.timeline, suggestions: state.suggestions,
      selectedClipId: state.selectedClipId, captionsEnabled: state.captionsEnabled});
  }
  function remember() {
    state.history.push(editSnapshot());
    if (state.history.length > 15) state.history.shift();
    state.redo.length = 0;
  }
  function restoreEdit(redo) {
    const from = redo ? state.redo : state.history;
    const to = redo ? state.history : state.redo;
    if (!from.length) return;
    to.push(editSnapshot());
    Object.assign(state, JSON.parse(from.pop()));
    renderTimeline(); renderSuggestions(); resetProgram(state.timeline.length > 0);
    toast(redo ? "已重做" : "已撤销");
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
      hook: subject => `今天开锅了，慢慢成就 ${subject}。`,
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
      voiceover: `我们相信，好味道不必说得太玄。${brief.sellingPoint} 这就是 ${brief.subject} 背后的日常：${brief.personality}。来示例餐馆，吃一口有来处、也有新意的盐帮味。`,
      music: pattern.music,
      shots,
      tags: [brief.platform, `${brief.duration} 秒`, brief.style, brief.ratio, "品牌一致性"]
    };
  }

  function renderScript() {
    if (!state.script) return;
    els.scriptEmpty.classList.add("hidden");
    els.scriptOutput.classList.remove("hidden");
    const engineLabel = state.script.engine ? ` · ${state.script.engine}` : "";
    els.scriptMeta.textContent = `${state.brief.platform} · ${state.brief.duration} 秒 · ${state.brief.style}${engineLabel}`;
    els.previewCaption.textContent = state.script.hook;
    const compliance = state.script.compliance;
    els.scriptOutput.innerHTML = `
      <div class="script-lead"><small>前三秒钩子 / HOOK</small><q>${esc(state.script.hook)}</q></div>
      <p class="voiceover"><b>旁白建议：</b>${esc(state.script.voiceover)}</p>
      ${compliance && !compliance.passed ? `<p class="script-warning">⚠ 合规提示：文案含极限词「${esc(compliance.hits.join("、"))}」，建议替换为可验证的具体描述。</p>` : ""}
      <div class="storyboard">${state.script.shots.map(shot => `
        <article class="shot">
          <span class="shot-no">${String(shot.index).padStart(2, "0")}</span>
          <div>
            <b>${esc(shot.name)}</b>
            <p>${esc(shot.direction)}</p>
            ${shot.camera || shot.light ? `<p class="shot-tech"><span>${esc(shot.camera || "")}</span><span>${esc(shot.light || "")}</span><span>${esc(shot.sound || "")}</span></p>` : ""}
            ${shot.prompt ? `<details class="shot-prompt"><summary>AI 分镜提示词</summary><p>${esc(shot.prompt)}</p>${shot.negative ? `<small>负面词：${esc(shot.negative)}</small>` : ""}</details>` : ""}
          </div>
          <time>${formatTime(shot.start)}–${formatTime(shot.start + shot.duration)}</time>
        </article>
      `).join("")}</div>
      <div class="script-tags">${(state.script.tags || []).map(tag => `<span>${esc(tag)}</span>`).join("")}<span>♫ ${esc(state.script.music)}</span></div>
      <div class="script-actions">
        <button type="button" id="copyPromptsBtn" class="icon-button">复制全部分镜提示词</button>
        ${(state.script.checklist || []).length ? `<button type="button" id="toggleChecklistBtn" class="icon-button">查看拍摄清单</button>` : ""}
      </div>
      <div id="scriptChecklist" class="script-checklist hidden">
        ${(state.script.checklist || []).map(item => `<div><b>${esc(item.item)}</b><span>${esc(item.detail)}</span></div>`).join("")}
      </div>
      ${(state.script.publishing?.titles || []).length ? `<div class="script-publish">
        <b>发布建议</b>
        <div class="publish-titles">${state.script.publishing.titles.map(title => `<span>${esc(title)}</span>`).join("")}</div>
        <p>${esc(state.script.publishing.platformNote || "")}</p>
        <div class="script-tags">${(state.script.publishing.hashtags || []).map(tag => `<span>${esc(tag)}</span>`).join("")}</div>
      </div>` : ""}`;

    $("#copyPromptsBtn")?.addEventListener("click", async () => {
      const text = state.script.shots.map(shot => `【${shot.index}. ${shot.name}｜${shot.duration}s】\n${shot.prompt || shot.direction}`).join("\n\n");
      try { await navigator.clipboard.writeText(text); toast("全部分镜提示词已复制，可粘贴到视频生成工具"); }
      catch { toast("浏览器未允许复制，请手动选择"); }
    });
    $("#toggleChecklistBtn")?.addEventListener("click", () => $("#scriptChecklist").classList.toggle("hidden"));
  }

  async function buildScript(brief) {
    const local = generateScript(brief);
    const ctx = window.YH?.brand?.snapshot?.() || { brand: {}, store: {} };
    try {
      const response = await fetch("/api/script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brief, brand: ctx.brand, store: ctx.store })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "剧本生成失败");
      return {
        ...local,
        ...data,
        shots: data.shots && data.shots.length ? data.shots : local.shots,
        tags: data.tags && data.tags.length ? data.tags : local.tags,
        engineLabel: data.engine === "remote" ? "大模型" : data.engine === "mock" ? "联调模式" : "本地内容引擎"
      };
    } catch (error) {
      if (state.aiStatus?.apiOnly || location.protocol !== "file:" && !state.aiStatus) throw error;
      return { ...local, engineLabel: "本地模板（服务未连接）" };
    }
  }

  els.briefForm.addEventListener("submit", async event => {
    event.preventDefault();
    state.brief = getBrief();
    const submitBtn = $(".generate", els.briefForm);
    if (submitBtn) { submitBtn.disabled = true; submitBtn.dataset.label = submitBtn.textContent; submitBtn.textContent = "生成中…"; }
    try {
      state.script = await buildScript(state.brief);
      renderScript();
      $("#renderRatio").value = state.brief.ratio;
      updatePreviewRatio();
      saveLocal();
      if (state.timeline.length) { renderCaptions(); resetProgram(false); }
      notifyTimeline();
      toast(`剧本与 ${state.script.shots.length} 个分镜已生成（${state.script.engineLabel || "本地"}）`);
    } catch (error) {
      toast(error.message);
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = submitBtn.dataset.label || "✦ 生成剧本与分镜"; }
    }
  });

  $("#copyScriptBtn").addEventListener("click", async () => {
    if (!state.script) return toast("请先生成剧本");
    const text = `${state.script.hook}\n\n${state.script.voiceover}\n\n${state.script.shots.map(s => `${s.index}. ${s.name}：${s.direction}`).join("\n")}`;
    try { await navigator.clipboard.writeText(text); toast("剧本已复制"); } catch { toast("浏览器未允许复制，请手动选择文本"); }
  });

  function updatePreviewRatio() {
    const ratio = state.brief.ratio;
    els.previewStage.className = "preview-stage " + (ratio === "16:9" ? "ratio-horizontal" : ratio === "1:1" ? "ratio-square" : "ratio-vertical");
    const output = $("#renderRatio").value;
    els.programStage.className = "program-stage " + (output === "16:9" ? "ratio-horizontal" : output === "1:1" ? "ratio-square" : "ratio-vertical");
    els.programStage.style.aspectRatio = output.replace(":", "/");
  }

  $("#renderRatio").addEventListener("change", updatePreviewRatio);

  function handleFiles(files, recordedDuration = 0) {
    const videos = [...files].filter(file => file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name));
    if (videos.some(file => file.size > 200 * 1024 * 1024)) return toast("单个视频上限为 200 MiB，请拆分后导入");
    if (!videos.length) return toast("没有识别到可播放的视频文件");
    videos.forEach(file => {
      const asset = { id: uid(), name: file.name, size: file.size, file, url: URL.createObjectURL(file), duration: 0, type: file.type || "video", status: "pending", analysis: null, semanticStatus: "pending", semantic: null, thumbnail: "" };
      state.assets.push(asset);
      const probe = document.createElement("video");
      probe.preload = "metadata"; probe.muted = true; probe.src = asset.url;
      probe.onloadedmetadata = () => { asset.duration = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : recordedDuration; renderAssets(); updateAnalysisBoard(); };
    });
    renderAssets(); updateAnalysisBoard();
    previewAsset(state.assets[state.assets.length - videos.length].id);
    toast(`已导入 ${videos.length} 个本地视频，建议先进行内容分析`);
  }

  els.fileInput.addEventListener("change", event => { handleFiles(event.target.files); event.target.value = ""; });
  document.addEventListener("yh:recording", event => handleFiles([event.detail.file], event.detail.duration));
  ["dragenter", "dragover"].forEach(type => els.dropZone.addEventListener(type, event => { event.preventDefault(); els.dropZone.classList.add("is-dragging"); }));
  ["dragleave", "drop"].forEach(type => els.dropZone.addEventListener(type, event => { event.preventDefault(); els.dropZone.classList.remove("is-dragging"); }));
  els.dropZone.addEventListener("drop", event => handleFiles(event.dataTransfer.files));

  function renderAssets() {
    refreshSpeechAssets();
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

  let speechBusy = false;
  const cuesPerPage = 25;
  let cuePage = 0;
  let displayedTranscript;
  let auditionEnd = null;
  function selectedSpeechAsset() {
    return state.assets.find(asset => asset.id === $("#speechAsset").value);
  }

  function refreshSpeechAssets() {
    const select = $("#speechAsset");
    const previous = select.value;
    select.replaceChildren(...state.assets.map(asset => new Option(asset.name, asset.id)));
    if (state.assets.some(asset => asset.id === previous)) select.value = previous;
    showSpeechLines();
  }

  function showSpeechLines() {
    const asset = selectedSpeechAsset();
    const transcript = asset?.offlineTranscript;
    $("#importSrt").disabled = speechBusy || !asset?.duration;
    updateCaptionExports();
    $("#reviewSpeech").disabled = !asset?.duration || !transcript?.segments?.length || speechBusy;
    $("#cutReview").replaceChildren();
    $("#speechSrt").disabled = !transcript?.segments?.some(cue => cue.text.trim());
    $("#speechRun").disabled = speechBusy || !asset || !$("#speechModel").value;
    $("#speechStatus").textContent = speechBusy ? "正在本机识别…" : !asset ? "请先导入视频" :
      asset.speechError || (transcript ? transcript.model + " · " + transcript.segments.length + " 段原声" :
      $("#speechModel").value ? "选择转写方式，识别这段素材的原声" : "请在 .env 中配置字幕 API，重启后识别");
    if (displayedTranscript !== transcript) {
      displayedTranscript = transcript;
      cuePage = 0;
      $("#cueSearch").value = "";
    }
    renderCuePage();
  }

  function renderCuePage() {
    const asset = selectedSpeechAsset();
    const transcript = asset?.offlineTranscript;
    const segments = transcript?.segments || [];
    const query = $("#cueSearch").value.trim().toLowerCase();
    const matches = query ? segments.filter(cue => cue.text.toLowerCase().includes(query)) : segments;
    cuePage = clamp(cuePage, 0, Math.max(0, Math.ceil(matches.length / cuesPerPage) - 1));
    const first = cuePage * cuesPerPage;
    const end = Math.min(first + cuesPerPage, matches.length);
    $("#cueTools").classList.toggle("hidden", !segments.length);
    $("#prevCues").disabled = !cuePage;
    $("#nextCues").disabled = end >= matches.length;
    $("#cueRange").textContent = matches.length ? `${first + 1}–${end} / ${matches.length} 句` : "没有匹配的字幕";
    const lines = $("#speechLines");
    lines.replaceChildren();
    for (const segment of matches.slice(first, end)) {
      const row = document.createElement("div");
      row.className = "speech-row";
      const time = document.createElement("small");
      time.textContent = segment.start.toFixed(1) + "–" + segment.end.toFixed(1) + " 秒";
      const input = document.createElement("textarea");
      input.rows = segment.text.includes("\n") ? 2 : 1;
      input.setAttribute("aria-label", "修改字幕 " + time.textContent);
      input.value = segment.text;
      input.oninput = () => {
        segment.text = input.value;
        $("#cutReview").replaceChildren();
        $("#speechSrt").disabled = !transcript.segments.some(cue => cue.text.trim());
        updateCaptionExports();
        updateProgramUI();
      };
      input.onchange = () => renderTimeline();
      const listen = document.createElement("button");
      listen.className = "button ghost";
      listen.textContent = "试听";
      listen.onclick = () => {
        previewAsset(asset.id, segment.start, segment.end);
      };
      const add = document.createElement("button");
      add.className = "button ghost";
      add.textContent = "加入粗剪";
      add.onclick = () => {
        remember();
        const clip = { id: uid(), assetId: asset.id, name: asset.name, start: segment.start,
          end: segment.end, locked: false, reason: "按原声选段" };
        state.timeline.push(clip);
        state.selectedClipId = clip.id;
        state.captionsEnabled = true;
        renderTimeline();
        resetProgram(true);
        toast("原声片段已添加到时间线");
      };
      row.append(time, input, listen, add);
      lines.append(row);
    }
  }

  $("#speechAsset").onchange = showSpeechLines;
  $("#cueSearch").oninput = () => { cuePage = 0; renderCuePage(); };
  $("#prevCues").onclick = () => { cuePage--; renderCuePage(); };
  $("#nextCues").onclick = () => { cuePage++; renderCuePage(); };
  $("#pauseThreshold").onchange = () => $("#cutReview").replaceChildren();
  $("#reviewSpeech").onclick = () => {
    const asset = selectedSpeechAsset();
    const candidates = [];
    const minimumPause = Number($("#pauseThreshold").value);
    let previous = null;
    for (const cue of asset.offlineTranscript.segments) {
      const text = cue.text.trim();
      const normalized = text.replace(/[\s\p{P}]/gu, "");
      if (previous && cue.start - previous.end >= minimumPause) {
        candidates.push({start: previous.end + .2, end: cue.start - .2, reason: "两句之间无字幕，试听是否要保留现场声"});
      }
      if (normalized && (!previous || cue.start >= previous.end)) {
        if (/^[嗯呃额啊唔]+$/.test(normalized)) {
          candidates.push({start: cue.start, end: cue.end, reason: "独立语气词 · " + text});
        } else if (normalized.length >= 3 && normalized === previous?.normalized) {
          candidates.push({start: cue.start, end: cue.end, reason: "与上一句重复 · " + text});
        }
      }
      previous = {end: Math.max(cue.end, previous?.end || 0), normalized};
    }
    const panel = $("#cutReview");
    panel.replaceChildren();
    if (!candidates.length) {
      panel.textContent = "这段口播未找到建议剪除的区间。";
      return;
    }
    const apply = document.createElement("button");
    apply.className = "button primary";
    const picks = new Set();
    function update() {
      const seconds = [...picks].reduce((sum, cue) => sum + cue.end - cue.start, 0);
      apply.disabled = !picks.size;
      apply.textContent = picks.size ? `剪去 ${seconds.toFixed(1)} 秒，追加到时间线` : "勾选要剪去的区间";
    }
    for (const cue of candidates) {
      const row = document.createElement("div");
      row.className = "speech-controls";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.onchange = () => { if (check.checked) picks.add(cue); else picks.delete(cue); update(); };
      const label = document.createElement("label");
      label.append(check, ` ${cue.start.toFixed(1)}–${cue.end.toFixed(1)} 秒 · ${cue.reason}`);
      const listen = document.createElement("button");
      listen.className = "button ghost";
      listen.textContent = "试听前后文";
      listen.onclick = () => previewAsset(asset.id, Math.max(0, cue.start - .6), Math.min(asset.duration, cue.end + .6));
      row.append(label, listen);
      panel.append(row);
    }
    apply.onclick = () => {
      const keeps = [];
      let start = 0;
      function keepUntil(end) {
        if (end > start) keeps.push({id: uid(), assetId: asset.id, name: asset.name,
          start, end, locked: false, reason: "口播精剪"});
      }
      for (const cue of candidates.filter(item => picks.has(item))) {
        keepUntil(cue.start);
        start = cue.end;
      }
      keepUntil(asset.duration);
      if (!keeps.length || keeps.some(clip => clip.end - clip.start < .1))
        return toast("剩余片段太短，请保留相邻片段");
      if (state.timeline.length + keeps.length > 32 ||
          totalDuration() + keeps.reduce((sum, clip) => sum + clip.end - clip.start, 0) > 180)
        return toast("当前导出上限为 32 个片段、180 秒，请缩短时间线或减少剪点");
      remember();
      state.timeline.push(...keeps);
      state.selectedClipId = keeps[0].id;
      state.captionsEnabled = true;
      renderTimeline();
      resetProgram(true);
      panel.textContent = `已追加 ${keeps.length} 个片段，可在剪辑台撤销。`;
    };
    update();
    panel.append(apply);
  };
  function updateCaptionExports() {
    const asset = selectedSpeechAsset();
    $("#exportCuts").disabled = !asset || !state.timeline.some(clip => clip.assetId === asset.id);
    $("#timelineSrt").disabled = !window.YH.editor?.getSubtitles().length;
  }
  document.addEventListener("yh:timeline-change", updateCaptionExports);

  $("#importSrt").onclick = () => $("#srtFile").click();
  $("#srtFile").onchange = async event => {
    const asset = selectedSpeechAsset();
    const file = event.target.files[0];
    event.target.value = "";
    if (!file || !asset?.duration || speechBusy) return;
    speechBusy = true;
    showSpeechLines();
    $("#speechStatus").textContent = "正在读取字幕…";
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("请选择 2 MB 以内的 SRT 字幕文件");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let encoding = "utf-8";
      if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
      if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
      const source = new TextDecoder(encoding, {fatal: true}).decode(bytes);
      const segments = window.YH.subtitles.parseSrt(source, asset.duration);
      if (!state.assets.includes(asset)) return;
      if (asset.offlineTranscript && !confirm("导入将替换这段素材已编辑的字幕，继续吗？")) return;
      asset.offlineTranscript = {model: "导入 SRT", segments};
      asset.speechError = "";
      state.captionsEnabled = true;
      renderTimeline();
    } catch (error) {
      asset.speechError = error instanceof TypeError ? "请将 SRT 保存为 UTF-8 或带 BOM 的 UTF-16" : error.message;
    } finally {
      speechBusy = false;
      showSpeechLines();
    }
  };

  $("#speechSrt").onclick = () => {
    const asset = selectedSpeechAsset();
    if (asset?.offlineTranscript) window.YH.subtitles.downloadSrt(asset.offlineTranscript.segments, asset.name.replace(/\.[^.]+$/, ""));
  };
  $("#timelineSrt").onclick = () => {
    const cues = window.YH.editor.getSubtitles();
    if (cues.length) window.YH.subtitles.downloadSrt(cues, "盐火成片字幕");
  };
  $("#exportCuts").onclick = () => {
    const asset = selectedSpeechAsset();
    if (!asset) return;
    const rows = [];
    state.timeline.forEach((clip, index) => {
      if (clip.assetId === asset.id)
        rows.push([clip.start.toFixed(3), clip.end.toFixed(3), "镜头 " + (index + 1)].join(","));
    });
    if (rows.length) window.YH.subtitles.download(rows.join("\r\n") + "\r\n",
      asset.name.replace(/\.[^.]+$/, "") + "-cuts.csv", "text/csv;charset=utf-8");
  };
  $("#speechRun").onclick = async () => {
    const asset = selectedSpeechAsset();
    if (!asset || speechBusy) return;
    if (asset.offlineTranscript && !confirm("重新识别将替换这段素材已编辑的字幕，继续吗？")) return;
    speechBusy = true;
    asset.speechError = "";
    showSpeechLines();
    try {
      const remote = $("#speechModel").value === "api";
      const response = await fetch(remote ? "/api/transcript" : "/api/offline-transcript", { method: "POST",
        headers: remote ? {} : { "X-Whisper-Model": $("#speechModel").value }, body: asset.file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "转写失败");
      asset.offlineTranscript = result;
      state.captionsEnabled = true;
      renderTimeline();
    } catch (error) {
      asset.speechError = error.message;
    } finally {
      speechBusy = false;
      showSpeechLines();
    }
  };

  els.previewVideo.addEventListener("timeupdate", () => {
    if (auditionEnd !== null && els.previewVideo.currentTime >= auditionEnd) {
      els.previewVideo.pause();
      auditionEnd = null;
    }
  });

  function previewAsset(id, start = 0, end = null) {
    const asset = state.assets.find(item => item.id === id);
    if (!asset) return;
    auditionEnd = end;
    if (els.previewVideo.src !== asset.url) els.previewVideo.src = asset.url;
    els.previewVideo.currentTime = start;
    els.previewPlaceholder.classList.add("hidden");
    els.previewVideo.play().catch(() => {});
  }

  function addAssetToTimeline(assetId) {
    const asset = state.assets.find(item => item.id === assetId);
    if (!asset?.duration) return toast("请等待素材时长读取完成");
    remember();
    const best = asset.analysis?.segments?.[0];
    const maxDuration = Math.min(asset.duration, 6);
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
      const models = state.aiStatus.offlineModels || [];
      $("#speechModel").replaceChildren(...models.map(name => new Option(name, name)));
      if (state.aiStatus.cloudSpeech) $("#speechModel").add(new Option("字幕 API（发送音轨）", "api"));
      if (models.includes("Basic")) $("#speechModel").value = "Basic";
      refreshSpeechAssets();
      els.apiState.textContent = state.aiStatus.aiConfigured ? (state.aiStatus.mockMode ? "AI 联调模式" : "已配置云端模型") : state.aiStatus.apiOnly ? "API 版 · 待配置" : "本地模式";
      els.apiDetail.textContent = state.aiStatus.aiConfigured ? "已配置素材语义识别" : "设置 AI_API_KEY 后启用菜品、人物、动作和语音识别";
      els.semanticAllBtn.disabled = !state.aiStatus.aiConfigured;
      els.semanticAllBtn.title = state.aiStatus.aiConfigured ? "上传到本地后端进行语义分析" : "后端未配置 AI_API_KEY";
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
    if (!response.ok) throw new Error(payload.error || payload.detail || `AI 服务错误 ${response.status}`);
    asset.semantic = { ...payload.semantic, transcript: payload.transcript, engine: payload.engine };
    asset.semanticStatus = "ready";
    if (payload.duration) asset.duration = payload.duration;
    renderAssets(); updateAnalysisBoard(`${asset.name}：识别为“${asset.semantic.category || "视频素材"}” ${payload.audioNote || ""}`); return asset.semantic;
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
    state.semanticRunning = false; els.semanticAllBtn.disabled = false; els.semanticAllBtn.textContent = "✦ AI 理解"; renderAssets();
    const failed = state.assets.filter(asset => asset.semanticStatus === "error").length;
    toast(failed ? `${failed} 个素材识别失败，详情见分析记录` : "素材语义识别完成");
  }

  els.semanticAllBtn.addEventListener("click", semanticAnalyzeAll);

  async function autoCut() {
    if (!state.assets.length) { document.querySelector("#material").scrollIntoView(); return toast("请先导入至少一个视频片段"); }
    if (!state.script) {
      state.brief = getBrief();
      try { state.script = await buildScript(state.brief); }
      catch (error) { return toast(error.message); }
      renderScript(); saveLocal(); updateAnalysisBoard();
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

  $("#storyOrder").onclick = () => {
    if (!state.timeline.length || !state.script?.shots?.length) return toast("先生成剧本，并将素材加入时间线");
    const rank = new Map();
    const roles = [["开场钩子", /开场|门头|开篇/], ["人物温度", /人物|厨师|主理人|采访/],
      ["成品", /成品|装盘|摆盘|定格/], ["收尾", /结尾|收尾|落版/], ["过程", /备菜|过程|炒|下锅|食材/]];
    state.script.shots.forEach((shot,i) => {
      const name = shot.name || "";
      const role = roles.find(([,pattern]) => pattern.test(name))?.[0];
      if (role && !rank.has(role)) rank.set(role, i);
    });
    if (!rank.has("开场钩子")) rank.set("开场钩子", -1);
    if (!rank.has("收尾")) rank.set("收尾", state.script.shots.length);
    const ranked = state.timeline.filter(c => !c.locked).map(clip => {
      const asset = state.assets.find(a => a.id === clip.assetId);
      const matches = (asset?.semantic?.story_roles || []).filter(role => rank.has(role));
      return {clip, score: Math.min(...matches.map(role => rank.get(role)))};
    });
    if (!ranked.some(r => Number.isFinite(r.score))) return toast("先对素材运行 AI 理解，取得与分镜对应的叙事角色");
    ranked.sort((a,b) => a.score === b.score ? 0 : a.score - b.score);
    remember(); let index = 0;
    state.timeline = state.timeline.map(c => c.locked ? c : ranked[index++].clip);
    renderTimeline(); resetProgram(true); toast("已按分镜角色排序，锁定片段保留原位");
  };
  $("#autoCutBtn").addEventListener("click", autoCut);
  $("#clearTimelineBtn").addEventListener("click", () => {
    if (!state.timeline.length) return;
    remember(); stopProgram(); state.timeline = []; state.suggestions = []; state.selectedClipId = null; renderTimeline(); renderSuggestions(); resetProgram(false); toast("时间线已清空，可撤销恢复");
  });

  function clipDuration(clip) { return Math.max(.1, clip.end - clip.start); }
  function totalDuration() { return state.timeline.reduce((sum, clip) => sum + clipDuration(clip), 0); }

  function notifyTimeline() {
    document.dispatchEvent(new CustomEvent("yh:timeline-change"));
  }

  function attachTrim(handle, node, clip, asset) {
    handle.onclick = event => event.stopPropagation();
    handle.onpointerdown = event => {
      if (event.button !== 0 || clip.locked) return;
      event.preventDefault(); event.stopPropagation();
      const left = handle.dataset.edge === "start";
      const from = event.clientX, start = clip.start, end = clip.end;
      const scale = node.clientWidth / clipDuration(clip);
      let value = left ? start : end;
      node.draggable = false;
      handle.setPointerCapture(event.pointerId);
      handle.onpointermove = move => {
        const delta = (move.clientX - from) / scale;
        value = left ? clamp(start + delta, 0, end - .1) : clamp(end + delta, start + .1, asset.duration);
        node.querySelector("small").textContent = (left ? value : start).toFixed(1) + "s – " + (left ? end : value).toFixed(1) + "s";
      };
      handle.onpointercancel = () => renderTimeline();
      handle.onpointerup = () => {
        remember(); clip[left ? "start" : "end"] = value;
        state.selectedClipId = clip.id;
        seekProgram(globalStartOf(state.timeline.indexOf(clip)), false);
        renderTimeline();
      };
    };
  }

  function renderTimeline() {
    const total = totalDuration();
    els.timelineMeta.textContent = `总时长 ${formatTime(total)} · ${state.timeline.length} 个片段`;
    if (!state.timeline.length) {
      els.videoTrack.innerHTML = '<div class="track-empty">分析素材后点击“根据内容智能成片”，或从素材库手动添加</div>';
      els.captionTrack.innerHTML = "<span>尚未生成字幕轨</span>";
      els.clipInspector.classList.add("hidden");
      updateProgramUI(); notifyTimeline(); return;
    }
    els.videoTrack.innerHTML = state.timeline.map(clip => {
      const asset = state.assets.find(item => item.id === clip.assetId);
      const width = Math.max(54, clipDuration(clip) * state.timelineZoom);
      return `<div class="timeline-clip ${clip.locked ? "is-locked" : ""} ${state.selectedClipId === clip.id ? "is-selected" : ""} ${state.program.clipIndex === state.timeline.indexOf(clip) && state.program.playing ? "is-playing" : ""}" style="width:${width}px" draggable="true" data-id="${clip.id}">
        ${asset?.thumbnail ? `<img src="${asset.thumbnail}" alt="" />` : ""}<div><b>${esc(clip.name)}</b><small>${clip.start.toFixed(1)}s – ${clip.end.toFixed(1)}s · ${esc(clip.reason || "人工片段")}</small></div></div>`;
    }).join("");
    $$(".timeline-clip", els.videoTrack).forEach(node => {
      const clip = state.timeline.find(item => item.id === node.dataset.id);
      const asset = state.assets.find(item => item.id === clip.assetId);
      if (asset?.duration && !clip.locked) {
        for (const [edge, title] of [["start", "拖动调整入点"], ["end", "拖动调整出点"]]) {
          const handle = document.createElement("span");
          handle.className = "trim-handle"; handle.dataset.edge = edge; handle.title = title;
          node.append(handle); attachTrim(handle, node, clip, asset);
        }
      }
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
    if (state.captionsEnabled) renderCaptions();
    renderInspector(); updateProgramUI(); notifyTimeline();
  }

  function renderInspector() {
    const clip = state.timeline.find(item => item.id === state.selectedClipId);
    if (!clip) { els.clipInspector.classList.add("hidden"); return; }
    const asset = state.assets.find(item => item.id === clip.assetId);
    els.clipInspector.classList.remove("hidden");
    els.clipInspector.innerHTML = `<b>${esc(clip.name)}</b>
      <label>入点 <input id="trimStart" type="number" min="0" max="${asset?.duration || 999}" step="0.1" value="${clip.start.toFixed(1)}" /></label>
      <label>出点 <input id="trimEnd" type="number" min="0.1" max="${asset?.duration || 999}" step="0.1" value="${clip.end.toFixed(1)}" /></label>
      <label>取景 <select id="frameMode"><option value="fit">完整画面</option><option value="fill">裁剪铺满</option><option value="push">平滑推近</option><option value="pulse">推近后拉回</option></select></label>
      <label>焦点 <select id="focusPoint"><option value="left">左侧</option><option value="center">中央</option><option value="right">右侧</option></select></label>
      <label>推近倍率 <select id="zoomFactor"><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
      <label>焦点高度 <select id="focusHeight"><option value="top">上方</option><option value="center">中部</option><option value="bottom">下方</option></select></label>
      <label>片段衔接 <select id="fadeMode"><option value="cut">硬切</option><option value="fade">淡入淡出</option></select></label>
      <label>原声音量 <input id="clipVolume" type="range" min="0" max="100" step="1" /><output id="volumeLabel"></output></label>
      <span>${esc(clip.reason || "人工选段")}</span><button id="previewClip">在成片中预览</button><button id="lockClip">${clip.locked ? "解除锁定" : "锁定片段"}</button><button id="deleteClip" class="danger">删除</button>`;
    for (const [id, field, fallback] of [
      ["zoomFactor", "zoomFactor", 1.5], ["focusHeight", "vertical", "center"],
      ["frameMode", "frame", "fit"], ["focusPoint", "focus", "center"],
      ["fadeMode", "transition", "cut"], ["clipVolume", "volume", 100]
    ]) {
      const input = $("#" + id);
      input.value = clip[field] ?? fallback;
      input.onchange = () => {
        remember();
        clip[field] = ["volume", "zoomFactor"].includes(field) ? Number(input.value) : input.value;
        const index = state.timeline.indexOf(clip);
        if (index === state.program.clipIndex && els.programVideo.getAttribute("src")) updateProgramUI();
        else seekProgram(globalStartOf(index), false);
        renderTimeline();
      };
    }
    $("#volumeLabel").textContent = (clip.volume ?? 100) + "%";
    $("#clipVolume").oninput = event => { $("#volumeLabel").textContent = event.target.value + "%"; };
    const focusButton = document.createElement("button");
    focusButton.textContent = "按画面运动推荐焦点";
    focusButton.disabled = clip.locked;
    els.clipInspector.append(focusButton);
    focusButton.onclick = async () => {
      focusButton.disabled = true;
      const probe = document.createElement("video");
      probe.muted = true; probe.preload = "auto";
      try {
        await new Promise((resolve, reject) => {
          probe.onloadeddata = resolve; probe.onerror = reject; probe.src = asset.url;
        });
        const canvas = document.createElement("canvas");
        canvas.width = 72; canvas.height = 40;
        const ctx = canvas.getContext("2d", {willReadFrequently: true});
        const motion = [0, 0, 0];
        let previous;
        for (const fraction of [.1, .35, .6, .85]) {
          const time = Math.min(clip.start + clipDuration(clip) * fraction, probe.duration - .01);
          if (Math.abs(time - probe.currentTime) > .005) await seekVideo(probe, time);
          ctx.drawImage(probe, 0, 0, 72, 40);
          const pixels = ctx.getImageData(0, 0, 72, 40).data;
          if (previous) {
            for (let i = 0; i < pixels.length; i += 4) {
              const zone = Math.floor((i / 4 % 72) / 24);
              motion[zone] += Math.abs(pixels[i] - previous[i]) + Math.abs(pixels[i+1] - previous[i+1]) + Math.abs(pixels[i+2] - previous[i+2]);
            }
          }
          previous = pixels;
        }
        if (!state.timeline.includes(clip) || clip.locked) return;
        const peak = Math.max(...motion);
        const zone = peak > 0 && motion[1] < peak * .93 ? motion.indexOf(peak) : 1;
        remember(); clip.frame = "push"; clip.focus = ["left","center","right"][zone];
        seekProgram(globalStartOf(state.timeline.indexOf(clip)), false);
        renderTimeline(); toast("已按运动区域设置推近，可调整焦点或撤销");
      } catch { toast("无法读取画面，可手动选择焦点"); focusButton.disabled = false; }
      finally { probe.removeAttribute("src"); probe.load(); }
    };
    const wave = document.createElement("button");
    wave.textContent = "查看原声波形";
    els.clipInspector.append(wave);
    function drawPeaks(peaks) {
      if (!peaks.length) { wave.textContent = "此素材没有原声"; return; }
      const canvas = document.createElement("canvas");
      canvas.width = 240; canvas.height = 36; canvas.setAttribute("aria-label", "素材原声波形及当前选区");
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ead7bd";
      ctx.fillRect(240 * clip.start / asset.duration, 0, 240 * clipDuration(clip) / asset.duration, 36);
      ctx.fillStyle = "#934334";
      peaks.forEach((peak, i) => {
        const h = Math.max(1, 36 * peak);
        ctx.fillRect(240 * i / peaks.length, (36 - h) / 2, Math.ceil(240 / peaks.length), h);
      });
      wave.replaceWith(canvas);
    }
    if (asset?.peaks) drawPeaks(asset.peaks);
    else wave.onclick = async () => {
      wave.disabled = true; wave.textContent = "读取原声…";
      try {
        const res = await fetch("/api/waveform", {method: "POST", body: asset.file});
        const result = await res.json();
        if (!res.ok) throw new Error(result.error || "波形读取失败");
        asset.peaks = result.peaks; renderInspector();
      } catch (error) { wave.disabled = false; wave.textContent = "重试波形"; toast(error.message); }
    };
    $("#trimStart").addEventListener("change", event => { remember(); clip.start = clamp(Number(event.target.value), 0, clip.end - .1); renderTimeline(); resetProgram(false); });
    $("#trimEnd").addEventListener("change", event => { remember(); clip.end = clamp(Number(event.target.value), clip.start + .1, asset?.duration || 999); renderTimeline(); resetProgram(false); });
    $("#previewClip").addEventListener("click", () => { const index = state.timeline.findIndex(item => item.id === clip.id); seekProgram(globalStartOf(index), true); });
    $("#lockClip").addEventListener("click", () => { clip.locked = !clip.locked; renderTimeline(); toast(clip.locked ? "片段已锁定，AI 不会修改" : "已解除锁定"); });
    $("#deleteClip").addEventListener("click", () => deleteSelected());
  }

  function renderCaptions() {
    if (state.timeline.some(clip => state.assets.find(asset => asset.id === clip.assetId)?.offlineTranscript)) {
      state.captionsEnabled = true;
      els.captionTrack.innerHTML = window.YH.editor.getSubtitles().map(cue =>
        `<div class="caption-segment">${esc(cue.text)}</div>`).join("");
      return;
    }
    if (!state.script || !state.timeline.length) return;
    state.captionsEnabled = true;
    const brand = window.YH?.brand?.brand || {};
    const captions = (state.script.captions && state.script.captions.length)
      ? state.script.captions
      : [state.script.hook, brand.slogan || "今天开锅了", `${brand.name || "示例餐馆"} · 有烟火气的盐帮味`];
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
    if (!state.captionsEnabled || !state.timeline.length) return "";
    const location = locateGlobal(time), clip = location && state.timeline[location.index], asset = clip && state.assets.find(item => item.id === clip.assetId);
    if (asset?.offlineTranscript) {
      const t = clip.start + location.offset;
      return asset.offlineTranscript.segments.find(cue => cue.start <= t && t < cue.end)?.text || "";
    }
    if (!state.script) return "";
    if (asset?.semantic?.transcript?.segments?.length) {
      const sourceTime = clip.start + location.offset, segment = asset.semantic.transcript.segments.find(item => sourceTime >= Number(item.start) && sourceTime <= Number(item.end));
      if (segment?.text) return segment.text;
    }
    const ratio = time / Math.max(totalDuration(), 1);
    const brand = window.YH?.brand?.brand || {};
    const lines = state.script.captions && state.script.captions.length
      ? state.script.captions
      : [state.script.hook, brand.slogan || "今天开锅了", `${brand.name || "示例餐馆"} · 有烟火气的盐帮味`];
    const index = Math.min(lines.length - 1, Math.floor(ratio * lines.length));
    return lines[index];
  }

  const markCanvas = $("#markCanvas");
  const markContext = markCanvas.getContext("2d");
  const markNames = {outline: "强调框", spot: "聚光灯", mask: "实心遮挡"};
  let drawing = null;
  let paintKey = "";
  let listKey = "", listedClip, listedMarks;
  const emptyMarks = [];

  function stopDrawing() {
    drawing = null;
    markCanvas.classList.remove("drawing");
    $("#markDraw").textContent = "框选区域";
    $("#markStatus").textContent = "";
    paintKey = "";
  }

  function updateMarks(clip, sourceTime) {
    if (drawing && (clip !== drawing.clip || clip.locked || state.program.playing || els.programVideo.src !== drawing.url)) stopDrawing();
    const marks = clip?.marks || emptyMarks;
    const visible = marks.filter(m => sourceTime >= m.start && sourceTime < m.end);
    const listId = [clip?.locked, clip?.start, clip?.end].join(":");
    if (listId !== listKey || clip !== listedClip || marks !== listedMarks) {
      listedClip = clip; listedMarks = marks;
      listKey = listId;
      $("#markList").replaceChildren();
      $("#markDraw").disabled = !clip || clip.locked;
      for (const mark of marks.filter(m => m.start < clip.end && m.end > clip.start)) {
        const button = document.createElement("button");
        const begin = Math.max(0, mark.start - clip.start).toFixed(1);
        const end = Math.min(clip.end - clip.start, mark.end - clip.start).toFixed(1);
        button.textContent = markNames[mark.kind] + " " + begin + "–" + end + " 秒 · 移除";
        button.disabled = !!clip.locked;
        button.onclick = () => {
          remember(); clip.marks = clip.marks.filter(item => item !== mark); renderTimeline();
        };
        $("#markList").append(button);
      }
    }
    const width = markCanvas.clientWidth, height = markCanvas.clientHeight;
    if (!width || !height) return;
    const draft = drawing?.rect;
    const key = JSON.stringify([width, height, visible, draft]);
    if (key === paintKey) return;
    paintKey = key;
    markCanvas.width = width; markCanvas.height = height;
    for (const mark of visible.concat(draft ? [draft] : [])) {
      const x = mark.x * width, y = mark.y * height, w = mark.w * width, h = mark.h * height;
      if (mark.kind === "spot") {
        markContext.fillStyle = "rgba(0,0,0,.60)";
        markContext.fillRect(0, 0, width, y); markContext.fillRect(0, y+h, width, height-y-h);
        markContext.fillRect(0, y, x, h); markContext.fillRect(x+w, y, width-x-w, h);
      } else if (mark.kind === "mask") {
        markContext.fillStyle = "black"; markContext.fillRect(x, y, w, h);
      } else {
        const line = Math.min(Math.min(width, height) * .008, w/2, h/2);
        markContext.strokeStyle = "#ffce46"; markContext.lineWidth = line;
        markContext.strokeRect(x+line/2, y+line/2, w-line, h-line);
      }
    }
  }

  $("#markDraw").onclick = () => {
    if (drawing) { stopDrawing(); updateProgramUI(); return; }
    const clip = state.timeline[state.program.clipIndex];
    if (!clip || clip.locked) return;
    if (!els.programVideo.getAttribute("src")) {
      loadProgramClip(state.program.clipIndex, 0, false).then(() => $("#markDraw").click());
      return;
    }
    stopProgram();
    drawing = {clip, url: els.programVideo.src, kind: $("#markKind").value, range: $("#markTime").value,
      time: clamp(els.programVideo.currentTime, clip.start, clip.end)};
    markCanvas.classList.add("drawing");
    $("#markDraw").textContent = "取消框选";
    $("#markStatus").textContent = "在监看画面中拖动鼠标框选";
  };

  function markPoint(event) {
    const box = markCanvas.getBoundingClientRect();
    return {x: clamp((event.clientX-box.left)/box.width, 0, 1),
            y: clamp((event.clientY-box.top)/box.height, 0, 1)};
  }
  markCanvas.onpointerdown = event => {
    if (!drawing || event.button !== 0 || !event.isPrimary) return;
    drawing.origin = markPoint(event);
    markCanvas.setPointerCapture(event.pointerId);
  };
  function moveMark(event) {
    if (!drawing?.origin || !event.isPrimary) return;
    const p = markPoint(event), q = drawing.origin;
    drawing.rect = {kind: drawing.kind, x: Math.min(p.x,q.x), y: Math.min(p.y,q.y),
      w: Math.abs(p.x-q.x), h: Math.abs(p.y-q.y)};
    updateProgramUI();
  }
  markCanvas.onpointermove = moveMark;
  markCanvas.onpointercancel = () => { stopDrawing(); updateProgramUI(); };
  markCanvas.onpointerup = event => {
    if (!drawing?.origin || !event.isPrimary) return;
    moveMark(event);
    if (!drawing) return;
    const {clip, rect, time, range} = drawing;
    const start = range === "clip" ? clip.start : time;
    const end = range === "clip" ? clip.end : Math.min(clip.end, time + Number(range));
    stopDrawing();
    if (rect?.w >= .01 && rect.h >= .01 && end > start) {
      remember(); clip.marks = [...(clip.marks || []), {...rect, start, end}];
      renderTimeline();
    } else { updateProgramUI(); toast("请框选更大的区域，或将播放头移到片段内"); }
  };
  new ResizeObserver(() => updateProgramUI()).observe(markCanvas);

  function updateProgramUI() {
    const total = totalDuration(), current = clamp(state.program.currentTime, 0, total || 0);
    const clip = state.timeline[state.program.clipIndex];
    if (clip) {
      const t = clamp(els.programVideo.currentTime - clip.start, 0, clipDuration(clip));
      const length = clipDuration(clip);
      const pulse = clip.frame === "pulse";
      const progress = pulse ? clamp(Math.min(t, length - t) / Math.min(.6, length / 2), 0, 1)
        : clamp(t / Math.min(1, length), 0, 1);
      const zoom = (pulse || clip.frame === "push") ? 1 + ((clip.zoomFactor ?? 1.5) - 1) * progress * progress * (3 - 2 * progress) : 1;
      const focus = ({left: "0%", right: "100%"})[clip.focus] || "50%";
      const video = els.programVideo;
      video.style.objectFit = ["fill", "push", "pulse"].includes(clip.frame) ? "cover" : "contain";
      const vertical = ({top: "0%", bottom: "100%"})[clip.vertical] || "50%";
      video.style.objectPosition = video.style.objectFit === "cover" ? focus + " " + vertical : "center";
      video.style.transformOrigin = focus + " " + vertical;
      video.style.transform = "scale(" + zoom + ")";
      const fade = Math.min(.3, clipDuration(clip) / 2);
      video.style.opacity = clip.transition === "fade" ? clamp(Math.min(t, clipDuration(clip) - t) / fade, 0, 1) : 1;
      video.volume = (clip.volume ?? 100) / 100;
    }
    updateMarks(clip, els.programVideo.currentTime);
    const clock = clip ? globalStartOf(state.program.clipIndex) + clamp(els.programVideo.currentTime - clip.start, 0, clipDuration(clip)) : 0;
    syncMusic(clock, state.program.playing && !els.programVideo.paused);
    els.programTime.textContent = `${formatTime(current)}.${Math.floor(current % 1 * 10)}`;
    els.programDuration.textContent = `${formatTime(total)}.${Math.floor(total % 1 * 10)}`;
    els.programScrubber.max = Math.max(total, .01); els.programScrubber.value = current;
    els.programPlayBtn.textContent = state.program.playing ? "Ⅱ" : "▶";
    els.programStatus.textContent = state.timeline.length ? `${state.program.clipIndex + 1}/${state.timeline.length} · ${state.program.playing ? "正在播放" : "已暂停"}` : "等待生成时间线";
    const subtitle = currentSubtitle(current); els.programSubtitle.textContent = subtitle; els.programSubtitle.classList.toggle("hidden", !subtitle);
    const head = $("#playhead"); if (head && state.timeline.length) head.style.left = `${12 + current * state.timelineZoom + state.program.clipIndex * 3}px`;
  }

  function animatePreview() {
    if (els.programVideo.paused || els.programVideo.ended) return;
    updateProgramUI();
    state.program.raf = requestAnimationFrame(animatePreview);
  }
  els.programVideo.addEventListener("play", () => {
    state.program.playing = true;
    cancelAnimationFrame(state.program.raf);
    animatePreview();
  });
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
  $("#undoBtn").onclick = () => restoreEdit(false);
  $("#redoBtn").onclick = () => restoreEdit(true);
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

  const musicPlayer = new Audio();
  let music = null;
  function setMusic(track) {
    musicPlayer.pause();
    if (music) URL.revokeObjectURL(musicPlayer.src);
    music = track;
    if (music) musicPlayer.src = URL.createObjectURL(music.file);
    else musicPlayer.removeAttribute("src");
    musicPlayer.load();
    $("#musicName").textContent = music?.file.name || "未导入";
    $("#removeMusic").disabled = !music;
  }
  $("#musicFile").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) return toast("配乐上限为 200 MiB");
    setMusic({file, id: "music-" + uid()});
  };
  $("#removeMusic").onclick = () => setMusic(null);
  function syncMusic(clock, playing) {
    if (!music || !Number.isFinite(musicPlayer.duration)) return;
    const end = Math.min(totalDuration(), musicPlayer.duration);
    if (!end || clock >= end) { musicPlayer.pause(); return; }
    const fade = Math.min(.6, end / 2);
    const envelope = $("#musicFade").checked ? clamp(Math.min(clock, end - clock) / fade, 0, 1) : 1;
    musicPlayer.volume = Number($("#musicGain").value) / 100 * envelope;
    musicPlayer.muted = els.programVideo.muted;
    if (Math.abs(musicPlayer.currentTime - clock) > .12) musicPlayer.currentTime = clock;
    if (playing && musicPlayer.paused) musicPlayer.play().catch(() => {});
    if (!playing && !musicPlayer.paused) musicPlayer.pause();
  }

  async function localCut(mode, snapshot) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("yanhu-local-cut", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("cuts");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("cuts", mode);
        const store = tx.objectStore("cuts");
        const request = mode === "readonly" ? store.get("latest") : store.put(snapshot, "latest");
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  $("#saveCut").onclick = async () => {
    try {
      const assets = state.assets.map(({url, ...asset}) => asset);
      await localCut("readwrite", {
        brief: getBrief(), script: state.script, assets, timeline: state.timeline,
        suggestions: state.suggestions, captionsEnabled: state.captionsEnabled,
        selectedClipId: state.selectedClipId, time: state.program.currentTime,
        music, gain: $("#musicGain").value, musicFade: $("#musicFade").checked,
        ratio: $("#renderRatio").value, watermark: $("#renderWatermark").value,
        subtitles: $("#renderSubtitles").checked, clean: $("#speechClean").checked
      });
      toast("已保存本机剪辑与原始素材，下次可在同一浏览器恢复");
    } catch { toast("保存失败，请检查浏览器可用空间或存储权限"); }
  };
  $("#openCut").onclick = async () => {
    try {
      const saved = await localCut("readonly");
      if (!saved) return toast("此浏览器尚未保存剪辑");
      if (state.assets.length && !confirm("用上次保存的剪辑替换当前剪辑？")) return;
      stopProgram();
      state.assets.forEach(asset => URL.revokeObjectURL(asset.url));
      const assets = saved.assets.map(asset => ({...asset, url: URL.createObjectURL(asset.file),
        status: asset.status === "analyzing" ? "pending" : asset.status,
        semanticStatus: asset.semanticStatus === "analyzing" ? "pending" : asset.semanticStatus}));
      for (const asset of assets) {
        if (asset.semantic) delete asset.semantic.models;
      }
      Object.assign(state, {assets, brief: saved.brief, script: saved.script, timeline: saved.timeline,
        suggestions: saved.suggestions, selectedClipId: saved.selectedClipId, history: [], redo: [],
        captionsEnabled: saved.captionsEnabled});
      Object.entries(state.brief).forEach(([k,v]) => { if (els.briefForm.elements[k]) els.briefForm.elements[k].value = v; });
      setMusic(saved.music || null);
      $("#musicGain").value = saved.gain ?? 25;
      $("#musicFade").checked = saved.musicFade ?? true;
      $("#renderRatio").value = saved.ratio;
      $("#renderWatermark").value = saved.watermark;
      $("#renderSubtitles").checked = saved.subtitles;
      $("#speechClean").checked = saved.clean;
      els.previewVideo.pause(); els.previewVideo.removeAttribute("src"); els.previewVideo.load();
      els.previewPlaceholder.classList.remove("hidden");
      els.scriptEmpty.classList.toggle("hidden", !!state.script);
      els.scriptOutput.classList.toggle("hidden", !state.script);
      if (state.script) renderScript();
      document.dispatchEvent(new Event("yh:reset-upload-cache"));
      updatePreviewRatio(); renderAssets(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false);
      renderTimeline(); if (state.timeline.length) seekProgram(saved.time || 0, false);
      saveLocal(); toast("本机剪辑已恢复");
    } catch { toast("无法恢复，请检查浏览器存储"); }
  };

  $("#exportBtn").addEventListener("click", () => {
    const exportData = {
      version: "0.8.1", exportedAt: new Date().toISOString(), engine: "yanhu-editor",
      brief: state.brief, script: state.script,
      assets: state.assets.map(({ id, name, size, duration, type, status, analysis, semanticStatus, semantic, offlineTranscript }) => ({ id, name, size, duration, type, status, analysis, semanticStatus, semantic, offlineTranscript })),
      editDecisionList: state.timeline.map((clip, order) => ({ order, ...clip, duration: clipDuration(clip) })),
      suggestions: state.suggestions
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `盐火剪辑项目-${new Date().toISOString().slice(0,10)}.json`; link.click(); URL.revokeObjectURL(link.href); toast("项目 JSON 已导出");
  });

  $("#newProjectBtn").addEventListener("click", () => {
    if (!confirm("确定新建项目？当前素材与时间线会被清空。")) return;
    setMusic(null);
    state.assets.forEach(asset => URL.revokeObjectURL(asset.url));
    stopProgram(); Object.assign(state, { brief: { ...initialBrief }, script: null, assets: [], timeline: [], suggestions: [], selectedClipId: null, history: [], redo: [], analysisRunning: false, captionsEnabled: false, program: { playing: false, currentTime: 0, clipIndex: 0, raf: 0, switching: false } });
    Object.entries(initialBrief).forEach(([key, value]) => { els.briefForm.elements[key].value = value; });
    els.scriptEmpty.classList.remove("hidden"); els.scriptOutput.classList.add("hidden"); els.scriptMeta.textContent = "等待生成";
    renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false); localStorage.removeItem("yanhu-project"); toast("已创建空白项目");
  });

  $$(".step").forEach(step => step.addEventListener("click", () => document.querySelector(`#${step.dataset.target}`).scrollIntoView()));
  const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { $$(".step").forEach(s => s.classList.toggle("is-active", s.dataset.target === entry.target.id)); } }), { rootMargin: "-25% 0px -65%", threshold: 0 });
  $$(".workspace-section").forEach(section => observer.observe(section));

  document.addEventListener("keydown", event => {
    const target = event.target;
    if (target?.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(target?.tagName)) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      event.preventDefault();
      restoreEdit(key === "y" || event.shiftKey);
      return;
    }
    if (event.code === "Space" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { event.preventDefault(); els.programPlayBtn.click(); }
    if ((event.key === "Delete" || event.key === "Backspace") && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) deleteSelected();
  });

  // 对外的数据桥：品牌层、菜单模块、渲染面板通过它读取当前项目状态
  window.YH = window.YH || {};
  window.YH.editor = {
    getMusic() { return music && {...music, gain: Number($("#musicGain").value), fade: $("#musicFade").checked}; },
    getTimeline() {
      return state.timeline.map(clip => ({
        id: clip.id, assetId: clip.assetId, name: clip.name,
        start: clip.start, end: clip.end, locked: clip.locked, marks: clip.marks, frame: clip.frame, zoomFactor: clip.zoomFactor, vertical: clip.vertical, focus: clip.focus, transition: clip.transition, volume: clip.volume
      }));
    },
    getAssets() {
      return state.assets.map(asset => ({
        id: asset.id, name: asset.name, file: asset.file,
        duration: asset.duration, semantic: asset.semantic
      }));
    },
    getScript() { return state.script; },
    getBrief() { return state.brief; },
    getProjectTitle() {
      const brand = window.YH?.brand?.brand || {};
      return `${brand.name || "盐火"}-${state.brief.style || "宣传片"}-${new Date().toISOString().slice(0, 10)}`;
    },
    getSubtitles() {
      const total = totalDuration();
      if (!total) return [];
      const scripted = this.getScriptSubtitles(total);
      let offset = 0;
      const cues = [];
      for (const clip of state.timeline) {
        const asset = state.assets.find(item => item.id === clip.assetId);
        const transcript = asset?.offlineTranscript || asset?.semantic?.transcript;
        const sourceStart = transcript ? clip.start : offset;
        const sourceEnd = sourceStart + clipDuration(clip);
        for (const cue of transcript?.segments || scripted) {
          const start = Math.max(cue.start, sourceStart);
          const end = Math.min(cue.end, sourceEnd);
          if (cue.text.trim() && end > start) cues.push({
            start: offset + start - sourceStart, end: offset + end - sourceStart, text: cue.text
          });
        }
        offset += clipDuration(clip);
      }
      return cues;
    },
    getScriptSubtitles(total) {
      if (!state.script) return [];
      const lines = (state.script.captions && state.script.captions.length)
        ? state.script.captions.filter(Boolean)
        : [state.script.hook].filter(Boolean);
      if (!lines.length) return [];
      const per = total / lines.length;
      return lines.map((text, index) => {
        const start = Number((index * per + per * 0.08).toFixed(2));
        const span = Math.max(2, Math.min(5, per * 0.85));
        return { start, end: Number(Math.min(total, start + span).toFixed(2)), text };
      });
    },
    totalDuration
  };

  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem("yanhu-project"));
      if (saved?.brief) { state.brief = saved.brief; Object.entries(saved.brief).forEach(([key, value]) => { if (els.briefForm.elements[key]) els.briefForm.elements[key].value = value; }); }
      if (saved?.script) { state.script = saved.script; renderScript(); }
    } catch {}
    updatePreviewRatio(); renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false); checkAiStatus();
  }
  restore();
  notifyTimeline();
})();
