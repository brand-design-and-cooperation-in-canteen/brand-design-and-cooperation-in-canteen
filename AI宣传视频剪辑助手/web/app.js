(() => {
  const { $, $$, uid, clamp, esc, formatTime } = window.YH.utils;
  const {transcriptFor} = window.YH.subtitles;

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
    history: [],
    future: [],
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
    assetCount: $("#assetCount"), dropZone: $("#dropZone"), assetNotice: $("#assetNotice"), previewVideo: $("#previewVideo"),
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

  let scriptRevision = 0;
  function withoutInterview(brief, words) {
    const sellingPoint = window.YH.utils.stripQuote(brief.sellingPoint || "", words);
    return {...brief, sellingPoint: sellingPoint.trim()};
  }
  function saveLocal() {
    els.saveState.textContent = "保存中…";
    const brief = withoutInterview(state.brief, window.YH.founder?.recheck() || "");
    localStorage.setItem("yanhu-project", JSON.stringify({brief, script: state.script?.unquoted || state.script}));
    setTimeout(() => { els.saveState.textContent = "已保存剧本"; }, 350);
  }

  const HISTORY_LIMIT = 15;

  function captureState() {
    return JSON.stringify({ timeline: state.timeline, suggestions: state.suggestions, selectedClipId: state.selectedClipId });
  }

  function rewriteState(entry, transform) {
    const parsed = JSON.parse(entry);
    parsed.timeline = transform(parsed.timeline);
    return JSON.stringify(parsed);
  }

  function remember() {
    state.history.push(captureState());
    if (state.history.length > HISTORY_LIMIT) state.history.shift();
    state.future = [];
  }

  function updateHistory(transform) {
    // 撤回授权或更换配画时两个栈都要改写，否则重做会把已撤回的原话和配画带回来。
    state.history = state.history.map(entry => rewriteState(entry, transform));
    state.future = state.future.map(entry => rewriteState(entry, transform));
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
      hook: subject => `做${subject}，哪一步最舍不得省？`,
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

  function showEmptyScript() {
    els.scriptEmpty.classList.remove("hidden");
    els.scriptOutput.classList.add("hidden");
    els.scriptMeta.textContent = "等待生成";
    els.previewCaption.textContent = "";
  }

  function renderScript() {
    if (!state.script) return;
    els.scriptEmpty.classList.add("hidden");
    els.scriptOutput.classList.remove("hidden");
    const engineLabel = state.script.engine ? ` · ${state.script.engine}` : "";
    els.scriptMeta.textContent = `${state.brief.platform} · ${state.brief.duration} 秒 · ${state.brief.style}${engineLabel}`;
    els.previewCaption.textContent = state.script.hook || "";
    const compliance = state.script.compliance;
    els.scriptOutput.innerHTML = `
      <div class="script-lead"><small>前三秒钩子 / HOOK</small><q>${esc(state.script.hook)}</q></div>
      <p class="voiceover"><b>旁白建议：</b>${esc(state.script.voiceover)}</p>
      ${compliance && !compliance.passed ? `<p class="script-warning">⚠ 合规提示：文案含极限词「${esc(compliance.hits.join("、"))}」，建议替换为可验证的具体描述。</p>` : ""}
      <div class="storyboard">${state.script.shots.map(shot => `
        <article class="shot">
          <span class="shot-no">${esc(String(shot.index).padStart(2, "0"))}</span>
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
      try { await navigator.clipboard.writeText(text); toast("全部分镜提示词已复制，可用于兼容的视频生成平台"); }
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
        engineLabel: data.engine === "openai" ? "大模型" : data.engine === "mock" ? "联调模式" : "本地内容引擎"
      };
    } catch (error) {
      return { ...local, engineLabel: "本地模板（服务未连接）" };
    }
  }

  els.briefForm.addEventListener("submit", async event => {
    event.preventDefault();
    const words = window.YH.founder.recheck();
    const revision = ++scriptRevision;
    state.brief = getBrief();
    const clean = withoutInterview(state.brief, words);
    const submitBtn = $(".generate", els.briefForm);
    if (submitBtn) { submitBtn.disabled = true; submitBtn.dataset.label = submitBtn.textContent; submitBtn.textContent = "生成中…"; }
    try {
      const generated = await buildScript(state.brief);
      if (revision !== scriptRevision) return;
      if (words && clean.sellingPoint !== state.brief.sellingPoint) generated.unquoted = generateScript(clean);
      state.script = generated;
      renderScript();
      updatePreviewRatio();
      saveLocal();
      if (state.timeline.length) { renderCaptions(); resetProgram(false); }
      notifyTimeline();
      toast(`剧本与 ${state.script.shots.length} 个分镜已生成（${state.script.engineLabel || "本地"}）`);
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
    els.programStage.className = "program-stage " + (ratio === "16:9" ? "ratio-horizontal" : ratio === "1:1" ? "ratio-square" : "ratio-vertical");
  }

  function handleFiles(files, recordedDuration = 0) {
    const videos = [...files].filter(file => file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name));
    if (!videos.length) return toast("没有识别到可播放的视频文件");
    videos.forEach(file => {
      const asset = { id: uid(), name: file.name, size: file.size, file, url: URL.createObjectURL(file), duration: 0, type: file.type || "video", status: "pending", analysis: null, semanticStatus: "pending", semantic: null, thumbnail: "" };
      state.assets.push(asset);
      const probe = document.createElement("video");
      probe.preload = "metadata"; probe.muted = true; probe.src = asset.url;
      probe.onloadedmetadata = () => {
        asset.duration = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : recordedDuration;
        const card = els.assetGrid.querySelector(`.asset-card[data-id="${CSS.escape(asset.id)}"] .asset-duration`);
        if (card) {
          card.textContent = formatTime(asset.duration);
          if (selectedSpeechAsset() === asset) showSpeechLines();
          document.dispatchEvent(new Event("yh:assets-updated"));
        } else {
          renderAssets();
        }
        updateAnalysisBoard();
      };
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
    document.dispatchEvent(new Event("yh:assets-updated"));
    refreshSpeechAssets();
    els.assetCount.textContent = `${state.assets.length} 个视频`;
    const missing = state.assets.filter(asset => !asset.file).length;
    els.assetNotice.hidden = !missing;
    els.assetNotice.textContent = missing ? `已导入工程：${missing} 个素材需要重新选择本地文件（浏览器不允许 JSON 携带视频）。时间线、字幕和建议已还原，点击对应卡片补回文件后即可预览、分析和导出。` : "";
    els.dropZone.classList.toggle("hidden", state.assets.length > 0);
    els.assetGrid.innerHTML = state.assets.map(asset => `
      <article class="asset-card ${asset.status === "analyzing" ? "is-analyzing" : asset.status === "ready" ? "is-analyzed" : ""}" data-id="${esc(asset.id)}" tabindex="0">
        <div class="asset-thumb">${asset.file ? (asset.thumbnail ? `<img src="${asset.thumbnail}" alt="素材代表帧" />` : `<video src="${asset.url}" muted preload="metadata"></video>`) : ""}<span class="asset-duration">${asset.file ? formatTime(asset.duration) : "文件未选择"}</span></div>
        <div class="asset-info"><b title="${esc(asset.name)}">${esc(asset.name)}</b><small>${!asset.file ? "点击卡片重新选择本地文件" : asset.status === "analyzing" ? '<span class="analysis-spinner">正在抽帧分析…</span>' : `${(asset.size / 1024 / 1024).toFixed(1)} MB · ${asset.status === "ready" ? `质量 ${asset.analysis.score} 分` : "待分析"}`}</small>
        ${asset.analysis ? `<div class="asset-quality"><span>推荐度</span><div class="quality-bar"><i style="width:${asset.analysis.score}%"></i></div></div><div class="asset-tags">${asset.analysis.tags.map(tag => `<span>${esc(tag)}</span>`).join("")}${(asset.semantic?.tags || []).slice(0,4).map(tag => `<span class="semantic">${esc(tag)}</span>`).join("")}</div>` : ""}
        ${asset.semanticStatus === "analyzing" ? '<div class="semantic-summary">✦ AI 正在理解画面与语音…</div>' : asset.semantic ? `<div class="semantic-summary">✦ ${esc(asset.semantic.summary)}</div>` : ""}</div>
        ${asset.file ? '<button class="asset-add" title="添加到时间线" aria-label="添加到时间线">＋</button>' : ""}
      </article>`).join("");
    $$(".asset-card", els.assetGrid).forEach(card => {
      card.addEventListener("click", event => {
        if (event.target.closest(".asset-add")) addAssetToTimeline(card.dataset.id);
        else if (needsFile(card.dataset.id)) pickAssetFile(card.dataset.id);
        else previewAsset(card.dataset.id);
      });
      card.addEventListener("keydown", event => { if (event.key === "Enter") (needsFile(card.dataset.id) ? pickAssetFile(card.dataset.id) : previewAsset(card.dataset.id)); });
    });
  }

  let speechBusy = false;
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
    const transcript = transcriptFor(asset);
    $("#speechImport").disabled = !asset?.duration || speechBusy;
    renderInterviewPicks(asset);
    $("#reviewSpeech").disabled = !asset?.duration || !transcript?.segments?.length || speechBusy;
    $("#cutReview").replaceChildren();
    $("#speechSrt").disabled = !transcript?.segments?.some(cue => cue.text.trim());
    const lines = $("#speechLines");
    lines.replaceChildren();
    $("#speechRun").disabled = speechBusy || !asset || !$("#speechModel").value;
    $("#speechStatus").textContent = speechBusy ? "正在本机识别…" : !asset ? "请先导入视频" :
      asset.speechError || (transcript ? (transcript.model || "语义转写") + " · " + transcript.segments.length + " 段原声" :
      $("#speechModel").value ? `${state.aiStatus?.offlineSpeech || "本地组件"} · 选择模型识别原声` : "本机尚未配置离线转写组件");
    renderSpeechRows(asset, transcript, lines);
  }

  function interviewActions(asset, cue) {
    const context = document.createElement("button");
    context.className = "button ghost";
    context.textContent = "听前后文";
    context.onclick = () => {
      stopProgram();
      previewAsset(asset.id, Math.max(0, cue.start - 2), Math.min(asset.duration, cue.end + 2));
    };
    const select = document.createElement("button");
    select.className = "button dark";
    select.textContent = "选作采访";
    select.disabled = (cue.parts || [cue]).some(c => window.YH.director.speakerOf(c) === "提问者");
    select.onclick = () => {
      const text = cue.text.trim();
      if (!text || text.length > 60 || cue.end - cue.start > 14 || cue.end - cue.start < .1 ||
          cue.start < 0 || !(asset.duration >= cue.end)) return toast("请选择 14 秒、60 字以内的有效原声");
      els.previewVideo.pause();
      const parts = (cue.parts || [cue]).map(c => ({start: c.start, end: c.end, text: c.text.trim(),
        speaker: window.YH.director.speakerOf(c)}));
      if (parts.some(c => c.speaker === "提问者")) return toast("请先核对说话人");
      if ((parts.some(c => c.speaker === "待核对") || /没|不|并非|其实|更正|说错|只有|才是|应该是/.test(text)) &&
          !confirm("请复听完整问答，核对说话人、否定词和更正内容。确认这是主理人的完整表达？")) return;
      window.YH.founder.selectInterview({assetId: asset.id, name: asset.name, start: cue.start, end: cue.end, text, parts});
    };
    return [context, select];
  }

  function renderInterviewPicks(asset) {
    const picks = $("#interviewPicks");
    picks.replaceChildren();
    const original = transcriptFor(asset);
    for (const {cue, reason} of window.YH.director.highlights(original?.segments || [])) {
      const row = document.createElement("div");
      row.className = "speech-controls";
      const quote = document.createElement("span");
      quote.textContent = `${reason} · ${formatTime(cue.start)} 至 ${formatTime(cue.end)} ${cue.text}`;
      const listen = document.createElement("button");
      listen.className = "button ghost";
      listen.textContent = "试听";
      listen.onclick = () => previewAsset(asset.id, cue.start, cue.end);
      const use = document.createElement("button");
      use.className = "button dark";
      use.textContent = "保留原声";
      use.onclick = () => addSpeech(asset, cue);
      row.append(quote, listen, ...interviewActions(asset, cue), use);
      picks.append(row);
    }
  }

  function renderSpeechRows(asset, transcript, lines) {
    if (transcript && transcript !== asset.offlineTranscript) {
      transcript = {...transcript, segments: transcript.segments.map(cue => ({...cue}))};
    }
    for (const segment of transcript?.segments || []) {
      const row = document.createElement("div");
      row.className = "speech-row";
      const time = document.createElement("small");
      time.textContent = segment.start.toFixed(1) + "–" + segment.end.toFixed(1) + " 秒";
      const input = document.createElement("input");
      input.setAttribute("aria-label", "修改字幕 " + time.textContent);
      input.value = segment.text;
      input.oninput = () => {
        window.YH.founder.sourceChanged(asset.id, segment);
        asset.offlineTranscript = transcript;
        transcript.edited = true;
        segment.text = input.value;
        invalidateSubtitles();
        $("#cutReview").replaceChildren();
        $("#speechSrt").disabled = !transcript.segments.some(cue => cue.text.trim());
        updateProgramUI();
      };
      input.onchange = () => { renderTimeline(); renderInterviewPicks(asset); };
      const listen = document.createElement("button");
      listen.className = "button ghost";
      listen.textContent = "试听";
      listen.onclick = () => {
        previewAsset(asset.id, segment.start, segment.end);
      };
      const add = document.createElement("button");
      add.className = "button ghost";
      add.textContent = "加入粗剪";
      add.onclick = () => addSpeech(asset, segment);
      const role = document.createElement("select");
      role.setAttribute("aria-label", `说话人 ${time.textContent}`);
      role.replaceChildren(new Option(`推测 · ${window.YH.director.speakerOf({...segment, speakerRole: ""})}`, ""),
        ...["提问者", "回答者", "待核对"].map(value => new Option(value, value)));
      role.value = segment.speakerRole || "";
      role.onchange = () => {
        window.YH.founder.sourceChanged(asset.id, segment);
        segment.speakerRole = role.value;
        asset.offlineTranscript = transcript;
        showSpeechLines();
      };
      row.append(time, role, input, listen, ...interviewActions(asset, segment), add);
      lines.append(row);
    }
  }

  function addSpeech(asset, segment) {
    remember();
    const clip = {id: uid(), assetId: asset.id, name: asset.name, start: segment.start,
      end: segment.end, role: "采访", locked: false, reason: "按原声选段"};
    state.timeline.push(clip);
    state.selectedClipId = clip.id;
    state.captionsEnabled = true;
    renderTimeline();
    resetProgram(true);
    toast("原声片段已添加到时间线");
  }

  $("#speechAsset").onchange = showSpeechLines;
  $("#reviewSpeech").onclick = () => {
    const asset = selectedSpeechAsset();
    const candidates = [];
    let previous = null;
    for (const cue of transcriptFor(asset).segments) {
      const text = cue.text.trim();
      const normalized = text.replace(/[\s\p{P}]/gu, "");
      if (previous && cue.start - previous.end >= 1.5) {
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
  $("#speechSrt").onclick = () => {
    const asset = selectedSpeechAsset();
    const cues = transcriptFor(asset)?.segments.filter(cue => cue.text.trim());
    if (!cues?.length) return;
    window.YH.subtitles.downloadSrt(cues, asset.name.replace(/\.[^.]+$/, ""));
  };
  $("#speechImport").onclick = () => $("#speechFile").click();
  $("#speechFile").onchange = async event => {
    const file = event.target.files[0], asset = selectedSpeechAsset();
    event.target.value = "";
    if (!file || !asset?.duration || speechBusy) return;
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("字幕文件请控制在 2 MB 内");
      const segments = window.YH.subtitles.parseSrt(await file.text(), asset.duration);
      if (asset !== selectedSpeechAsset() || speechBusy) return;
      if (transcriptFor(asset) && !confirm("用导入的 SRT 替换当前字幕？")) return;
      window.YH.founder.sourceChanged(asset.id);
      asset.offlineTranscript = {model: "SRT", segments};
      asset.speechError = "";
      state.captionsEnabled = true;
      showSpeechLines();
      renderTimeline();
    } catch (error) { $("#speechStatus").textContent = error.message; }
  };
  $("#speechRun").onclick = async () => {
    const asset = selectedSpeechAsset();
    if (!asset || speechBusy) return;
    if (!asset.file) return toast("请先为这个素材重新选择本地文件");
    if (asset.offlineTranscript && !confirm("重新识别将替换这段素材已编辑的字幕，继续吗？")) return;
    speechBusy = true;
    asset.speechError = "";
    showSpeechLines();
    try {
      const response = await fetch("/api/offline-transcript", { method: "POST",
        headers: { "X-Whisper-Model": $("#speechModel").value }, body: asset.file });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "转写失败");
      if (!transcriptFor({offlineTranscript: result})) {
        asset.speechError = "未识别到有效原声，保留现有字幕";
        return;
      }
      window.YH.founder.sourceChanged(asset.id);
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
    if (!asset.url) return toast("请先为这个素材重新选择本地文件");
    auditionEnd = end;
    if (els.previewVideo.src !== asset.url) els.previewVideo.src = asset.url;
    els.previewVideo.currentTime = start;
    els.previewPlaceholder.classList.add("hidden");
    els.previewVideo.play().catch(() => {});
  }

  function addAssetToTimeline(assetId) {
    const asset = state.assets.find(item => item.id === assetId);
    if (!asset) return;
    if (!asset.file) return toast("请先为这个素材重新选择本地文件");
    remember();
    const best = asset.analysis?.segments?.[0];
    const maxDuration = Math.max(1, Math.min(asset.duration || 5, 6));
    state.timeline.push({ id: uid(), assetId, name: asset.name, start: best?.start ?? 0, end: best?.end ?? maxDuration, locked: false, reason: best ? "本地视觉分析推荐片段" : "人工添加" });
    renderTimeline(); resetProgram(false);
    toast("镜头已添加到时间线");
  }

  async function analyzeAsset(asset) {
    if (asset.status === "ready") return asset.analysis;
    if (!asset.file) throw new Error("请先为这个素材重新选择本地文件");
    asset.status = "analyzing"; renderAssets(); updateAnalysisBoard(`${asset.name}：读取视频帧`);
    const result = await window.YH.visionAnalysis.analyze(asset, (current, total) =>
      updateAnalysisBoard(`${asset.name}：分析第 ${current}/${total} 帧`));
    asset.thumbnail = result.thumbnail;
    asset.analysis = result.analysis;
    asset.status = "ready"; renderAssets(); updateAnalysisBoard(`${asset.name}：分析完成，推荐 ${asset.analysis.segments.length} 个片段`); return asset.analysis;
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
    updateCoverage();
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
      if (models.includes("Basic")) $("#speechModel").value = "Basic";
      refreshSpeechAssets();
      els.apiState.textContent = state.aiStatus.aiConfigured ? (state.aiStatus.mockMode ? "AI 联调模式" : "已配置云端模型") : "本地模式";
      els.apiDetail.textContent = state.aiStatus.aiConfigured ? "云端语义识别与转写已就绪" : "设置 AI_API_KEY 后启用菜品、人物、动作和语音识别";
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
    if (!transcriptFor({offlineTranscript: asset.offlineTranscript})) window.YH.founder.sourceChanged(asset.id);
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
      const clean = withoutInterview(state.brief, window.YH.founder.recheck());
      state.script = generateScript(state.brief);
      if (clean.sellingPoint !== state.brief.sellingPoint) state.script.unquoted = generateScript(clean);
      renderScript(); saveLocal(); updateAnalysisBoard();
    }
    if (state.assets.some(asset => asset.status !== "ready")) { toast("先进行本地内容分析，再生成合理选段"); await analyzeAll(); }
    if (state.timeline.some(clip => clip.locked && !(clip.interview && state.script.interview))) return toast("请先解除镜头锁定再重新粗剪");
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
    const matched = state.script.storyCues ? window.YH.director.matchStory(candidates, state.script, state.assets) : [];
    const picks = matched.length ? matched : selected;
    state.timeline = picks.map((pick, index) => {
      if (pick.interview) return interviewClip(pick.interview);
      const moment = pick.asset.semantic?.moments?.find(m => m.time >= pick.start && m.time < pick.end);
      return { id: uid(), assetId: pick.asset.id, name: pick.asset.name, start: pick.start,
        end: index || matched.length ? pick.end : Math.min(pick.end, pick.start + 1.8),
        focus: moment?.focus || "center", locked: false,
        // 保留匹配时的素材区间；后续裁剪、分割和调序不应重排整份剧本。
        ...(state.script.storyCues ? { storyMatch: pick.shot
          ? { name: pick.shot, start: pick.start, end: pick.end } : null } : {}),
        reason: [pick.shot, pick.semanticLabel, `质量 ${pick.score}`].filter(Boolean).join(" · ") };
    });
    state.suggestions = [
      { id: uid(), type: "节奏", title: "压缩开场停顿", text: "前三秒建议使用动作最强的镜头，并将单镜头控制在 1.5 秒以内。", action: "speed-opening", status: "open" },
      { id: uid(), type: "品牌", title: "保留一处人物温度", text: "在连续菜品特写后加入主理人或厨师镜头，避免成片像普通菜品广告。", action: "lock-character", status: "open" },
      { id: uid(), type: "字幕", title: "生成重点字幕", text: `建议将“${state.script.hook}”作为开场字幕，品牌名在结尾停留。`, action: "captions", status: "open" }
    ];
    state.captionsEnabled = true; renderTimeline(); renderCaptions(); renderSuggestions(); resetProgram(true);
    const missing = state.script.storyCues ? state.script.shots.filter(s => !matched.some(c => c.shot === s.name)) : [];
    if (missing.length) updateAnalysisBoard(`建议补拍：${missing.map(s => s.name).join("、")}`);
    toast(matched.length ? `已匹配 ${matched.length} 个镜头，待补 ${missing.length} 场` : `已按内容质量生成 ${state.timeline.length} 个片段`);
  }

  // 粗剪中途抛错时给出可读提示：直接绑定 async 函数会把异常吞成未处理的 Promise rejection。
  $("#autoCutBtn").addEventListener("click", () => autoCut().catch(error => toast(`智能成片失败：${error.message}`)));
  $("#clearTimelineBtn").addEventListener("click", () => {
    if (!state.timeline.length) return;
    remember(); stopProgram(); state.timeline = []; state.suggestions = []; state.selectedClipId = null; renderTimeline(); renderSuggestions(); resetProgram(false); toast("时间线已清空，可撤销恢复");
  });

  function clipDuration(clip) { return Math.max(.1, clip.end - clip.start); }
  function totalDuration() { return state.timeline.reduce((sum, clip) => sum + clipDuration(clip), 0); }

  function updateCoverage() {
    // 剧本可能来自导入文件或本地存档：分镜不是数组时不能让它打断启动流程。
    const shots = Array.isArray(state.script?.shots) ? state.script.shots : [];
    const matched = new Set(state.timeline.map(c => c.storyMatch?.name).filter(Boolean));
    const count = shots.filter(shot => matched.has(shot.name)).length;
    els.coverageScore.textContent = shots.length ? `${Math.round(100 * count / shots.length)}%` : "0%";
    els.coverageScore.title = `已匹配 ${count} / ${shots.length} 场`;
  }

  function notifyTimeline() {
    invalidateSubtitles();
    updateCoverage();
    document.dispatchEvent(new CustomEvent("yh:timeline-change"));
  }
  const resetCutaways = window.YH.cutaways.init(state, (selected, revokedId) => {
    // Undo unrelated edits without restoring a superseded or withdrawn insert.
    if (revokedId) {
      for (const clip of state.timeline) {
        if (clip.cutaway?.id === revokedId) clip.cutaway = null;
      }
    }
    updateHistory(timeline => timeline.map(clip => {
      if (revokedId && clip.cutaway?.id === revokedId) return {...clip, cutaway: null};
      return selected && clip.id === selected.id ? {...clip, cutaway: selected.cutaway} : clip;
    }));
    document.dispatchEvent(new Event("yh:cutaway-change"));
    notifyTimeline();
    updateProgramUI();
  }, previewAsset);

  let subtitleVersion = 0;
  let subtitleCache = { version: -1, cues: [] };
  function invalidateSubtitles() { subtitleVersion++; }

  function updateTimelineClipClasses() {
    const nodes = els.videoTrack.querySelectorAll(".timeline-clip");
    nodes.forEach((node, idx) => {
      const id = node.dataset.id;
      node.classList.toggle("is-selected", state.selectedClipId === id);
      node.classList.toggle("is-playing", state.program.clipIndex === idx && state.program.playing);
    });
  }

  function updateTimelineZoom() {
    const nodes = els.videoTrack.querySelectorAll(".timeline-clip");
    if (nodes.length !== state.timeline.length) return renderTimeline();
    for (let i = 0; i < nodes.length; i++) {
      const width = Math.max(54, clipDuration(state.timeline[i]) * state.timelineZoom);
      nodes[i].style.width = `${width}px`;
    }
    const head = $("#playhead");
    if (head && state.timeline.length) {
      const total = totalDuration();
      const current = clamp(state.program.currentTime, 0, total || 0);
      head.style.left = `${12 + current * state.timelineZoom + state.program.clipIndex * 3}px`;
    }
  }

  function renderTimeline() {
    invalidateSubtitles();
    const total = totalDuration();
    els.timelineMeta.textContent = `总时长 ${formatTime(total)} · ${state.timeline.length} 个片段`;
    if (!state.timeline.length) {
      els.videoTrack.innerHTML = '<div class="track-empty">分析素材后点击“根据内容智能成片”，或从素材库手动添加</div>';
      els.captionTrack.innerHTML = "<span>尚未生成字幕轨</span>";
      els.clipInspector.classList.add("hidden");
      updateProgramUI(); notifyTimeline(); return;
    }
    const assetsById = new Map(state.assets.map(item => [item.id, item]));
    els.videoTrack.innerHTML = state.timeline.map((clip, idx) => {
      const asset = assetsById.get(clip.assetId);
      const width = Math.max(54, clipDuration(clip) * state.timelineZoom);
      return `<div class="timeline-clip ${clip.locked ? "is-locked" : ""} ${state.selectedClipId === clip.id ? "is-selected" : ""} ${state.program.clipIndex === idx && state.program.playing ? "is-playing" : ""}" style="width:${width}px" draggable="true" data-id="${esc(clip.id)}">
        ${asset?.thumbnail ? `<img src="${asset.thumbnail}" alt="" />` : ""}<div><b>${esc(clip.name)}</b><small>${clip.start.toFixed(1)}s – ${clip.end.toFixed(1)}s · ${esc(clip.reason || "人工片段")}</small></div></div>`;
    }).join("");
    $$(".timeline-clip", els.videoTrack).forEach(node => {
      node.addEventListener("click", () => {
        state.selectedClipId = node.dataset.id;
        const index = state.timeline.findIndex(c => c.id === node.dataset.id);
        updateTimelineClipClasses();
        renderInspector();
        seekProgram(globalStartOf(index), false);
      });
      node.addEventListener("dragstart", () => { state.draggedClipId = node.dataset.id; });
      node.addEventListener("dragend", () => { state.draggedClipId = null; });
      node.addEventListener("dragover", event => event.preventDefault());
      node.addEventListener("drop", event => {
        event.preventDefault();
        const dragged = state.draggedClipId;
        state.draggedClipId = null;
        if (!dragged || dragged === node.dataset.id) return;
        const from = state.timeline.findIndex(c => c.id === dragged), to = state.timeline.findIndex(c => c.id === node.dataset.id);
        if (from < 0 || to < 0) return;
        remember();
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
      <label>镜头用途 <select id="clipRole"></select></label>
      <span>${esc(clip.reason || "人工选段")}</span><button id="previewClip">在成片中预览</button><button id="lockClip">${clip.locked ? "解除锁定" : "锁定片段"}</button><button id="deleteClip" class="danger">删除</button>`;
    const roles = $("#clipRole");
    roles.replaceChildren(new Option("自动", ""), ...window.YH.director.roles.map(role => new Option(role, role)));
    roles.value = clip.role || "";
    if (clip.interview) {
      for (const control of [roles, $("#trimStart"), $("#trimEnd"), $("#lockClip")]) control.disabled = true;
      $("#lockClip").textContent = "原话已锁定";
    }
    roles.onchange = () => { remember(); clip.role = roles.value; notifyTimeline(); };
    $("#trimStart").addEventListener("change", event => { remember(); clip.start = clamp(Number(event.target.value), 0, clip.end - .1); renderTimeline(); resetProgram(false); });
    $("#trimEnd").addEventListener("change", event => { remember(); clip.end = clamp(Number(event.target.value), clip.start + .1, asset?.duration || 999); renderTimeline(); resetProgram(false); });
    $("#previewClip").addEventListener("click", () => { const index = state.timeline.findIndex(item => item.id === clip.id); seekProgram(globalStartOf(index), true); });
    // 锁定与新增建议都进撤销历史：撤销时以显式操作回退，而不是让重做静默改回它们。
    $("#lockClip").addEventListener("click", () => { remember(); clip.locked = !clip.locked; renderTimeline(); toast(clip.locked ? "片段已锁定，AI 不会修改" : "已解除锁定"); });
    $("#deleteClip").addEventListener("click", () => deleteSelected());
  }

  function renderCaptions() {
    if (state.script?.storyCues || state.timeline.some(clip => transcriptFor(state.assets.find(asset => asset.id === clip.assetId)))) {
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

  let programLoadToken = 0;
  async function loadProgramClip(index, offset = 0, autoplay = false) {
    const clip = state.timeline[index], asset = clip && state.assets.find(item => item.id === clip.assetId);
    if (!clip || !asset?.url) return;
    const token = ++programLoadToken;
    state.program.switching = true; state.program.clipIndex = index;
    const target = clamp(clip.start + offset, clip.start, clip.end - .01);
    let failed = false;
    if (els.programVideo.src !== asset.url) {
      els.programVideo.src = asset.url;
      failed = await new Promise(resolve => {
        if (els.programVideo.readyState >= 1) return resolve(false);
        const onReady = () => { els.programVideo.removeEventListener("error", onError); resolve(false); };
        const onError = () => { els.programVideo.removeEventListener("loadedmetadata", onReady); resolve(true); };
        els.programVideo.addEventListener("loadedmetadata", onReady, { once: true });
        els.programVideo.addEventListener("error", onError, { once: true });
      });
    }
    if (token !== programLoadToken) return;
    if (failed) {
      state.program.switching = false; state.program.playing = false;
      updateProgramUI();
      return;
    }
    try { els.programVideo.currentTime = target; } catch {}
    state.program.currentTime = globalStartOf(index) + Math.max(0, target - clip.start);
    state.program.switching = false; els.programEmpty.classList.add("hidden");
    if (autoplay) { try { await els.programVideo.play(); state.program.playing = true; } catch { state.program.playing = false; } }
    else { els.programVideo.pause(); state.program.playing = false; }
    updateProgramUI(); updateTimelineClipClasses();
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
    if (state.script?.storyCues) {
      return window.YH.editor.getSubtitles().find(cue => cue.start <= time && time < cue.end)?.text || "";
    }
    const location = locateGlobal(time), clip = location && state.timeline[location.index], asset = clip && state.assets.find(item => item.id === clip.assetId);
    const transcript = transcriptFor(asset);
    if (transcript) {
      const t = clip.start + location.offset;
      return transcript.segments.find(cue => cue.start <= t && t < cue.end)?.text || "";
    }
    if (!state.script) return "";
    const ratio = time / Math.max(totalDuration(), 1);
    const brand = window.YH?.brand?.brand || {};
    const lines = state.script.captions && state.script.captions.length
      ? state.script.captions
      : [state.script.hook, brand.slogan || "今天开锅了", `${brand.name || "示例餐馆"} · 有烟火气的盐帮味`];
    const index = Math.min(lines.length - 1, Math.floor(ratio * lines.length));
    return lines[index];
  }

  function updateProgramUI() {
    const total = totalDuration(), current = clamp(state.program.currentTime, 0, total || 0);
    els.programTime.textContent = `${formatTime(current)}.${Math.floor(current % 1 * 10)}`;
    els.programDuration.textContent = `${formatTime(total)}.${Math.floor(total % 1 * 10)}`;
    els.programScrubber.max = Math.max(total, .01); els.programScrubber.value = current;
    window.YH.promo?.preview(current, total);
    els.programPlayBtn.textContent = state.program.playing ? "Ⅱ" : "▶";
    els.programStatus.textContent = state.timeline.length ? `${state.program.clipIndex + 1}/${state.timeline.length} · ${state.program.playing ? "正在播放" : "已暂停"}` : "等待生成时间线";
    const subtitle = currentSubtitle(current); els.programSubtitle.textContent = subtitle; els.programSubtitle.classList.toggle("hidden", !subtitle);
    const head = $("#playhead"); if (head && state.timeline.length) head.style.left = `${12 + current * state.timelineZoom + state.program.clipIndex * 3}px`;
  }

  els.programVideo.addEventListener("play", () => { state.program.playing = true; updateProgramUI(); updateTimelineClipClasses(); });
  els.programVideo.addEventListener("pause", () => { if (!state.program.switching) { state.program.playing = false; updateProgramUI(); updateTimelineClipClasses(); } });
  els.programVideo.addEventListener("timeupdate", () => {
    const clip = state.timeline[state.program.clipIndex]; if (!clip || state.program.switching) return;
    state.program.currentTime = globalStartOf(state.program.clipIndex) + clamp(els.programVideo.currentTime - clip.start, 0, clipDuration(clip)); updateProgramUI();
    if (state.program.playing && els.programVideo.currentTime >= clip.end - .055) {
      if (state.program.clipIndex < state.timeline.length - 1) loadProgramClip(state.program.clipIndex + 1, 0, true);
      else { stopProgram(); state.program.currentTime = totalDuration(); updateProgramUI(); }
    }
  });
  els.programVideo.addEventListener("ended", () => { if (!state.program.switching && state.program.clipIndex < state.timeline.length - 1) loadProgramClip(state.program.clipIndex + 1, 0, true); });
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
    if (state.timeline[index].interview) return toast("已确认的原话仅保留一次");
    remember(); const copy = { ...state.timeline[index], id: uid(), locked: false, reason: "复制片段" }; state.timeline.splice(index + 1, 0, copy); state.selectedClipId = copy.id; renderTimeline(); resetProgram(true); toast("片段已复制");
  }

  function splitAtPlayhead() {
    const location = locateGlobal(state.program.currentTime); if (!location) return toast("时间线上没有可分割片段");
    const clip = state.timeline[location.index], cut = clip.start + location.offset;
    if (clip.interview) return toast("请在采访整理中重新选句");
    if (cut - clip.start < .2 || clip.end - cut < .2) return toast("播放头距离片段边缘太近");
    remember(); const right = { ...clip, id: uid(), start: cut, reason: "播放头分割" }; clip.end = cut; state.timeline.splice(location.index + 1, 0, right); state.selectedClipId = right.id; renderTimeline(); resetProgram(true); toast("已在播放头处分割片段");
  }

  function restoreState(entry) {
    const parsed = JSON.parse(entry);
    state.timeline = parsed.timeline;
    state.suggestions = parsed.suggestions;
    state.selectedClipId = state.timeline.some(clip => clip.id === parsed.selectedClipId) ? parsed.selectedClipId : null;
    state.draggedClipId = null; // 快照里不含拖拽态，回退后必须清掉，否则会拖动已不存在的片段。
    renderTimeline(); renderSuggestions(); resetProgram(state.timeline.length > 0);
  }

  function undoTimeline() {
    if (!state.history.length) return toast("没有可撤销的操作");
    state.future.push(captureState());
    // 重做栈与撤销栈同源（每次撤销弹出一条历史），这里显式裁剪以守住 HISTORY_LIMIT 上限。
    if (state.future.length > HISTORY_LIMIT) state.future.shift();
    restoreState(state.history.pop());
    toast("已撤销上一步操作");
  }

  function redoTimeline() {
    if (!state.future.length) return toast("没有可重做的操作");
    state.history.push(captureState());
    if (state.history.length > HISTORY_LIMIT) state.history.shift();
    restoreState(state.future.pop());
    toast("已重做上一步操作");
  }

  $("#deleteSelectedBtn").addEventListener("click", deleteSelected); $("#duplicateBtn").addEventListener("click", duplicateSelected); $("#splitBtn").addEventListener("click", splitAtPlayhead);
  $("#undoBtn").addEventListener("click", undoTimeline);
  $("#redoBtn").addEventListener("click", redoTimeline);
  $("#timelineZoom").addEventListener("input", event => { state.timelineZoom = Number(event.target.value); updateTimelineZoom(); });

  function renderSuggestions() {
    if (!state.suggestions.length) {
      els.suggestionList.innerHTML = '<div class="assistant-intro"><b>我会在这里解释每次建议。</b><p>先导入素材并生成粗剪，我会根据剧本和时间线给出可执行的修改建议。</p></div>';
      return;
    }
    els.suggestionList.innerHTML = state.suggestions.map(s => `<article class="suggestion-card ${s.status !== "open" ? "is-resolved" : ""}" data-id="${esc(s.id)}">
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
    remember(); suggestion.id = uid(); suggestion.status = "open"; state.suggestions.unshift(suggestion); input.value = ""; renderSuggestions();
  });

  // 导出与导入共用同一份格式标识；tests/test_structure.py 会校验 version 与 yanhu.version.VERSION 一致。
  // 导入只比对主.次版本（0.4.x 互通）；升到 0.5 后会拒绝 0.4 导出的文件，需要重新导出。
  const PROJECT_FORMAT = { version: "0.4.1", engine: "yanhu-editor" };

  const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const isText = value => typeof value === "string";
  const isTime = value => Number.isFinite(value);
  // id 会写进 data-id 属性和 CSS 选择器：只放行 uid() 生成的字符集，导入文件里的引号与尖括号一律拒绝。
  const ID_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
  function checkId(value, label) {
    if (!isText(value) || !ID_PATTERN.test(value)) throw new Error(`${label}的 id 缺失或含非法字符`);
  }

  // 转写会被字幕、说话人识别和采访推荐直接消费，字段缺失会在渲染时抛错。
  function checkTranscript(source, label) {
    if (!isObject(source) || !Array.isArray(source.segments)) throw new Error(`${label}缺少 segments 数组`);
    source.segments.forEach((cue, index) => {
      if (!isObject(cue) || !isText(cue.text) || !isTime(cue.start) || !isTime(cue.end))
        throw new Error(`${label}第 ${index + 1} 段缺少文本或时间`);
      if (cue.speakerRole !== undefined && !isText(cue.speakerRole)) throw new Error(`${label}第 ${index + 1} 段的说话人无效`);
    });
  }

  function checkScriptShape(script, label) {
    if (!isObject(script)) throw new Error(`${label}应为对象`);
    if (!Array.isArray(script.shots) || script.shots.some(shot => !isObject(shot))) throw new Error(`${label}.shots 字段缺失或含无效分镜`);
    script.shots.forEach((shot, index) => {
      for (const key of ["start", "duration"]) {
        if (shot[key] !== undefined && !isTime(shot[key])) throw new Error(`${label}第 ${index + 1} 个分镜的 ${key} 应为数字`);
      }
      // name 会进 director.matchStory 的角色表查表：数组或对象会在粗剪时抛错，导入阶段就拦下。
      if (shot.name !== undefined && !isText(shot.name)) throw new Error(`${label}第 ${index + 1} 个分镜的 name 应为字符串`);
    });
    // 这些字段会直接进字幕与导出：类型错了要到成片渲染才抛错，导入阶段就要拦下。
    for (const key of ["hook", "voiceover", "music", "engine"]) {
      if (script[key] !== undefined && !isText(script[key])) throw new Error(`${label}.${key} 应为字符串`);
    }
    for (const key of ["tags", "captions", "storyCues", "checklist"]) {
      if (script[key] !== undefined && !Array.isArray(script[key])) throw new Error(`${label}.${key} 字段应为数组`);
    }
    if (script.captions?.some(text => !isText(text))) throw new Error(`${label}.captions 应为字符串数组`);
    if (script.checklist?.some(item => !isObject(item))) throw new Error(`${label}.checklist 应为对象数组`);
    script.storyCues?.forEach((cue, index) => {
      if (!isObject(cue) || !isText(cue.text) || !isTime(cue.start) || !isTime(cue.end))
        throw new Error(`${label}第 ${index + 1} 条字幕缺少文本或时间`);
    });
    if (script.compliance !== undefined && (!isObject(script.compliance) || !Array.isArray(script.compliance.hits)))
      throw new Error(`${label}.compliance.hits 字段应为数组`);
    if (script.publishing !== undefined) {
      if (!isObject(script.publishing) || !Array.isArray(script.publishing.titles)) throw new Error(`${label}.publishing.titles 字段应为数组`);
      if (script.publishing.hashtags !== undefined && !Array.isArray(script.publishing.hashtags))
        throw new Error(`${label}.publishing.hashtags 字段应为数组`);
    }
  }

  // unquoted 会在撤回授权后整体替换 script：它必须和顶层一样完整校验，且不能再带 unquoted 或采访引用，
  // 否则撤回后落盘与恢复的仍是未校验、未授权的那一份。
  function checkScript(script, label, nested = false) {
    checkScriptShape(script, label);
    if (script.unquoted !== undefined) {
      if (nested) throw new Error(`${label}不应再嵌套未引用版本（unquoted）`);
      checkScript(script.unquoted, `${label}.unquoted`, true);
    }
    if (script.interview !== undefined) {
      if (nested) throw new Error(`${label}不应包含采访引用`);
      const ref = script.interview;
      if (!isObject(ref)) throw new Error(`${label}.interview 应为对象`);
      if (ref.text !== undefined && !isText(ref.text)) throw new Error(`${label}.interview.text 应为字符串`);
      if (!isText(ref.assetId) || !isTime(ref.start) || !isTime(ref.end)) throw new Error(`${label}.interview 缺少素材或时间范围`);
      // 导入文件不带采访授权：必须能切到未引用版本，否则原话会留在分镜和字幕里。
      if (script.unquoted === undefined) throw new Error(`${label}含采访原话但缺少未引用版本（unquoted），无法在未授权状态下导入`);
    }
  }

  $("#exportBtn").addEventListener("click", () => {
    window.YH.founder.recheck();
    const exportData = {
      version: PROJECT_FORMAT.version, exportedAt: new Date().toISOString(), engine: PROJECT_FORMAT.engine,
      promotion: window.YH.promo.snapshot(),
      brief: state.brief, script: state.script,
      assets: state.assets.map(({ id, name, size, duration, type, status, analysis, semanticStatus, semantic, offlineTranscript }) => ({ id, name, size, duration, type, status, analysis, semanticStatus, semantic, offlineTranscript })),
      editDecisionList: state.timeline.map((clip, order) => ({ order, ...clip, duration: clipDuration(clip) })),
      suggestions: state.suggestions
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
    const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = `盐火剪辑项目-${new Date().toISOString().slice(0,10)}.json`; link.click(); URL.revokeObjectURL(link.href); toast("项目 JSON 已导出");
  });

  // 导入只还原导出文件里有的内容：策划、剧本、素材元数据、时间线与建议；素材文件需重新选择。
  function readProject(text) {
    let data;
    try { data = JSON.parse(text); }
    catch { throw new Error("文件不是有效的 JSON，请选择盐火导出的项目文件"); }
    if (!isObject(data)) throw new Error("文件内容不是项目对象");
    if (data.engine !== PROJECT_FORMAT.engine) throw new Error("不是盐火导出的项目文件（engine 字段不符）");
    if (!isText(data.version)) throw new Error("缺少 version 字段，无法确认文件版本");
    if (data.version.split(".").slice(0, 2).join(".") !== PROJECT_FORMAT.version.split(".").slice(0, 2).join("."))
      throw new Error(`项目版本 ${data.version} 与当前版本 ${PROJECT_FORMAT.version} 不匹配`);
    if (!isObject(data.brief)) throw new Error("缺少 brief 字段（策划信息）");
    for (const [key, value] of Object.entries(data.brief)) {
      if (value !== null && !isText(value)) throw new Error(`brief.${key} 字段应为字符串`);
    }
    // 目标时长会被字幕按比例换算：0、空串或 null 会让换算除零，字幕静默清空。
    const duration = data.brief.duration;
    if (duration !== undefined && (!isText(duration) || !/^\d+(\.\d+)?$/.test(duration) || Number(duration) <= 0))
      throw new Error("brief.duration 应为大于 0 的数字（秒）");
    // 平台决定包装面板的渠道：表单里没有的值会让渠道查找失败并中断导入。
    const platform = els.briefForm.elements.platform;
    if (data.brief.platform && platform && ![...platform.options].some(option => option.value === data.brief.platform))
      throw new Error(`brief.platform「${data.brief.platform}」不在可选平台列表中`);
    if (!Array.isArray(data.editDecisionList)) throw new Error("缺少 editDecisionList 字段（时间线）");
    const assets = data.assets ?? [], suggestions = data.suggestions ?? [];
    if (!Array.isArray(assets)) throw new Error("assets 字段应为数组");
    if (!Array.isArray(suggestions)) throw new Error("suggestions 字段应为数组");
    const assetIds = new Set();
    assets.forEach((asset, index) => {
      const at = `第 ${index + 1} 个素材`;
      if (!isObject(asset)) throw new Error(`${at}不是对象`);
      checkId(asset.id, at);
      if (asset.type !== undefined && !isText(asset.type)) throw new Error(`${at}的 type 字段应为字符串`);
      if (asset.analysis !== undefined && asset.analysis !== null) {
        const analysis = asset.analysis;
        if (!isObject(analysis) || !isTime(analysis.score) || !Array.isArray(analysis.tags) || !Array.isArray(analysis.segments))
          throw new Error(`${at}的 analysis 字段不完整`);
        analysis.segments.forEach((segment, order) => {
          if (!isObject(segment) || !isTime(segment.start) || !isTime(segment.end))
            throw new Error(`${at}第 ${order + 1} 个推荐片段缺少时间范围`);
          for (const key of ["score", "motion"]) {
            if (segment[key] !== undefined && !isTime(segment[key])) throw new Error(`${at}第 ${order + 1} 个推荐片段的 ${key} 应为数字`);
          }
        });
      }
      if (asset.semantic !== undefined && asset.semantic !== null) {
        const semantic = asset.semantic;
        if (!isObject(semantic)) throw new Error(`${at}的 semantic 字段应为对象`);
        for (const key of ["tags", "moments", "story_roles"]) {
          if (semantic[key] !== undefined && !Array.isArray(semantic[key])) throw new Error(`${at}的 semantic.${key} 应为数组`);
        }
        semantic.moments?.forEach((moment, order) => {
          if (!isObject(moment) || !isTime(moment.time)) throw new Error(`${at}第 ${order + 1} 个精彩时刻缺少时间`);
        });
        if (semantic.transcript !== undefined && semantic.transcript !== null) checkTranscript(semantic.transcript, `${at}的 semantic.transcript`);
      }
      if (asset.offlineTranscript !== undefined && asset.offlineTranscript !== null) checkTranscript(asset.offlineTranscript, `${at}的 offlineTranscript`);
      assetIds.add(asset.id);
    });
    const clips = data.editDecisionList.map((clip, index) => {
      const at = `时间线第 ${index + 1} 段`;
      if (!isObject(clip)) throw new Error(`${at}不是对象`);
      checkId(clip.id, at);
      if (!isText(clip.assetId) || !assetIds.has(clip.assetId)) throw new Error(`${at}引用了不存在的素材`);
      if (!isTime(clip.start) || !isTime(clip.end) || clip.end <= clip.start) throw new Error(`${at}的入点或出点无效`);
      if (clip.role !== undefined && !isText(clip.role)) throw new Error(`${at}的镜头用途应为字符串`);
      if (clip.interview !== undefined && clip.interview !== null) {
        if (!isObject(clip.interview) || !Array.isArray(clip.interview.parts)) throw new Error(`${at}的采访信息缺少 parts`);
        clip.interview.parts.forEach((part, order) => {
          if (!isObject(part) || !isText(part.text) || !isTime(part.start) || !isTime(part.end))
            throw new Error(`${at}的采访第 ${order + 1} 句缺少文本或时间`);
        });
      }
      if (clip.cutaway !== undefined && clip.cutaway !== null) {
        const cutaway = clip.cutaway;
        if (!isObject(cutaway) || !isText(cutaway.asset) || !isTime(cutaway.start) || !isTime(cutaway.duration) || !isTime(cutaway.at))
          throw new Error(`${at}的配画信息不完整`);
      }
      if (clip.storyMatch !== undefined && clip.storyMatch !== null
        && (!isObject(clip.storyMatch) || !isTime(clip.storyMatch.start) || !isTime(clip.storyMatch.end)))
        throw new Error(`${at}的分镜匹配信息不完整`);
      const restored = { ...clip };
      delete restored.order;
      delete restored.duration;
      // 配画登记不在导出范围：导入后登记表是空的，面板里没有撤回入口，直接丢弃。
      delete restored.cutaway;
      return restored;
    });
    suggestions.forEach((item, index) => {
      if (!isObject(item)) throw new Error(`第 ${index + 1} 条建议不是对象`);
      checkId(item.id, `第 ${index + 1} 条建议`);
    });
    const script = data.script ?? null;
    if (script !== null) checkScript(script, "script");
    return { brief: data.brief, script, assets, clips, suggestions };
  }

  function syncBriefForm() {
    Object.entries(state.brief).forEach(([key, value]) => { if (els.briefForm.elements[key]) els.briefForm.elements[key].value = value ?? ""; });
  }

  function renderProject(reload = false) {
    if (state.script) renderScript();
    else showEmptyScript();
    updatePreviewRatio();
    els.captionTrack.replaceChildren();
    renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(reload);
  }

  // 先整体装入并渲染，成功后才清空旧模块状态；渲染中途失败则整体回滚，避免半个工程覆盖当前项目。
  function applyProject(project) {
    scriptRevision++;
    const previous = { brief: state.brief, script: state.script, assets: state.assets, timeline: state.timeline,
      suggestions: state.suggestions, selectedClipId: state.selectedClipId, history: state.history, future: state.future,
      captionsEnabled: state.captionsEnabled, draggedClipId: state.draggedClipId };
    // 采访原话与配画必须丢弃：先在赋入 state 与首次渲染前剥离未授权内容，避免模块重置失败时残留 DOM。
    const tainted = project.clips.some(clip => clip.interview) || Boolean(project.script?.interview || project.script?.unquoted);
    const words = project.script?.interview?.text
      || project.clips.flatMap(clip => clip.interview?.parts?.map(part => part.text) || []).join("");
    const safeScript = tainted ? (project.script?.unquoted || null) : project.script;
    const safeClips = tainted ? project.clips.filter(clip => !clip.interview) : project.clips;
    try {
      stopProgram();
      state.assets = project.assets.map(asset => ({
        id: asset.id, name: String(asset.name ?? "未命名素材"), size: Number(asset.size) || 0,
        duration: Number(asset.duration) || 0, type: asset.type || "video",
        status: asset.status === "ready" && asset.analysis ? "ready" : "pending",
        analysis: asset.analysis || null,
        semanticStatus: asset.semanticStatus === "ready" && asset.semantic ? "ready" : "pending",
        semantic: asset.semantic || null, offlineTranscript: asset.offlineTranscript || null,
        file: null, url: "", thumbnail: ""
      }));
      state.brief = { ...initialBrief, ...project.brief };
      state.script = safeScript;
      state.timeline = safeClips;
      state.suggestions = project.suggestions;
      state.selectedClipId = null;
      state.history = [];
      state.future = [];
      state.captionsEnabled = true;
      state.draggedClipId = null;
      syncBriefForm();
      renderProject();
    } catch (error) {
      Object.assign(state, previous);
      syncBriefForm();
      let rerender = null;
      try { renderProject(state.timeline.length > 0); } catch (failure) { rerender = failure; }
      const failure = new Error(`导入失败，当前项目未改动：${error.message}${rerender ? `（恢复旧工程时出错：${rerender.message}）` : ""}`);
      failure.rolledBack = true;
      throw failure;
    }
    previous.assets.forEach(asset => { if (asset.url) URL.revokeObjectURL(asset.url); });
    // 预览区仍指向已回收的旧素材：清掉画面，避免把上一工程的镜头当成新工程。
    auditionEnd = null;
    els.previewVideo.pause();
    els.previewVideo.removeAttribute("src");
    els.previewVideo.load();
    els.previewPlaceholder.classList.remove("hidden");
    let failure = null;
    const attempt = run => { try { run(); } catch (error) { failure = failure || error; } };
    attempt(() => window.YH.founder.reset());
    attempt(() => resetCutaways());
    attempt(() => window.YH.studio.reset());
    attempt(() => window.YH.promo.reset());
    if (tainted) attempt(() => { window.YH.editor.withdrawInterview(words); syncBriefForm(); });
    attempt(() => saveLocal());
    if (failure) throw failure;
    return tainted;
  }

  function needsFile(assetId) {
    const asset = state.assets.find(item => item.id === assetId);
    return Boolean(asset) && !asset.file;
  }

  let pendingAssetId = null;
  function pickAssetFile(assetId) {
    pendingAssetId = assetId;
    $("#missingAssetFile").click();
  }

  $("#missingAssetFile").addEventListener("change", event => {
    const file = event.target.files[0], asset = state.assets.find(item => item.id === pendingAssetId);
    event.target.value = "";
    pendingAssetId = null;
    if (!file || !asset) return;
    if (!(file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name))) return toast("请选择浏览器可播放的视频文件");
    const url = URL.createObjectURL(file), probe = document.createElement("video");
    probe.preload = "metadata"; probe.muted = true; probe.src = url;
    probe.onloadedmetadata = () => {
      if (asset.url) URL.revokeObjectURL(asset.url);
      const duration = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : asset.duration;
      const drift = Math.abs(duration - asset.duration) > .5;
      Object.assign(asset, {file, url, size: file.size, type: file.type || asset.type, duration});
      renderAssets(); renderTimeline(); resetProgram(false);
      const notes = [`已补回 ${asset.name}`];
      if (drift) notes.push("时长与原素材不一致");
      const beyond = state.timeline.filter(clip => clip.assetId === asset.id && clip.end > duration + .05).length;
      if (beyond) notes.push(`${beyond} 个片段的出点超出新时长，请检查片段范围`);
      toast(notes.join("，"));
    };
    probe.onerror = () => { URL.revokeObjectURL(url); toast("无法读取这个视频文件，请更换文件"); };
  });

  $("#importBtn").addEventListener("click", () => $("#importFile").click());
  $("#importFile").addEventListener("change", async event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (state.analysisRunning || state.semanticRunning) return toast("正在分析素材，请等待分析结束后再导入");
    let project;
    try { project = readProject(await file.text()); }
    catch (error) { return toast(error.message); }
    if (!confirm("导入会替换当前项目的素材、时间线、剧本和建议，并重置采访授权、配画登记、包装与品牌短片；文件里的采访片段与配画会被丢弃，需重新授权；配乐与精剪设置沿用当前值。确定继续吗？")) return;
    let tainted = false;
    try { tainted = applyProject(project); }
    catch (error) { return toast(error.rolledBack ? error.message : `工程已导入，但收尾步骤出错：${error.message}`); }
    const notes = [];
    const missing = state.assets.filter(asset => !asset.file).length;
    if (missing) notes.push(`${missing} 个素材需重新选择文件`);
    if (tainted) notes.push("采访片段与配画已丢弃，需重新授权");
    toast(notes.length ? `已导入工程，${notes.join("；")}` : "已导入工程");
  });

  $("#newProjectBtn").addEventListener("click", () => {
    if (!confirm("确定新建项目？当前素材与时间线会被清空。")) return;
    scriptRevision++;
    window.YH.promo.reset();
    resetCutaways();
    window.YH.founder.reset();
    window.YH.studio.reset();
    $("#musicFile").value = "";
    $("#ambienceFile").value = "";
    $("#ambienceGain").value = "24";
    $("#ambienceStart").value = "0";
    $("#soundBridge").checked = false;
    $("#chapterTransition").value = "cut";
    $("#directEdit").checked = false;
    $("#scoreMode").value = "file";
    $("#musicFile").disabled = false;
    $("#motionPush").checked = false;
    $("#musicGain").value = "20";
    $("#musicDuck").checked = true;
    state.assets.forEach(asset => URL.revokeObjectURL(asset.url));
    stopProgram(); Object.assign(state, { brief: { ...initialBrief }, script: null, assets: [], timeline: [], suggestions: [], selectedClipId: null, history: [], future: [], analysisRunning: false, captionsEnabled: false, program: { playing: false, currentTime: 0, clipIndex: 0, raf: 0, switching: false } });
    Object.entries(initialBrief).forEach(([key, value]) => { els.briefForm.elements[key].value = value; });
    els.scriptEmpty.classList.remove("hidden"); els.scriptOutput.classList.add("hidden"); els.scriptMeta.textContent = "等待生成";
    renderAssets(); renderTimeline(); renderSuggestions(); updateAnalysisBoard(); resetProgram(false); localStorage.removeItem("yanhu-project"); toast("已创建空白项目");
  });

  $$(".step").forEach(step => step.addEventListener("click", () => document.querySelector(`#${step.dataset.target}`).scrollIntoView()));
  const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { $$(".step").forEach(s => s.classList.toggle("is-active", s.dataset.target === entry.target.id)); } }), { rootMargin: "-25% 0px -65%", threshold: 0 });
  $$(".workspace-section").forEach(section => observer.observe(section));

  // 键盘聚焦步骤时把它连同焦点环完整滚进可视区。浏览器只在元素完全不可见时才滚动，
  // 半露的步骤（如 375px 下的第 04 步，只露 21px）不触发滚动，右半圈焦点环会被
  // .steps 的右边缘裁掉。scroll-margin / scroll-padding 都改变不了这个判定（跨宽度实测）。
  const stepsNav = document.querySelector(".steps");
  stepsNav?.addEventListener("focusin", event => {
    const step = event.target.closest?.(".step");
    if (!step || !stepsNav.contains(step)) return;
    const ring = 8; // 焦点环 2px 描边 + 2px 外偏移，再留 4px 余量
    const navBox = stepsNav.getBoundingClientRect();
    const stepBox = step.getBoundingClientRect();
    const navRight = navBox.left + stepsNav.clientWidth;
    let delta = 0;
    if (stepBox.right + ring > navRight) delta = stepBox.right + ring - navRight;
    else if (stepBox.left - ring < navBox.left) delta = -(navBox.left - (stepBox.left - ring));
    if (delta) stepsNav.scrollLeft = Math.max(0, stepsNav.scrollLeft + delta);
  });

  document.addEventListener("keydown", event => {
    if (event.target.closest?.("#studio")) return;
    const editing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((event.ctrlKey || event.metaKey) && !editing) {
      const key = event.key.toLowerCase();
      if (key === "y" || (key === "z" && event.shiftKey)) { event.preventDefault(); redoTimeline(); }
      else if (key === "z") { event.preventDefault(); undoTimeline(); }
    }
    if (event.code === "Space" && !editing) { event.preventDefault(); els.programPlayBtn.click(); }
    if ((event.key === "Delete" || event.key === "Backspace") && !editing) deleteSelected();
  });

  // 对外的数据桥：品牌层、菜单模块、渲染面板通过它读取当前项目状态
  window.YH = window.YH || {};
  function interviewClip(ref) {
    return {id: uid(), assetId: ref.assetId, name: ref.name, start: ref.start, end: ref.end,
      role: "采访", locked: true, interview: ref, reason: `已确认 · ${ref.source}`,
      storyMatch: {name: "选择", start: ref.start, end: ref.end}};
  }

  window.YH.editor = {
    withdrawInterview(words) {
      scriptRevision++;
      state.brief = withoutInterview(state.brief, words);
      const affected = state.timeline.some(clip => clip.interview);
      updateHistory(timeline => timeline.filter(clip => !clip.interview));
      if (state.script?.unquoted) {
        state.script = state.script.unquoted;
        renderScript();
      }
      if (affected) {
        stopProgram();
        state.timeline = state.timeline.filter(clip => !clip.interview);
        resetProgram(state.timeline.length > 0);
      }
      renderTimeline();
      document.dispatchEvent(new CustomEvent("yh:interview-withdrawn", {detail: words}));
      if (words) saveLocal();
    },
    useStory(brief, script) {
      scriptRevision++;
      const clips = state.timeline.filter(c => !c.interview);
      if (script.interview) {
        if (clips.length >= 32 || clips.reduce((sum, c) => sum + clipDuration(c), 0) + script.interview.end - script.interview.start > 180) {
          toast("请为采访留出时间，成片上限为 32 段、180 秒");
          return false;
        }
        const at = clips.findIndex(c => ["手艺", "传递", "三店", "落点"].includes(c.storyMatch?.name));
        const clip = interviewClip(script.interview);
        clips.splice(at < 0 ? clips.length : at, 0, clip);
        state.selectedClipId = clip.id;
      }
      if (script.interview || state.timeline.some(c => c.interview)) {
        updateHistory(timeline => timeline.filter(c => !c.interview));
        stopProgram();
        state.timeline = clips;
        resetProgram(clips.length > 0);
      }
      state.brief = {...getBrief(), ...brief};
      for (const [key, value] of Object.entries(state.brief)) {
        if (els.briefForm.elements[key]) els.briefForm.elements[key].value = value;
      }
      state.script = script;
      state.captionsEnabled = true;
      renderScript();
      updatePreviewRatio();
      updateAnalysisBoard();
      renderTimeline();
      saveLocal();
      return true;
    },
    getTimeline() {
      return state.timeline.map(clip => ({
        id: clip.id, assetId: clip.assetId, name: clip.name,
        start: clip.start, end: clip.end, locked: clip.locked, focus: clip.focus,
        role: clip.role, scene: clip.storyMatch?.name, interview: clip.interview, cutaway: clip.cutaway
      }));
    },
    getAssets() {
      return state.assets.map(asset => ({
        id: asset.id, name: asset.name, file: asset.file,
        duration: asset.duration, semantic: asset.semantic, transcript: transcriptFor(asset)
      }));
    },
    getScript() { return state.script; },
    getProjectTitle() {
      const brand = window.YH?.brand?.brand || {};
      return `${brand.name || "盐火"}-${state.brief.style || "宣传片"}-${new Date().toISOString().slice(0, 10)}`;
    },
    getSubtitles() {
      if (subtitleCache.version !== subtitleVersion) {
        subtitleCache = { version: subtitleVersion, cues: window.YH.subtitles.project(state, totalDuration(), clipDuration) };
      }
      return subtitleCache.cues;
    },
    totalDuration
  };

  // 本地存档可能来自旧版本或被手工改过：先校验再装入，坏存档丢弃并自愈，不能让它打断整页启动。
  function restore() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("yanhu-project")); }
    catch { saved = null; }
    if (isObject(saved?.brief)) {
      const brief = { ...initialBrief, ...saved.brief };
      const seconds = Number(brief.duration);
      if (!Number.isFinite(seconds) || seconds <= 0) brief.duration = initialBrief.duration;
      state.brief = brief;
      Object.entries(brief).forEach(([key, value]) => { if (els.briefForm.elements[key]) els.briefForm.elements[key].value = value ?? ""; });
    }
    if (saved?.script) {
      let problem = null;
      try { checkScript(saved.script, "本地保存的剧本"); }
      catch (error) { problem = error; }
      // 存档里若还留着未引用版本，一律按未引用版本恢复：未授权原话不能回到剧本面板。
      if (!problem) {
        try { state.script = saved.script.unquoted || saved.script; renderScript(); }
        catch (error) { problem = error; }
      }
      if (problem) {
        state.script = null;
        showEmptyScript();
        try { localStorage.setItem("yanhu-project", JSON.stringify({ brief: state.brief, script: null })); } catch {}
        console.warn(`[盐火] 已丢弃无法校验的本地剧本：${problem.message}`);
        toast("本地保存的剧本已损坏，已丢弃，请重新生成剧本");
      }
    }
    const step = (label, run) => { try { run(); } catch (error) { console.warn(`[盐火] 启动步骤「${label}」失败：${error.message}`); } };
    step("预览画幅", updatePreviewRatio);
    step("素材库", renderAssets);
    step("时间线", renderTimeline);
    step("建议", renderSuggestions);
    step("分析面板", updateAnalysisBoard);
    step("成片预览", () => resetProgram(false));
    step("AI 状态", checkAiStatus);
  }
  restore();
  notifyTimeline();
})();
