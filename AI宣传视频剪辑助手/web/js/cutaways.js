window.YH.cutaways = (() => {
  const {$} = window.YH.utils;
  const actions = [
    ["后厨出锅", /后厨|炒锅|起锅|出锅|灶台|装盘|盛菜/],
    ["递盘接盘", /传菜|接盘|递盘|端菜|端到|端着|接过|递给/],
    ["餐桌上菜", /放下|落桌|桌边|餐桌|招呼|上菜|客人|顾客/],
    ["门店门头", /招牌|门头|开店|店门|开门/]
  ];
  const dishes = /红烧肉|回锅肉|豆腐|兔丁|牛肉|鱼片|鸡肉|肥肠|蒸蛋/g;
  function rank(ref, entries, span) {
    const wants = actions.filter(([, pattern]) => pattern.test(ref.text));
    const names = ref.text.match(dishes) || [];
    const store = ref.text.match(/温江店|院子店|自贡店/)?.[0] || ref.store;
    const hits = [];
    const missing = new Set(wants.map(([name]) => name));
    for (const entry of entries) {
      if (!entry.approved || entry.asset === ref.assetId || entry.available < span || span < .3) continue;
      if (store && store !== "品牌通用" && entry.store !== store) continue;
      if (names.length && !names.some(name => entry.tags.includes(name))) continue;
      const evidence = wants.filter(([, pattern]) => pattern.test(entry.tags)).map(([name]) => name);
      if (!evidence.length && (wants.length || !names.length)) continue;
      for (const name of evidence) missing.delete(name);
      hits.push({...entry, evidence: [...evidence,...names.filter(name => entry.tags.includes(name))]});
    }
    hits.sort((a,b) => b.evidence.length - a.evidence.length);
    return {choices: hits.slice(0,3), missing: [...missing], review: /以前|当年|小时候|当时|过去|没有|不是|并非|从没/.test(ref.text)};
  }

  function init(state, notify, preview) {
    const panel = $("#cutaways"), source = $("#cutawayAsset"), store = $("#cutawayStore");
    const tags = $("#cutawayTags"), start = $("#cutawayStart"), approved = $("#cutawayApproved");
    const overlay = $("#cutawayPreview"), info = $("#cutawayInfo"), choices = $("#cutawayChoices");
    const entries = new Map();
    let selected, gaps = [];
    function sync() {
      const clip = state.timeline[state.program.clipIndex], cut = clip?.cutaway;
      const asset = cut && state.assets.find(a => a.id === cut.asset);
      const video = $("#programVideo");
      const t = video.currentTime - (clip?.start || 0) - (cut?.at || 0);
      overlay.hidden = !asset || t < 0 || t >= cut.duration;
      if (overlay.hidden) { overlay.pause(); return; }
      if (overlay.src !== asset.url) overlay.src = asset.url;
      if (Math.abs(overlay.currentTime - cut.start - t) > (video.paused ? .01 : .1)) overlay.currentTime = cut.start + t;
      if (video.paused) overlay.pause();
      else if (overlay.paused) overlay.play().catch(() => { overlay.hidden = true; });
    }
    for (const event of ["pause", "play", "seeked", "timeupdate"]) $("#programVideo").addEventListener(event, sync);
    function choose(cut) {
      if (!selected || !state.timeline.includes(selected) || !window.YH.founder.recheck()) return;
      selected.cutaway = cut;
      notify(selected);
      sync();
    }
    function resetFields() {
      approved.checked = false;
      const asset = state.assets.find(a => a.id === source.value);
      tags.value = asset?.semantic?.tags?.join?.("、") || "";
      store.value = "";
      start.value = 0;
    }
    source.onchange = resetFields;
    for (const field of [store,tags,start]) field.oninput = () => { approved.checked = false; };
    $("#cutawayAdd").onclick = () => {
      const asset = state.assets.find(a => a.id === source.value), offset = start.valueAsNumber;
      if (!asset || !store.value || !tags.value.trim() || !approved.checked || !(offset >= 0 && offset < asset.duration)) {
        info.textContent = "请核对素材、门店、标签、入点和授权";
        return;
      }
      const id = `${asset.id}:${offset}`;
      entries.set(id, {id, asset: asset.id, name: asset.name, start: offset, available: asset.duration - offset,
        tags: tags.value.trim(), store: store.value, approved: true});
      approved.checked = false;
      if (selected?.cutaway?.id === id) choose(null);
      show();
    };
    function show() {
      const clip = state.timeline.find(c => c.interview);
      panel.hidden = !clip;
      sync();
      if (!clip) { selected = null; choices.replaceChildren(); $("#cutawayQuote").textContent = ""; info.textContent = ""; return; }
      const previous = source.value;
      const candidates = state.assets.filter(a => a.id !== clip.assetId && a.duration > 0);
      source.replaceChildren(...candidates.map(a => new Option(a.name, a.id)));
      if (candidates.some(a => a.id === previous)) source.value = previous;
      if (clip !== selected || source.value !== previous) resetFields();
      selected = clip;
      const ref = clip.interview, length = clip.end - clip.start;
      const span = Math.min(3, length * .45), at = length * .4;
      const results = rank(ref, [...entries.values()], span);
      gaps = results.missing;
      if (!results.choices.length && !gaps.length) gaps = ["补充可核对的动作、菜品或门店镜头"];
      $("#cutawayQuote").textContent = `${ref.store} · ${ref.text}`;
      choices.replaceChildren();
      const visible = new Set(results.choices.map(item => item.id));
      const other = [...entries.values()].filter(item => !visible.has(item.id));
      for (const item of [...results.choices, ...other]) {
        const row = document.createElement("div"), label = document.createElement("span");
        const usable = visible.has(item.id);
        label.textContent = `${item.store} · ${item.name} · ${item.start.toFixed(2)} 秒` + (usable ? ` 至 ${(item.start+span).toFixed(2)} 秒 · ${item.evidence.join("、")}` : " · 仅登记");
        row.append(label);
        function button(text, run) {
          const btn = document.createElement("button");
          btn.className = "button ghost";
          btn.textContent = text;
          btn.onclick = run;
          row.append(btn);
        }
        if (usable) button("看原片", () => preview(item.asset, item.start, item.start + span));
        if (usable) button(clip.cutaway?.id === item.id ? "已选用" : "选用画面", () => {
          if (!entries.has(item.id) || clip !== selected) return;
          if (results.review && !confirm("原话涉及过往或否定，请核对年代、场景和人物。确认画面与这段经历一致？")) return;
          choose({...item, duration: span, at});
        });
        button("撤回授权", () => {
          entries.delete(item.id);
          if (clip.cutaway?.id === item.id) {
            selected.cutaway = null;
          }
          notify(selected, item.id);
          sync();
          show();
        });
        choices.append(row);
      }
      $("#cutawayRemove").hidden = !clip.cutaway;
      $("#cutawayList").hidden = !gaps.length;
      info.textContent = [results.review ? "核对时间和否定语境" : "", gaps.length ? `待补拍：${gaps.join("、")}` : "",
        clip.cutaway ? `已选 ${clip.cutaway.name} · 采访第 ${at.toFixed(1)} 秒起` : "保留采访原画"].filter(Boolean).join(" · ");
    }
    $("#cutawayRemove").onclick = () => choose(null);
    $("#cutawayList").onclick = () => {
      if (!selected || !window.YH.founder.recheck()) return;
      window.YH.subtitles.download([selected.interview.store, ...gaps.map(s => `- [ ] ${s}`)].join("\n"), "采访补拍清单.md", "text/markdown");
    };
    document.addEventListener("yh:timeline-change", show);
    document.addEventListener("yh:assets-updated", show);
    document.addEventListener("yh:interview-withdrawn", () => { entries.clear(); show(); });
    return () => { entries.clear(); resetFields(); };
  }
  return {init, rank};
})();
