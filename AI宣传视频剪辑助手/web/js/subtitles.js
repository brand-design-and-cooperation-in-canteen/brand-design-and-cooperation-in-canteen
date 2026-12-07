/* 素材字幕使用原片时间；成片导出由 editor.getSubtitles() 映射时间线。 */
window.YH = window.YH || {};
window.YH.subtitles = (() => {
  function parseTime(value) {
    const parts = /^(\d+):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
    if (!parts) return NaN;
    return Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) + Number(parts[4]) / 1000;
  }

  function parseSrt(source, duration) {
    const blocks = source.trim().replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/);
    const cues = blocks.map((block, index) => {
      const lines = block.split("\n");
      if (/^\d+$/.test(lines[0].trim())) lines.shift();
      const times = lines.shift().trim().split(/\s*-->\s*/);
      const [start, end] = times.map(parseTime);
      const text = lines.join("\n").trim();
      if (times.length !== 2 || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text)
        throw new Error("第 " + (index + 1) + " 段的 SRT 时间码或字幕无效");
      if (start >= duration || end > duration + .05)
        throw new Error("第 " + (index + 1) + " 段超出素材时长，请确认字幕对应当前视频");
      return {start, end: Math.min(end, duration), text};
    });
    return cues.sort((left, right) => left.start - right.start);
  }

  function download(contents, filename, type) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([contents], {type}));
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  function downloadSrt(cues, filename) {
    function stamp(seconds) {
      const ms = Math.round(seconds * 1000);
      const two = n => String(n).padStart(2, "0");
      return two(Math.floor(ms / 3600000)) + ":" + two(Math.floor(ms / 60000) % 60) +
        ":" + two(Math.floor(ms / 1000) % 60) + "," + String(ms % 1000).padStart(3, "0");
    }
    const blocks = cues.filter(cue => cue.text.trim()).map((cue, i) =>
      [String(i + 1), stamp(cue.start) + " --> " + stamp(cue.end), cue.text.trim().replace(/\r?\n/g, "\r\n")].join("\r\n"));
    download("\uFEFF" + blocks.join("\r\n\r\n") + "\r\n", filename + ".srt", "application/x-subrip");
  }
  return {parseSrt, downloadSrt, download};
})();
