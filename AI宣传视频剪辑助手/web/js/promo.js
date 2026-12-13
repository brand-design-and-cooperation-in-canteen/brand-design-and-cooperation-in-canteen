(() => {
  const { $ } = window.YH.utils;
  const ui = {};
  for (const key of ["Enabled", "Dish", "Channel", "Title", "Detail", "Store", "Hook", "Beat", "Action", "Copy", "Price", "Status", "Canvas", "Overlay"]) {
    ui[key] = $("#promo" + key);
  }
  const canvas = ui.Canvas;
  const context = canvas.getContext("2d");
  const channels = [
    {name: "抖音", ratio: "9:16", purpose: "吸引停留", action: "到店点一份，趁热尝",
      film: ["何世榴的第一家店", "从三张桌子到三家店", "这一桌，你想请谁？"]},
    {name: "小红书", ratio: "4:5", purpose: "收藏探店", action: "收藏这道菜，下次照着点",
      film: ["一桌川味，藏着十三年", "从自贡到温江，一桌新派自贡菜", "收藏这桌菜，约一次家宴"]},
    {name: "视频号", ratio: "9:16", purpose: "人物故事", action: "约上家人，一起来尝尝",
      film: ["何世榴的第一间店有多大？", "三十平米，摆了三张台", "把这一桌，留给想念的人"]},
    {name: "门店电视", ratio: "16:9", purpose: "无声候餐", action: "欢迎入席",
      film: ["你坐的这一桌，从三张台开始", "十三年，三家店，一桌新派自贡菜", "何世榴，欢迎入席"]},
    {name: "菜单详情页", ratio: "1:1", purpose: "帮助点餐", action: "喜欢这道菜？加入点单",
      film: ["这一桌，何世榴做了十三年", "自贡盐帮的烈，川味的柔", "翻开菜单，选一道家人喜欢的菜"]}
  ];
  ui.Channel.replaceChildren(...channels.map(c => new Option(c.name, c.name)));
  const drafts = new Map();
  let view = "cover", imageRevision = 0, draftRevision = 0;
  let dish, frame, dishes = [];
  let filmQuestion = "";
  const snapshotCache = new Map();

  function snapshot(channel = ui.Channel.value) {
    const price = Number(dish?.price);
    const amount = ui.Price.checked && Number.isFinite(price) && price > 0 ? `¥${price}` : "";
    const preset = channels.find(c => c.name === channel);
    const title = ui.Title.value.trim();
    const detail = ui.Detail.value.trim();
    const store = ui.Store.value.trim();
    const enabled = ui.Enabled.checked;
    const key = `${enabled ? 1 : 0}|${title}|${detail}|${store}|${amount}|${filmQuestion}|${dish?.ingredients || ""}|${draftRevision}`;
    const cached = snapshotCache.get(channel);
    if (cached && cached.key === key) return cached.plan;
    const draft = drafts.get(channel) || {};
    const [hook, beat, action] = filmQuestion ? preset.film : [title, "", preset.action];
    const plan = {
      interviewQuote: draft.interviewQuote,
      enabled, channel, ratio: preset.ratio, title, detail, price: amount, story: !!filmQuestion,
      store, hook: draft.hook ?? hook, beat: draft.beat ?? beat,
      action: draft.action ?? action
    };
    plan.copy = draft.copy ?? compose(plan);
    snapshotCache.set(channel, {key, plan});
    return plan;
  }

  function compose(plan) {
    const {title, detail, store, action, channel, price, hook, beat} = plan;
    const facts = [detail, price].filter(Boolean).join(" · ");
    const tags = [title, store].filter(Boolean).map(word => "#" + word.replace(/[\s·]/g, "")).join(" ");
    const formats = {
      抖音: [`今天这口${title}，你想和谁一起吃？`, facts, [store, action].join(" · "), tags],
      小红书: [`${title}｜点菜笔记`, facts, `门店 · ${store}`, action, tags],
      视频号: [`厨房里，今天做${title}。`, facts, [store, action].filter(Boolean).join("，")],
      门店电视: [store, title, facts, action],
      菜单详情页: [[title, price].filter(Boolean).join(" · "), detail, dish?.ingredients && `主料：${dish.ingredients}`, action]
    };
    const social = ["抖音", "视频号"].includes(channel);
    const lines = filmQuestion ? [hook || title, beat, store,
      social && !/[？?]/.test(action) ? filmQuestion : action,
      !["门店电视", "菜单详情页"].includes(channel) && tags] : formats[channel];
    if (!filmQuestion) {
      if (hook && hook !== title) lines[0] = hook;
      if (beat) lines.splice(1, 0, beat);
    }
    return title ? [...new Set(lines.filter(Boolean))].join("\n") : "";
  }

  function card(plan, scene) {
    if (plan.story) {
      if (scene === "end") return [plan.store, plan.action];
      return [scene === "beat" ? plan.beat : plan.hook || plan.title, ""];
    }
    if (scene === "end") return [plan.action, plan.store];
    if (scene === "beat") return [plan.beat, plan.title];
    const headline = plan.hook || plan.title;
    const line = headline === plan.title ? plan.detail : plan.title;
    return [headline, [line, plan.price].filter(Boolean).join(" · ")];
  }

  let paintRaf = 0;
  function schedulePaint() {
    if (paintRaf) return;
    paintRaf = requestAnimationFrame(() => { paintRaf = 0; paint(); });
  }

  function paint() {
    if (paintRaf) { cancelAnimationFrame(paintRaf); paintRaf = 0; }
    const scene = view;
    const plan = snapshot();
    const {title, detail, store, price, channel} = plan;
    const cover = scene === "cover";
    const [width, height] = cover ? [1080, {抖音: 1920, 小红书: 1440, 视频号: 1350, 门店电视: 608, 菜单详情页: 1080}[channel]]
      : {"9:16": [1080, 1920], "4:5": [1080, 1350], "16:9": [1920, 1080], "1:1": [1080, 1080]}[plan.ratio];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.shadowColor = "transparent";
    context.shadowBlur = 0;
    context.fillStyle = "#38201a";
    context.fillRect(0, 0, canvas.width, height);
    if (frame) {
      const scale = Math.max(canvas.width / frame.width, height / frame.height);
      const w = frame.width * scale, h = frame.height * scale;
      context.drawImage(frame, (canvas.width - w) / 2, (height - h) / 2, w, h);
    }
    if (!cover) {
      if (scene === "beat" && !plan.beat) return;
      const [headline, subline] = card(plan, scene);
      const y = Math.round(height * .15);
      if (plan.story) {
        context.shadowColor = "#100908";
        context.shadowBlur = 14;
        context.fillStyle = "#f0c784";
        context.fillRect(width * .08, y, 75, 6);
        for (const [line, size, color, offset] of [[headline, 82, "#fffaf0", 108], [subline, 46, "#ffe3a9", 180]]) {
          const fitted = Math.min(size, Math.floor(width * .84 / Math.max(1, Array.from(line).length)));
          context.fillStyle = color;
          context.font = `${fitted}px "Microsoft YaHei", sans-serif`;
          context.fillText(line, width * .08, y + offset, width * .84);
        }
        return;
      }
      context.fillStyle = "rgba(16, 12, 10, .78)";
      context.fillRect(0, y, width, 188);
      context.fillStyle = "#d1ab66";
      context.fillRect(width * .055, y + 26, 7, 136);
      for (const [line, size, color, offset] of [[headline, 68, "#fffaf0", 88], [subline, 40, "#ffe3a9", 148]]) {
        const fitted = Math.min(size, Math.floor(width * .82 / Math.max(1, Array.from(line).length)));
        context.fillStyle = color;
        context.font = `${fitted}px "Microsoft YaHei", sans-serif`;
        context.fillText(line, width * .085, y + offset, width * .82);
      }
      return;
    }
    const shadow = context.createLinearGradient(0, height - 540, 0, height);
    shadow.addColorStop(0, "transparent");
    shadow.addColorStop(1, "rgba(12,8,4,.95)");
    context.fillStyle = shadow;
    context.fillRect(0, height - 540, canvas.width, 540);
    context.fillStyle = "#c74326";
    context.fillRect(74, height - 339, 90, 12);
    function line(text, size, y, color) {
      context.fillStyle = color;
      context.font = `bold ${size}px "Microsoft YaHei", sans-serif`;
      context.fillText(text, 72, height - y, 930);
    }
    line(plan.hook || title || "今日推荐", 104, 210, "#fffaf0");
    line([plan.hook && plan.hook !== title ? title : detail, price].filter(Boolean).join(" · "), 48, 128, "#ffe3a9");
    line(store, 36, 55, "#fffaf0");
  }

  function preview(current, total) {
    if (!ui.Enabled.checked || !total) { ui.Overlay.hidden = true; return; }
    const plan = snapshot();
    const middle = total >= 6 && plan.beat;
    const span = Math.min(3, total / (middle ? 3 : 2));
    const inMiddle = middle && current >= (total - span) / 2 && current < (total + span) / 2;
    const scene = current < span ? "open" : current >= total - span ? "end" : inMiddle ? "beat" : null;
    ui.Overlay.hidden = !scene;
    ui.Overlay.classList.toggle("story-title", plan.story);
    if (ui.Overlay.hidden) return;
    const [headline, subline] = card(plan, scene);
    ui.Overlay.firstElementChild.textContent = headline;
    ui.Overlay.lastElementChild.textContent = subline;
  }

  function plans() {
    return channels.map(channel => snapshot(channel.name));
  }

  function refresh() {
    draftRevision++;
    const plan = snapshot();
    for (const key of ["Hook", "Beat", "Action", "Copy"]) {
      if (document.activeElement !== ui[key]) ui[key].value = plan[key.toLowerCase()];
    }
    ui.Status.textContent = drafts.get(plan.channel)?.copy !== undefined ? "已保留手改文案，请核对菜品和门店" : "";
    $("#campaignRows").replaceChildren(...plans().map((item, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.setAttribute("aria-pressed", String(item.channel === plan.channel));
      for (const text of [item.channel, channels[index].purpose, item.hook || item.title || "待填片名", item.action, item.ratio]) {
        const cell = document.createElement("span");
        cell.textContent = text;
        row.append(cell);
      }
      row.onclick = () => { ui.Channel.value = item.channel; ui.Channel.onchange(); ui.Hook.focus(); };
      return row;
    }));
    preview(Number($("#programScrubber").value), window.YH.editor.totalDuration());
    schedulePaint();
  }

  function selectDish(next) {
    imageRevision++;
    drafts.clear();
    $("#promoQuotes").replaceChildren();
    $("#promoQuotes").hidden = true;
    if (filmQuestion) {
      filmQuestion = "";
      syncBrand();
    }
    if (next !== dish) {
      frame = null;
      ui.Price.checked = false;
    }
    dish = next;
    ui.Dish.value = String(dishes.indexOf(dish));
    ui.Title.value = (dish?.name || "").slice(0, 18);
    const highlight = dish?.highlight?.trim();
    const detail = highlight && !highlight.startsWith("拍摄") ? highlight : [dish?.technique, dish?.flavor].filter(Boolean).join(" · ");
    ui.Detail.value = detail.slice(0, 26);
    ui.Price.disabled = !(Number(dish?.price) > 0);
    refresh();
  }

  function syncMenu() {
    const menu = window.YH.menuDishes();
    dishes = menu.length ? menu : window.YH.brand.presetDishes;
    const options = dishes.map((item, index) => new Option((menu.length ? "" : "示例 · ") + item.name, index));
    ui.Dish.replaceChildren(new Option("自行填写", "-1"), ...options);
    if (dish && !dishes.includes(dish)) selectDish(undefined);
    else if (dish) {
      ui.Dish.value = String(dishes.indexOf(dish));
      ui.Price.disabled = !(Number(dish.price) > 0);
      if (ui.Price.disabled) ui.Price.checked = false;
      refresh();
    }
  }

  function syncBrand() {
    const {brand, store} = window.YH.brand.snapshot();
    ui.Store.value = [...new Set([brand.name, store.name].filter(Boolean))].join(" · ").slice(0, 26);
    refresh();
  }

  function reset() {
    ui.Enabled.checked = false;
    ui.Channel.value = $("#platform").value;
    frame = null;
    selectDish(undefined);
    syncBrand();
  }

  ui.Dish.onchange = () => selectDish(dishes[ui.Dish.value]);
  $("#promoAd").onclick = () => {
    const plan = snapshot();
    if (!plan.title || !plan.store || !plan.action) {
      ui.Status.textContent = "请先填写片名、门店和片尾邀请";
      return;
    }
    if (!frame) {
      ui.Status.textContent = "请先选封面照片或取剪辑台当前帧";
      return;
    }
    window.YH.studio.applyPromotion(plan, frame);
  };
  ui.Channel.onchange = () => {
    $("#renderRatio").value = snapshot().ratio;
    refresh();
  };
  ui.Title.oninput = () => {
    if (dish && ui.Title.value.trim() !== dish.name) {
      drafts.clear();
      dish = undefined;
      ui.Dish.value = "-1";
      ui.Price.checked = false;
      ui.Price.disabled = true;
      ui.Detail.value = "";
    }
    refresh();
  };
  for (const field of [ui.Detail, ui.Store, ui.Enabled, ui.Price]) field.oninput = refresh;
  for (const key of ["Hook", "Beat", "Action", "Copy"]) {
    ui[key].oninput = () => {
      const name = ui.Channel.value;
      const draft = drafts.get(name) || {};
      draft[key.toLowerCase()] = ui[key].value.trim();
      drafts.set(name, draft);
      refresh();
    };
  }
  $("#promoBrief").onclick = () => {
    window.YH.founder.recheck();
    const {title, detail, price, channel, store, action, hook, beat, ratio} = snapshot();
    if (!title) return ui.Status.textContent = "请先填写菜名";
    $("#subject").value = title;
    $("#sellingPoint").value = [hook !== title && hook, detail, beat, price, store, action].filter(Boolean).join("\n");
    $("#style").value = filmQuestion ? "人物故事" : "菜品冲击";
    if (channel !== "菜单详情页" && channel !== "门店电视") $("#platform").value = channel;
    $("#ratio").value = channel === "门店电视" ? "16:9" : channel === "菜单详情页" ? "1:1" : "9:16";
    $("#renderRatio").value = ratio;
    $("#brief").scrollIntoView();
    $("#subject").focus({preventScroll: true});
  };
  $("#promoRefresh").onclick = () => {
    const draft = drafts.get(ui.Channel.value);
    if (draft) delete draft.copy;
    refresh();
  };
  $("#campaignDownload").onclick = () => {
    window.YH.founder.recheck();
    if (!ui.Title.value.trim()) return ui.Status.textContent = "请先填写片名或菜名";
    const text = plans().map(p => [
      `## ${p.channel} · ${p.ratio}`, `开场：${p.hook || p.title}`, `片中：${p.beat || "保留画面"}`,
      `片尾：${p.store} · ${p.action}`, "", p.copy
    ].join("\n")).join("\n\n");
    window.YH.subtitles.download(text, `${ui.Title.value}-五版发布稿.md`, "text/markdown;charset=utf-8");
  };
  function showView(next) {
    view = next;
    for (const tab of document.querySelectorAll("#promoTabs button")) {
      tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
    }
    paint();
  }
  $("#promoTabs").onclick = event => { if (event.target.dataset.view) showView(event.target.dataset.view); };
  $("#promoImage").onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = "";
    const revision = ++imageRevision;
    try {
      const bitmap = await createImageBitmap(file);
      if (revision !== imageRevision) { bitmap.close(); return; }
      frame = document.createElement("canvas");
      const scale = Math.min(1, 2500 / Math.max(bitmap.width, bitmap.height));
      frame.width = Math.max(1, Math.round(bitmap.width * scale));
      frame.height = Math.max(1, Math.round(bitmap.height * scale));
      frame.getContext("2d").drawImage(bitmap, 0, 0, frame.width, frame.height);
      bitmap.close();
      showView("cover");
    } catch { ui.Status.textContent = "无法读取这张照片，请更换图片"; }
  };
  $("#promoCopyBtn").onclick = async () => {
    window.YH.founder.recheck();
    if (!ui.Copy.value.trim()) return ui.Status.textContent = "请先填写菜名或文案";
    try {
      await navigator.clipboard.writeText(ui.Copy.value);
      ui.Status.textContent = "已复制";
    } catch {
      ui.Copy.select();
      ui.Status.textContent = "已选中文案，请手动复制";
    }
  };
  $("#promoFrame").onclick = () => {
    const video = $("#programVideo");
    if (!window.YH.editor.totalDuration() || video.readyState < 2 || video.seeking || !video.videoWidth || !video.videoHeight) {
      ui.Status.textContent = "请先在剪辑台定位到要用的画面";
      return;
    }
    imageRevision++;
    frame = document.createElement("canvas");
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext("2d").drawImage(video, 0, 0);
    paint();
    ui.Status.textContent = "已取当前帧";
  };
  $("#promoSave").onclick = () => {
    window.YH.founder.recheck();
    const {title, channel} = snapshot();
    if (!title) return ui.Status.textContent = "请先填写菜名";
    showView("cover");
    canvas.toBlob(blob => {
      if (!blob) return ui.Status.textContent = "封面生成失败";
      const link = document.createElement("a");
      link.download = `${title}-${channel}.png`;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  };
  function useFilm(title, label, question, platform, quote) {
    selectDish(undefined);
    filmQuestion = question;
    ui.Channel.value = platform;
    ui.Title.value = title;
    ui.Store.value = label;
    ui.Detail.value = "何世榴 · 新派自贡菜";
    ui.Enabled.checked = true;
    const quotes = $("#promoQuotes");
    for (const sentence of quote.split(/(?<=[。！？；])/u)) {
      if (!sentence.trim() || sentence.length > ui.Beat.maxLength) continue;
      if (quotes.hidden) quotes.append("选用已确认的采访原话");
      quotes.hidden = false;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button ghost";
      button.textContent = sentence;
      button.onclick = () => {
        if (!quotes.contains(button) || window.YH.founder.recheck() !== quote) return;
        ui.Beat.value = sentence;
        ui.Beat.dispatchEvent(new Event("input"));
        drafts.get(ui.Channel.value).interviewQuote = sentence;
        draftRevision++;
        showView("beat");
      };
      quotes.append(button);
    }
    refresh();
  }
  document.addEventListener("yh:interview-withdrawn", ({detail: words}) => {
    const quotes = $("#promoQuotes");
    quotes.replaceChildren();
    quotes.hidden = true;
    for (const draft of drafts.values()) {
      const tainted = Boolean(draft.interviewQuote);
      if (tainted) {
        delete draft.beat;
        delete draft.copy;
      }
      for (const field of ["hook", "beat", "action", "copy"]) {
        if (!draft[field]) continue;
        const clean = window.YH.utils.stripQuote(draft[field], words).trim();
        if (clean) draft[field] = clean;
        else delete draft[field];
      }
      delete draft.interviewQuote;
    }
    $("#sellingPoint").value = window.YH.utils.stripQuote($("#sellingPoint").value, words);
    refresh();
    const plan = snapshot();
    for (const key of ["Hook", "Beat", "Action", "Copy"]) ui[key].value = plan[key.toLowerCase()];
  });
  window.YH.promo = {snapshot, plans, preview, reset, selectDish, useFilm};
  document.addEventListener("yh:menu-change", syncMenu);
  document.addEventListener("yh:brand-change", () => { if (!filmQuestion) syncBrand(); });
  document.addEventListener("yh:brand-ready", () => { syncMenu(); if (!filmQuestion) syncBrand(); });
  syncMenu();
  reset();
})();
