/* 盐火前端通用工具。先于 app.js 加载，避免主控制器重复承担基础职责。 */
window.YH = window.YH || {};

window.YH.utils = Object.freeze({
  $(selector, parent = document) { return parent.querySelector(selector); },
  $$(selector, parent = document) { return [...parent.querySelectorAll(selector)]; },
  uid() { return Math.random().toString(36).slice(2, 9); },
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
