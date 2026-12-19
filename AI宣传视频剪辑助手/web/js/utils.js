/* 盐火前端通用工具。先于 app.js 加载，避免主控制器重复承担基础职责。 */
window.YH = window.YH || {};

window.YH.utils = Object.freeze({
  $(selector, parent = document) { return parent.querySelector(selector); },
  $$(selector, parent = document) { return [...parent.querySelectorAll(selector)]; },
  uid() { return Math.random().toString(36).slice(2, 9); },
  stripQuote(text, words) {
    const raw = typeof words === "string" ? words.trim() : "";
    if (!raw) return text;
    // 若整句原话本身就是纯标点，按原样移除；含有效文字时跳过拆分产生的孤立标点尾段（避免误删前文标点）。
    if (!/[\p{L}\p{N}]/u.test(raw)) return text.replaceAll(raw, "");
    // Match the words even if Chinese punctuation or spacing was edited.
    for (const part of raw.split(/(?<=[。！？；])/u)) {
      const trimmed = part.trim();
      const chars = trimmed.match(/[\p{L}\p{N}]/gu);
      if (!chars) continue;
      if (chars.length === 1) {
        text = text.replaceAll(trimmed, "").replaceAll(chars[0], "");
        continue;
      }
      if (/[\p{S}]/u.test(trimmed)) {
        if (trimmed.length >= 2) text = text.replaceAll(trimmed, "");
        continue;
      }
      const phrase = chars.join(String.raw`[\p{P}\s]*`);
      text = text.replace(new RegExp('“?' + phrase + '[。！？；]*”?', 'gu'), "");
    }
    return text;
  },
  clamp(number, min, max) { return Math.min(max, Math.max(min, number)); },
  esc(value = "") {
    return String(value).replace(/[&<>'"]/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
    })[character]);
  },
  formatTime(seconds) {
    const value = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
  }
});
