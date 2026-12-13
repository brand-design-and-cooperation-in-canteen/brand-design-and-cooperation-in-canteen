(() => {
  const { $, $$, formatTime } = window.YH.utils;
  const interview = $("#filmInterview"), source = $("#filmSource"), consent = $("#filmConsent");
  const store = $("#filmStore"), play = $("#filmPlay"), speed = $("#filmSpeed");
  const raw = $("#interviewRaw"), extract = $("#extractQuotes"), quoteStatus = $("#quoteStatus");
  let extraction, selected, approval;
  function approvedQuote() {
    if (!approval || !consent.checked || approval.source !== source.value.trim() || approval.text !== interview.value.trim()) return "";
    return approval.text;
  }
  function recheck() {
    if (approval && !approvedQuote()) withdraw();
    return approvedQuote();
  }
  function clearQuotes() {
    extraction?.abort();
    extraction = null;
    extract.disabled = false;
    $("#quoteList").replaceChildren();
    quoteStatus.textContent = "";
  }
  raw.oninput = clearQuotes;
  extract.onclick = async () => {
    if (!raw.value.trim()) return quoteStatus.textContent = "请先填写采访原文";
    clearQuotes();
    const controller = new AbortController();
    extraction = controller;
    extract.disabled = true;
    try {
      const status = await fetch("/api/status", {signal: controller.signal}).then(r => r.json());
      const cloud = status.aiConfigured && !status.mockMode;
      if (cloud && !confirm("本次整理将把采访原文发给已配置的模型服务，继续吗？")) return;
      quoteStatus.textContent = "正在整理…";
      const response = await fetch("/api/interview", {method: "POST", signal: controller.signal,
        headers: {"Content-Type": "application/json"}, body: JSON.stringify({text: raw.value, cloud})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "整理失败");
      quoteStatus.textContent = result.engine;
      for (const role of ["动机", "难关", "选择", "转折"]) {
        const quote = result.excerpts[role];
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${role} · ${quote || "待补访"}`;
        button.disabled = !quote;
        button.onclick = () => {
          const next = interview.value + quote;
          if (next.length > interview.maxLength) return quoteStatus.textContent = "超过 60 字，请精简后再添加";
          interview.value = next;
          interview.dispatchEvent(new Event("input"));
        };
        $("#quoteList").append(button);
      }
    } catch (error) {
      if (!controller.signal.aborted) quoteStatus.textContent = error.message;
    } finally {
      if (extraction === controller) extract.disabled = false;
    }
  };
  const versions = {
    main: {title: "从三张台开始", ratio: "16:9", platform: "视频号", audience: "品牌介绍 · 给想开一家店的年轻人", question: "如果只摆得下三张台，你会把第一桌留给谁？"},
    store: {title: "这一桌，等谁来？", ratio: "16:9", platform: "视频号", audience: "门店候餐屏 · 静音可读，面向同桌家人", question: "下次来，你想给谁添一副碗筷？"},
    social: {title: "何世榴的三张桌子", ratio: "9:16", platform: "抖音", audience: "竖屏预告 · 给第一次听说何世榴的人", question: "这一桌，你想请谁来坐？"}
  };
  const locations = {
    品牌通用: "温江与自贡的门头交叉剪辑，切回同一张餐桌",
    温江店: "由温江店招牌向内跟拍，迎宾拉开一把椅子",
    院子店: "庭院远景转桌边近景，让树影落在桌布上",
    自贡店: "从自贡店门头切入后厨，跟着一盘菜出餐"
  };
  let mode = "main", shots = [], elapsed = 0, timer = null, lastTick = 0;

  function sequence(includeQuote = true) {
    const where = locations[store.value];
    const approved = includeQuote && approvedQuote();
    const intro = "俯拍三副碗筷，依次落桌。镜头抬起，找到今天的何世榴";
    const origin = "今天的主理人推开门，切到手绘的三张台平面图，标明示意";
    const voice = "固定中近景，主理人在工作间隙讲一次真事。问她当时最难的是什么，后来选了哪条路";
    const food = "跟拍她在灶边检查一道菜，接石榴红烧肉装盘特写，留住勺子碰盘的瞬间";
    const finale = "平视拍一双手把热菜放在桌心，给对面添一副碗筷。落版何世榴";
    const rows = {
      main: [
        [3, "开场", "三张台，能走多远？", intro, "三下碗筷声，先不铺乐"],
        [8, "起步", "何世榴起步的地方，三十平米，摆了三张台。", origin, "开门声转入厨房底噪"],
        [14, "选择", approved || "当初为什么开店？最难的时候，您做了什么选择？后来怎么样了？", voice, approved ? "保留本人原声和停顿" : "采访提问，待补主理人同期声"],
        [11, "手艺", "自贡盐帮的烈，川味的柔，怎么放到一桌？看她手里的这一勺。", food, "收锅铲声，音乐退后"],
        [10, "传递", "一道菜，从灶台走到餐桌，要经过多少双手？", "同一只盘子匹配剪辑，后厨递出，前厅接住，桌边停下", "跟拍报菜声，保留一句现场招呼"],
        [9, "三店", "十三年，从三张台到三家店。她把这一桌，做成了新派自贡菜。", where, "环境声过渡，主题旋律回归"],
        [5, "落点", "何世榴，让川味在时光里生长。", finale, "一声落筷，尾音留白"]
      ],
      store: [
        [5, "入席", "你眼前的这一桌，从三张台开始。", intro, "碗筷入画，字幕居中下方"],
        [7, "起步", "三十平米，三张台。那是何世榴的起点。", origin, "门响，留两拍"],
        [7, "上菜", "今天这道石榴红烧肉，想先夹给谁？", food, "盘子落桌，近景留足读字时间"],
        [6, "成长", "十三年，三家店，一桌新派自贡菜。", where, "用换景交代门店差异"],
        [5, "邀请", versions.store.question, finale, "落版后回到第一副碗筷，方便循环"]
      ],
      social: [
        [3, "悬念", "何世榴开第一家店时，", "从今天的餐桌切到何世榴，先让观众知道讲的是谁", "碗筷轻响，旁白直入"],
        [4, "起点", "三十平方米，只摆了三张桌子。", origin, "旋律留白，让三张桌子落在重拍"],
        [4, "成长", "十三年后，她开到了三家店。", where, "换景接门声，旋律展开"],
        [4, "记忆", "这一桌新派自贡菜，你想请谁？", "石榴红烧肉上桌，停在菜品与店名的同框画面", "尾音留白，音乐淡出"]
      ]
    };
    let start = 0;
    return rows[mode].map(([duration, name, line, direction, sound], index) => {
      const shot = {index: index + 1, start, duration, name, line, direction, sound,
        prompt: `${versions[mode].ratio}，纪实自然光，${direction}。${sound}。保留真实手部动作，人物用授权实拍，文字后期添加。`};
      start += duration;
      return shot;
    });
  }

  const total = () => shots.at(-1).start + shots.at(-1).duration;
  const position = () => shots.findIndex(shot => elapsed < shot.start + shot.duration);
  const range = shot => `${formatTime(shot.start)} 至 ${formatTime(shot.start + shot.duration)}`;
  function read() {
    const shot = shots[position()] || shots.at(-1);
    $("#filmClock").textContent = `${shot.name} · ${range(shot)}`;
    $("#filmLine").textContent = shot.line;
    $("#filmProgress").value = elapsed;
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    play.textContent = elapsed && elapsed < total() ? "继续提词" : "开始提词";
  }
  function seek(index) {
    elapsed = shots[Math.max(0, Math.min(index, shots.length - 1))].start;
    lastTick = performance.now();
    read();
  }
  play.onclick = () => {
    if (timer) return pause();
    window.YH.studio.stop();
    if (elapsed >= total()) seek(0);
    play.textContent = "暂停提词";
    lastTick = performance.now();
    timer = setInterval(() => {
      const now = performance.now();
      elapsed = Math.min(total(), elapsed + (now - lastTick) * Number(speed.value) / 1000);
      lastTick = now;
      read();
      if (elapsed >= total()) pause();
    }, 100);
  };
  $("#filmPrev").onclick = () => seek((position() < 0 ? shots.length : position()) - 1);
  $("#filmNext").onclick = () => seek(position() + 1);

  function cues(sequenceShots = shots) {
    return sequenceShots.flatMap(shot => {
      const lines = [];
      for (const clause of shot.line.split(/(?<=[，。！？；])/u)) {
        if (!clause) continue;
        if (lines.length && Array.from(lines.at(-1) + clause).length <= 14) {
          lines[lines.length - 1] += clause;
        } else {
          lines.push(...clause.match(/[\s\S]{1,14}/gu));
        }
      }
      let offset = 0;
      return lines.map(text => {
        const start = shot.start + shot.duration * offset / shot.line.length;
        offset += text.length;
        return {start, end: shot.start + shot.duration * offset / shot.line.length, text};
      });
    });
  }
  function refresh() {
    shots = sequence();
    elapsed = 0;
    pause();
    const version = versions[mode];
    $("#filmName").textContent = version.title;
    $("#filmAudience").textContent = version.audience;
    $("#filmProgress").max = total();
    $("#filmTip").textContent = "";
    consent.disabled = !interview.value.trim() || !source.value.trim();
    $("#filmCheck").textContent = mode !== "main" ? "采访原声用于 60 秒成长片。" : consent.checked ? "成长片采用已确认原话。" : "待补原话与出处，成长片使用采访提问。";
    $$("[data-film]").forEach(button => button.setAttribute("aria-pressed", button.dataset.film === mode));
    $("#filmList").replaceChildren(...shots.map(shot => {
      const row = document.createElement("button");
      row.type = "button";
      for (const text of [range(shot), shot.name, shot.line, shot.direction, shot.sound]) {
        const cell = document.createElement("span");
        cell.textContent = text;
        row.append(cell);
      }
      row.onclick = () => seek(shot.index - 1);
      return row;
    }));
    read();
  }
  function withdraw() {
    const words = approval?.text || "";
    approval = null;
    consent.checked = false;
    window.YH.editor.withdrawInterview(words);
    refresh();
  }
  function selectInterview(ref) {
    if (interview.value.trim() && !confirm("替换当前采访，重新确认出处和使用范围？")) return;
    withdraw();
    selected = ref;
    mode = "main";
    interview.value = ref.text;
    source.value = `${ref.name.slice(-72)} · ${ref.start.toFixed(2)}–${ref.end.toFixed(2)} 秒`;
    refresh();
    consent.scrollIntoView({block: "center"});
    consent.focus({preventScroll: true});
  }
  function sourceChanged(id, cue) {
    if (selected?.assetId !== id || (cue && (cue.end <= selected.start || cue.start >= selected.end))) return;
    selected = null;
    withdraw();
    interview.value = source.value = "";
    refresh();
    $("#filmCheck").textContent = "转写已更新，请重新选取原声。";
  }
  for (const field of [interview, source]) field.oninput = () => {
    if (field === interview) selected = null;
    if (consent.checked) withdraw();
    else refresh();
  };
  store.onchange = refresh;
  consent.onchange = () => {
    if (!consent.checked || !source.value.trim() || !interview.value.trim()) return withdraw();
    approval = {source: source.value.trim(), text: interview.value.trim()};
    refresh();
  };
  $$("[data-film]").forEach(button => button.onclick = () => { mode = button.dataset.film; refresh(); });
  function exportScript(internal) {
    const approved = recheck();
    const {title, ratio, audience, question} = versions[mode];
    const lines = [`# 何世榴 · ${title}`, `${total()} 秒 · ${ratio} · ${store.value} · ${audience}`,
      "", "主题：从三张餐台到三家门店，沿着主理人手上的动作，看一道菜如何交到更多人手里。",
      "资料：《何世榴》菜谱第 2 页（起点、十三年、三店、新派自贡菜），第 18 页（石榴红烧肉）。",
      mode === "main" && approved ? (internal ? `采访出处（使用者确认）：${source.value.trim()}` : "采访原话已确认。") : "采访待核：补首店动机、一次难关、具体选择及后果。旁白为创作稿。",
      "场景为拍摄设计。旧事示意需标明，人物与门店画面核签，音乐和素材留存许可，AI 辅助内容按实际标注。",
      "", ...shots.flatMap(shot => [`## ${range(shot)} · ${shot.name}`, shot.direction, `声音：${shot.sound}`, `台词：${shot.line}`, `分镜提示：${shot.prompt}`, ""]),
      `发布互动：${question}`, "系列：第一集讲起步，第二集跟一道菜，第三集跟一次传菜。各店换门头与员工原声。"];
    window.YH.subtitles.download(lines.join("\n"), `${title}-${store.value}${internal ? "-内部" : ""}.md`, "text/markdown;charset=utf-8");
  }
  $("#filmExport").onclick = () => exportScript(false);
  $("#filmInternal").onclick = () => exportScript(true);
  $("#filmSrt").onclick = () => { recheck(); window.YH.subtitles.downloadSrt(cues(), versions[mode].title); };
  $("#filmUse").onclick = () => {
    pause();
    const {title, ratio, platform, question} = versions[mode];
    const label = store.value === "品牌通用" ? "何世榴" : `何世榴 · ${store.value}`;
    const quote = mode === "main" ? recheck() : "";
    function scriptFor(shots) {
      const storyCues = cues(shots);
      return {hook: shots[0].line, voiceover: shots.map(s => s.line).join("\n"), shots, storyCues,
      captions: storyCues.map(c => c.text), music: "现场声为主，结尾轻铺器乐", tags: [label, title, ratio],
      publishing: {titles: [title], platformNote: question, hashtags: ["#何世榴", "#新派自贡菜"]}};
    }
    const script = scriptFor(shots);
    if (quote) {
      script.unquoted = scriptFor(sequence(false));
      if (selected) script.interview = {...selected, source: source.value.trim(), store: store.value};
    }
    if (!window.YH.editor.useStory({subject: title, duration: String(total()), platform, ratio, style: "人物故事",
      sellingPoint: "三十平米、三张台，十三年到三家门店", personality: "以真实访谈和厨房动作呈现"}, script)) return;
    $("#renderRatio").value = ratio;
    $("#renderWatermark").value = label;
    window.YH.promo.useFilm(title, label, question, platform, quote);
    $("#filmTip").textContent = "已更新分镜、封面和字幕。更改后需重新应用，原声字幕优先。";
  };
  function reset() {
    approval = null;
    selected = null;
    clearQuotes();
    raw.value = "";
    mode = "main";
    interview.value = source.value = "";
    consent.checked = false;
    store.selectedIndex = 0;
    speed.value = "1";
    refresh();
  }
  window.YH.founder = {reset, pause, selectInterview, sourceChanged, recheck};
  reset();
})();
