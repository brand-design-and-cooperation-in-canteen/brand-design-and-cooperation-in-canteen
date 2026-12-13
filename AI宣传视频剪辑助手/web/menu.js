/* 盐火工作台 · 菜单结构生成与优化（对应赛题需求二）
 *
 * 实现要点：
 * - 菜品是结构化数据（分类/主料/技法/味型/价格/成本/客群），文案从字段推导，可解释、可复算；
 * - 一次生成同时给出「菜单文案 + 视觉呈现 + 定价结构 + 全菜单诊断」；
 * - 多店协同：同一份菜品清单按不同门店重算一版，输出可直接分发的多店内容包。
 */
(function () {
  const FIELDS = [
    ["name", "菜品名称", "text"],
    ["category", "分类", "select:凉菜,热菜,汤品,主食,甜品,饮品"],
    ["ingredients", "主料", "text"],
    ["technique", "技法", "text"],
    ["flavor", "味型", "select:鲜辣,麻辣,椒麻,香辣,酸辣,咸鲜,微辣,清甜"],
    ["price", "售价", "number"],
    ["cost", "成本", "number"],
    ["crowd", "客群", "text"],
    ["highlight", "一句话卖点", "text"]
  ];

  const state = {
    dishes: [],
    result: null,
    bundle: null,
    busy: false
  };

  const els = {
    body: document.querySelector("#menuBody"),
    addBtn: document.querySelector("#menuAddBtn"),
    demoBtn: document.querySelector("#menuDemoBtn"),
    clearBtn: document.querySelector("#menuClearBtn"),
    generateBtn: document.querySelector("#menuGenerateBtn"),
    bundleBtn: document.querySelector("#menuBundleBtn"),
    exportBtn: document.querySelector("#menuExportBtn"),
    output: document.querySelector("#menuOutput"),
    structure: document.querySelector("#menuStructure"),
    summary: document.querySelector("#menuSummary"),
    state: document.querySelector("#menuState")
  };

  if (!els.body) return;

  function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => node.classList.remove("show"), 2200);
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

  function emptyDish() {
    return {
      name: "", category: "热菜", ingredients: "", technique: "", flavor: "鲜辣",
      price: "", cost: "", crowd: "", highlight: ""
    };
  }

  function renderTable() {
    els.body.innerHTML = state.dishes.map((dish, index) => `
      <tr data-index="${index}">
        ${FIELDS.map(([key, , type]) => {
          if (type.startsWith("select:")) {
            const options = type.slice(7).split(",");
            return `<td><select data-key="${key}">${options.map(option =>
              `<option ${dish[key] === option ? "selected" : ""}>${option}</option>`).join("")}</select></td>`;
          }
          const step = type === "number" ? ' step="0.01" min="0"' : "";
          return `<td><input data-key="${key}" type="${type}" value="${esc(dish[key])}"${step} /></td>`;
        }).join("")}
        <td class="menu-row-actions"><button type="button" class="mini" data-act="promo">做宣传</button><button type="button" class="mini" data-act="remove">删除</button></td>
      </tr>`).join("");
    els.state.textContent = `${state.dishes.length} 道菜`;
    document.querySelector("#menuEmpty").classList.toggle("hidden", state.dishes.length > 0);
    document.dispatchEvent(new CustomEvent("yh:menu-change"));
  }

  els.body.addEventListener("input", event => {
    const row = event.target.closest("tr");
    const key = event.target.dataset.key;
    if (!row || !key) return;
    state.dishes[Number(row.dataset.index)][key] = event.target.value;
  });
  els.body.addEventListener("change", event => {
    const row = event.target.closest("tr");
    const key = event.target.dataset.key;
    if (!row || !key) return;
    state.dishes[Number(row.dataset.index)][key] = event.target.value;
    document.dispatchEvent(new CustomEvent("yh:menu-change"));
  });
  els.body.addEventListener("click", event => {
    const row = event.target.closest("tr");
    if (!row) return;
    if (event.target.dataset.act === "promo") {
      const dish = state.dishes[Number(row.dataset.index)];
      if (!dish.name.trim()) return toast("请先填写菜名");
      window.YH.promo.selectDish(dish);
      document.querySelector("#render").scrollIntoView();
      return;
    }
    if (event.target.dataset.act !== "remove") return;
    state.dishes.splice(Number(row.dataset.index), 1);
    renderTable();
  });

  els.addBtn?.addEventListener("click", () => {
    state.dishes.push(emptyDish());
    renderTable();
  });

  els.demoBtn?.addEventListener("click", () => {
    const preset = window.YH?.brand?.presetDishes || [];
    state.dishes = preset.map(dish => ({ ...dish }));
    renderTable();
    toast(`已载入 ${state.dishes.length} 道示例菜品`);
  });

  els.clearBtn?.addEventListener("click", () => {
    state.dishes = [];
    state.result = null;
    els.output.innerHTML = "";
    els.structure.innerHTML = "";
    renderTable();
  });

  async function generate() {
    const dishes = state.dishes.filter(dish => dish.name.trim());
    if (!dishes.length) return toast("请先填写至少一道菜品（可点「载入示例菜单」）");
    if (state.busy) return;
    state.busy = true;
    els.generateBtn.disabled = true;
    els.generateBtn.textContent = "生成中…";
    els.summary.textContent = "正在结合门店差异生成文案…";
    try {
      const { brand, store } = window.YH.brand.snapshot();
      const response = await fetch("/api/menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand, store, dishes })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "生成失败");
      state.result = data;
      renderResult();
      els.summary.textContent = `已为 ${data.items.length} 道菜生成文案 · 引擎 ${data.engine}`;
    } catch (error) {
      els.summary.textContent = "生成失败：" + error.message;
      toast("菜单生成失败：" + error.message);
    } finally {
      state.busy = false;
      els.generateBtn.disabled = false;
      els.generateBtn.textContent = "✦ 生成菜单内容";
    }
  }

  els.generateBtn?.addEventListener("click", generate);

  els.bundleBtn?.addEventListener("click", async () => {
    const dishes = state.dishes.filter(dish => dish.name.trim());
    const stores = window.YH?.brand?.stores || [];
    if (!dishes.length) return toast("请先填写菜品");
    if (stores.length < 2) return toast("至少需要两家门店才能生成多店内容包");
    if (state.busy) return;
    state.busy = true;
    els.bundleBtn.disabled = true;
    els.bundleBtn.textContent = "多店生成中…";
    try {
      const brand = window.YH.brand.brand;
      const results = await Promise.all(stores.map(async store => {
        const response = await fetch("/api/menu", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brand, store, dishes })
        });
        const data = await response.json();
        return data.ok ? {
          store: { name: store.name, city: store.city, highlight: store.highlight },
          items: data.items.map(item => ({
            name: item.name, menuName: item.menuName, oneLiner: item.oneLiner,
            card: item.card, pricing: item.pricing
          })),
          structure: data.structure
        } : null;
      }));
      const bundle = { brand: brand.name, generatedAt: new Date().toISOString(), stores: results.filter(Boolean) };
      state.bundle = bundle;
      els.summary.textContent = `已生成 ${bundle.stores.length} 家门店的内容包，可直接导出分发`;
      toast("多店内容包已生成");
      renderBundleSummary();
    } catch (error) {
      toast("多店生成失败：" + error.message);
    } finally {
      state.busy = false;
      els.bundleBtn.disabled = false;
      els.bundleBtn.textContent = "⇄ 生成多店内容包";
    }
  });

  function renderBundleSummary() {
    if (!state.bundle) return;
    const rows = state.bundle.stores.map(entry => `
      <tr><td>${esc(entry.store.name)}</td><td>${entry.items.length}</td>
      <td>${esc(entry.items[0]?.oneLiner || "—")}</td>
      <td>${(entry.structure.advice || []).length} 条</td></tr>`).join("");
    els.structure.insertAdjacentHTML("afterbegin", `
      <div class="bundle-card">
        <b>多店内容包</b>
        <p>菜品文案按门店差异化重算：招牌菜与客群表达不同，品牌调性保持一致。</p>
        <table class="bundle-table"><thead><tr><th>门店</th><th>菜品数</th><th>首条卖点</th><th>诊断项</th></tr></thead>
        <tbody>${rows}</tbody></table>
      </div>`);
  }

  els.exportBtn?.addEventListener("click", () => {
    const payload = state.bundle || state.result;
    if (!payload) return toast("请先生成菜单内容");
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `盐火菜单内容包-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    toast("菜单内容包已导出");
  });

  function renderResult() {
    const data = state.result;
    if (!data) return;
    els.output.innerHTML = data.items.map((item, index) => `
      <article class="menu-card" data-index="${index}">
        <header>
          <div>
            <b>${esc(item.menuName || item.name)}</b>
            <small>${esc(item.subtitle || "")}</small>
          </div>
          <span class="price-band band-${item.pricing.band === "引流款" ? "low" : item.pricing.band === "利润款" ? "high" : "mid"}">${esc(item.pricing.band)}</span>
        </header>
        <p class="menu-oneliner">${esc(item.oneLiner)}</p>
        <p class="menu-copy">${esc(item.card)}</p>
        <dl>
          <div><dt>视觉呈现</dt><dd>${esc(item.visual)}</dd></div>
          <div><dt>15 秒口播</dt><dd>${esc(item.shortVideo)}</dd></div>
          <div><dt>定价建议</dt><dd>${esc(item.pricing.reason)}</dd></div>
        </dl>
        <footer>
          <div class="menu-tags">${(item.tags || []).map(tag => `<span>${esc(tag)}</span>`).join("")}</div>
          ${item.compliance && !item.compliance.passed ? `<span class="warn-chip">含极限词：${esc((item.compliance.hits || []).join("、"))}</span>` : ""}
          <button type="button" class="mini" data-copy="${index}">复制这道菜</button>
        </footer>
      </article>`).join("");

    els.output.querySelectorAll("[data-copy]").forEach(button => {
      button.addEventListener("click", async () => {
        const item = data.items[Number(button.dataset.copy)];
        const text = `${item.menuName}\n${item.oneLiner}\n${item.card}\n\n视觉：${item.visual}\n口播：${item.shortVideo}`;
        try {
          await navigator.clipboard.writeText(text);
          toast("已复制菜品文案");
        } catch {
          toast("浏览器未允许复制");
        }
      });
    });

    renderStructure(data.structure);
  }

  function renderStructure(structure) {
    if (!structure) return;
    const categories = (structure.categories || [])
      .map(item => `<span class="chip">${esc(item.name)} ${esc(item.count)}</span>`).join("");
    const bands = Object.entries(structure.bands || {}).map(([label, value]) =>
      `<div><b>${esc(label)}</b><small>${esc(value.count)} 道</small></div>`).join("");
    const advice = (structure.advice || []).map(text => `<li>${esc(text)}</li>`).join("");
    els.structure.innerHTML = `
      <div class="structure-card">
        <div class="structure-head">
          <b>整份菜单诊断</b>
          <small>共 ${esc(structure.total)} 道菜 · 均价 ¥${esc(structure.avgPrice)}${structure.missing?.length ? " · 缺：" + esc(structure.missing.join("、")) : ""}</small>
        </div>
        <div class="chip-row">${categories}</div>
        <div class="band-row">${bands}</div>
        ${advice ? `<ul class="advice-list">${advice}</ul>` : `<p class="advice-empty">结构无明显问题，可继续迭代文案。</p>`}
      </div>`;
  }

  window.YH.menuDishes = () => state.dishes.filter(dish => dish.name.trim());
  const ready = () => renderTable();
  document.addEventListener("yh:brand-ready", ready, { once: true });
  if (window.YH?.brand?.ready) ready(); else renderTable();
})();
