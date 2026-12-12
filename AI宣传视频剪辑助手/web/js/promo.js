(() => {
  const { $ } = window.YH.utils;
  const ui = {};
  for (const key of ["Enabled", "Dish", "Channel", "Title", "Detail", "Store", "Action", "Copy", "Price", "Status", "Canvas", "Overlay"]) {
    ui[key] = $("#promo" + key);
  }
  const canvas = ui.Canvas;
  const context = canvas.getContext("2d");
  const calls = {抖音: "到店点一份，趁热尝", 小红书: "收藏这道菜，下次照着点", 视频号: "约上家人，一起来尝尝", 菜单详情页: "喜欢这道菜？加入点单"};
  let dish, frame, dishes = [];
  let editedCopy = false;
  let filmQuestion = "";

  function snapshot() {
    const price = Number(dish?.price);
    const amount = ui.Price.checked && Number.isFinite(price) && price > 0 ? `¥${price}` : "";
    return {
      enabled: ui.Enabled.checked, channel: ui.Channel.value,
      title: ui.Title.value.trim(), detail: ui.Detail.value.trim(),
      store: ui.Store.value.trim(), action: ui.Action.value.trim(), price: amount,
      copy: ui.Copy.value.trim()
    };
  }

  function compose() {
    const {title, detail, store, action, channel, price} = snapshot();
    const facts = [detail, price].filter(Boolean).join(" · ");
    const tags = [title, store].filter(Boolean).map(word => "#" + word.replace(/[\s·]/g, "")).join(" ");
    const formats = {
      抖音: [`今天这口${title}，你想和谁一起吃？`, facts, [store, action].join(" · "), tags],
      小红书: [`${title}｜点菜笔记`, facts, `门店 · ${store}`, action, tags],
      视频号: [`厨房里，今天做${title}。`, facts, [store, action].filter(Boolean).join("，")],
      菜单详情页: [[title, price].filter(Boolean).join(" · "), detail, dish?.ingredients && `主料：${dish.ingredients}`, action]
    };
    const lines = filmQuestion ? [title, "三十平米，三张台。十三年后，何世榴的故事写进了三家店。", store, filmQuestion, tags] : formats[channel];
    ui.Copy.value = title ? lines.filter(Boolean).join("\n") : "";
    editedCopy = false;
  }

  function paint() {
    const {title, detail, store, price, channel} = snapshot();
    const height = {抖音: 1920, 小红书: 1440, 视频号: 1350, 菜单详情页: 1080}[channel];
    canvas.height = height;
    context.fillStyle = "#38201a";
    context.fillRect(0, 0, canvas.width, height);
    if (frame) {
      const scale = Math.max(canvas.width / frame.width, height / frame.height);
      const w = frame.width * scale, h = frame.height * scale;
      context.drawImage(frame, (canvas.width - w) / 2, (height - h) / 2, w, h);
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
    line(title || "今日推荐", 104, 210, "#fffaf0");
    line([detail, price].filter(Boolean).join(" · "), 48, 128, "#ffe3a9");
    line(store, 36, 55, "#fffaf0");
  }

  function preview(current, total) {
    const span = Math.min(3, total / 2);
    const opening = current < span;
    ui.Overlay.hidden = !ui.Enabled.checked || !total || (!opening && current < total - span);
    if (ui.Overlay.hidden) return;
    const {title, detail, price, store, action} = snapshot();
    ui.Overlay.firstElementChild.textContent = opening ? title : action;
    ui.Overlay.lastElementChild.textContent = opening ? [detail, price].filter(Boolean).join(" · ") : store;
  }

  function refresh() {
    if (!editedCopy) compose();
    ui.Status.textContent = editedCopy ? "已保留手改文案，请核对菜品和门店" : "";
    preview(Number($("#programScrubber").value), window.YH.editor.totalDuration());
    paint();
  }

  function selectDish(next) {
    if (filmQuestion) {
      filmQuestion = "";
      editedCopy = false;
      ui.Action.value = calls[ui.Channel.value];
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
    editedCopy = false;
    ui.Enabled.checked = false;
    ui.Channel.value = $("#platform").value;
    ui.Action.value = calls[ui.Channel.value];
    frame = null;
    selectDish(undefined);
    syncBrand();
  }

  ui.Dish.onchange = () => selectDish(dishes[ui.Dish.value]);
  ui.Channel.onchange = () => {
    if (!filmQuestion) ui.Action.value = calls[ui.Channel.value];
    refresh();
  };
  ui.Title.oninput = () => {
    if (dish && ui.Title.value.trim() !== dish.name) {
      dish = undefined;
      ui.Dish.value = "-1";
      ui.Price.checked = false;
      ui.Price.disabled = true;
      ui.Detail.value = "";
    }
    refresh();
  };
  for (const field of [ui.Detail, ui.Store, ui.Action, ui.Enabled, ui.Price]) field.oninput = refresh;
  $("#promoBrief").onclick = () => {
    const {title, detail, price, channel, store, action} = snapshot();
    if (!title) return ui.Status.textContent = "请先填写菜名";
    $("#subject").value = title;
    $("#sellingPoint").value = [detail, price, store, action].filter(Boolean).join("。 ");
    $("#style").value = filmQuestion ? "人物故事" : "菜品冲击";
    if (channel !== "菜单详情页") $("#platform").value = channel;
    $("#ratio").value = channel === "菜单详情页" ? "1:1" : "9:16";
    $("#renderRatio").value = $("#ratio").value;
    $("#brief").scrollIntoView();
    $("#subject").focus({preventScroll: true});
  };
  ui.Copy.oninput = () => { editedCopy = true; };
  $("#promoRefresh").onclick = () => { editedCopy = false; refresh(); };
  $("#promoCopyBtn").onclick = async () => {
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
    if (!window.YH.editor.totalDuration() || video.readyState < 2 || video.seeking) {
      ui.Status.textContent = "请先在剪辑台定位到要用的画面";
      return;
    }
    frame = document.createElement("canvas");
    frame.width = video.videoWidth;
    frame.height = video.videoHeight;
    frame.getContext("2d").drawImage(video, 0, 0);
    paint();
    ui.Status.textContent = "已取当前帧";
  };
  $("#promoSave").onclick = () => {
    const {title, channel} = snapshot();
    if (!title) return ui.Status.textContent = "请先填写菜名";
    canvas.toBlob(blob => {
      if (!blob) return ui.Status.textContent = "封面生成失败";
      const link = document.createElement("a");
      link.download = `${title}-${channel}.png`;
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  };
  function useFilm(title, label, question, platform) {
    selectDish(undefined);
    filmQuestion = question;
    editedCopy = false;
    ui.Channel.value = platform;
    ui.Title.value = title;
    ui.Store.value = label;
    ui.Action.value = "让川味在时光里生长";
    ui.Detail.value = "何世榴 · 新派自贡菜";
    ui.Enabled.checked = true;
    refresh();
  }
  window.YH.promo = {snapshot, preview, reset, selectDish, useFilm};
  document.addEventListener("yh:menu-change", syncMenu);
  document.addEventListener("yh:brand-change", () => { if (!filmQuestion) syncBrand(); });
  document.addEventListener("yh:brand-ready", () => { syncMenu(); if (!filmQuestion) syncBrand(); });
  syncMenu();
  reset();
})();
