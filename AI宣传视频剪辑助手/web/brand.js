/* 盐火工作台 · 品牌资产层
 *
 * 对应赛题需求四（品牌人格化）与需求五（多店协同）：
 * 把品牌调性、主理人性格、招牌菜、门店差异全部抽成结构化配置，
 * 剧本、菜单、字幕、水印都从这一份配置取值，避免「一店一套文案」的重复劳动。
 */
window.YH = window.YH || {};

(function () {
  const STORAGE_KEY = "yanhu-brand-v4";

  const state = {
    brand: {
      name: "示例餐馆",
      fullName: "示例餐馆",
      principal: "示例主理人",
      category: "私房菜 · 盐帮菜",
      slogan: "今天开锅了",
      tone: "烟火纪实",
      personality: ["热情", "真诚", "手艺人的坚持"],
      keywords: ["鲜辣", "层次", "来处", "烟火气"],
      banned: ["最", "第一", "顶级", "纯天然"],
      sellingPoint: "展示备菜、下锅和装盘三个环节。"
    },
    stores: [],
    currentStoreId: "",
    presetDishes: [],
    ready: false
  };

  const els = {
    brandName: document.querySelector("#brandName"),
    brandPrincipal: document.querySelector("#brandPrincipal"),
    brandSlogan: document.querySelector("#brandSlogan"),
    brandTone: document.querySelector("#brandTone"),
    brandPersonality: document.querySelector("#brandPersonality"),
    brandSelling: document.querySelector("#brandSelling"),
    brandKeywords: document.querySelector("#brandKeywords"),
    storeTabs: document.querySelector("#storeTabs"),
    storeName: document.querySelector("#storeName"),
    storeCity: document.querySelector("#storeCity"),
    storeHighlight: document.querySelector("#storeHighlight"),
    storeCrowd: document.querySelector("#storeCrowd"),
    storeSignature: document.querySelector("#storeSignature"),
    addStoreBtn: document.querySelector("#addStoreBtn"),
    brandSaveState: document.querySelector("#brandSaveState")
  };

  function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => node.classList.remove("show"), 2200);
  }

  function persist() {
    document.dispatchEvent(new CustomEvent("yh:brand-change"));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        brand: state.brand,
        stores: state.stores,
        currentStoreId: state.currentStoreId
      }));
      if (els.brandSaveState) els.brandSaveState.textContent = "品牌资产已保存";
    } catch {
      if (els.brandSaveState) els.brandSaveState.textContent = "本地存储不可用";
    }
  }

  function currentStore() {
    return state.stores.find(store => store.id === state.currentStoreId) || state.stores[0] || {};
  }

  function listToText(list) {
    return Array.isArray(list) ? list.join("、") : String(list || "");
  }

  function textToList(text) {
    return String(text || "")
      .split(/[、,，\s]+/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function renderBrandForm() {
    if (!els.brandName) return;
    els.brandName.value = state.brand.name || "";
    els.brandPrincipal.value = state.brand.principal || "";
    els.brandSlogan.value = state.brand.slogan || "";
    els.brandTone.value = state.brand.tone || "烟火纪实";
    els.brandPersonality.value = listToText(state.brand.personality);
    els.brandSelling.value = state.brand.sellingPoint || "";
    els.brandKeywords.value = listToText(state.brand.keywords);
  }

  function renderStores() {
    if (!els.storeTabs) return;
    els.storeTabs.innerHTML = state.stores.map(store => `
      <button type="button" class="store-tab ${store.id === state.currentStoreId ? "is-active" : ""}" data-id="${esc(store.id)}">
        <b>${esc(store.name || "未命名门店")}</b>
        <small>${esc(store.city || "")}${esc(store.district || "")} · ${Array.isArray(store.signature) ? store.signature.length : 0} 道招牌</small>
      </button>`).join("");
    els.storeTabs.querySelectorAll(".store-tab").forEach(node => {
      node.addEventListener("click", () => {
        state.currentStoreId = node.dataset.id;
        renderStores();
        persist();
        toast("已切换到 " + currentStore().name);
      });
    });
    const store = currentStore();
    els.storeName.value = store.name || "";
    els.storeCity.value = `${store.city || ""}${store.district ? " " + store.district : ""}`;
    els.storeHighlight.value = store.highlight || "";
    els.storeCrowd.value = store.crowd || "";
    els.storeSignature.value = listToText(store.signature);
  }

  function bindInputs() {
    const map = [
      [els.brandName, "brand", "name", "text"],
      [els.brandPrincipal, "brand", "principal", "text"],
      [els.brandSlogan, "brand", "slogan", "text"],
      [els.brandTone, "brand", "tone", "text"],
      [els.brandPersonality, "brand", "personality", "list"],
      [els.brandSelling, "brand", "sellingPoint", "text"],
      [els.brandKeywords, "brand", "keywords", "list"]
    ];
    map.forEach(([node, scope, key, type]) => {
      if (!node) return;
      node.addEventListener("input", () => {
        state[scope][key] = type === "list" ? textToList(node.value) : node.value;
        persist();
      });
    });

    const storeMap = [
      [els.storeName, "name"],
      [els.storeHighlight, "highlight"],
      [els.storeCrowd, "crowd"],
      [els.storeSignature, "signature"]
    ];
    storeMap.forEach(([node, key]) => {
      if (!node) return;
      node.addEventListener("input", () => {
        const store = currentStore();
        if (!store) return;
        store[key] = key === "signature" ? textToList(node.value) : node.value;
        if (key === "name") renderStores();
        persist();
      });
    });

    if (els.storeCity) {
      els.storeCity.addEventListener("input", () => {
        const store = currentStore();
        if (!store) return;
        const [city, district = ""] = els.storeCity.value.split(/\s+/);
        store.city = city || "";
        store.district = district;
        persist();
      });
    }

    if (els.addStoreBtn) {
      els.addStoreBtn.addEventListener("click", () => {
        const id = "store-" + Math.random().toString(36).slice(2, 7);
        state.stores.push({
          id,
          name: "新门店（待命名）",
          city: "成都",
          district: "",
          highlight: "",
          crowd: "",
          signature: [],
          scene: []
        });
        state.currentStoreId = id;
        renderStores();
        persist();
        toast("已新增门店，可直接修改名称与差异化卖点");
      });
    }
  }

  async function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && saved.brand && Array.isArray(saved.stores) && saved.stores.length) {
        state.brand = { ...state.brand, ...saved.brand };
        state.stores = saved.stores;
        state.currentStoreId = saved.currentStoreId || saved.stores[0].id;
      }
    } catch { /* 忽略损坏的本地数据 */ }

    try {
      const response = await fetch("/api/presets");
      const data = await response.json();
      state.presetDishes = data.dishes || [];
      if (!state.stores.length) {
        state.brand = { ...state.brand, ...(data.brand || {}) };
        state.stores = data.stores || [];
        state.currentStoreId = state.stores[0]?.id || "";
      }
      state.ready = true;
      document.dispatchEvent(new CustomEvent("yh:brand-ready"));
    } catch {
      if (!state.stores.length) {
        state.stores = [{
          id: "store-local", name: state.brand.name + "（本地门店）", city: "成都",
          district: "", highlight: "", crowd: "", signature: state.brand.signature || [], scene: []
        }];
        state.currentStoreId = "store-local";
      }
    }
    renderBrandForm();
    renderStores();
  }

  bindInputs();
  load();

  window.YH.brand = {
    get brand() { return state.brand; },
    get stores() { return state.stores; },
    get store() { return currentStore(); },
    get presetDishes() { return state.presetDishes; },
    get ready() { return state.ready; },
    setStore(id) { state.currentStoreId = id; renderStores(); persist(); },
    snapshot() {
      return { brand: state.brand, store: currentStore() };
    },
    // 多店协同：把同一份内容复制到其他门店时，只替换门店变量
    applyStore(source, storeId) {
      const store = state.stores.find(item => item.id === storeId);
      if (!store || !source) return source;
      const replace = text => String(text || "")
        .split(source.store?.name || "\u0000").join(store.name)
        .split(source.store?.city || "\u0000").join(store.city);
      return {
        ...source,
        store,
        hook: replace(source.hook),
        voiceover: replace(source.voiceover),
        captions: (source.captions || []).map(replace)
      };
    }
  };
})();
