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
      const times = (lines.shift() || "").trim().split(/\s*-->\s*/);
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
  function transcriptFor(asset) {
    const offline = asset?.offlineTranscript;
    for (const source of [offline, asset?.transcript, asset?.semantic?.transcript]) {
      if (!Array.isArray(source?.segments)) continue;
      if (source.edited && source.segments.length) return source;
      if (source.segments.some(c => c.text?.trim() && c.end > c.start && c.start >= 0)) return source;
    }
    return null;
  }

  function project(state, total, clipDuration) {
    if (!total) return [];
    const scripted = scriptCues(state, total, clipDuration);
    let offset = 0;
    const cues = [];
    for (const clip of state.timeline) {
      if (clip.interview) {
        for (const part of clip.interview.parts) {
          cues.push({start: offset + part.start - clip.start, end: offset + part.end - clip.start, text: part.text});
        }
        offset += clipDuration(clip);
        continue;
      }
      const asset = state.assets.find(item => item.id === clip.assetId);
      const transcript = transcriptFor(asset);
      const sourceStart = transcript ? clip.start : offset;
      const sourceEnd = sourceStart + clipDuration(clip);
      for (const cue of transcript?.segments || scripted) {
        const start = Math.max(cue.start, sourceStart);
        const end = Math.min(cue.end, sourceEnd);
        if (cue.text.trim() && end > start) cues.push({
          start: offset + start - sourceStart, end: offset + end - sourceStart, text: cue.text
        });
      }
      offset += clipDuration(clip);
    }
    return cues;
  }
  function scriptCues(state, total, clipDuration) {
    if (!state.script) return [];
    if (state.script.storyCues) {
      // 纯手工时间线沿用整稿配时。智能成片即使零匹配也不能借用缺失场次。
      if (state.timeline.some(clip => "storyMatch" in clip)) {
        const cues = [];
        let offset = 0;
        for (const clip of state.timeline) {
          const match = clip.storyMatch;
          const shot = match && state.script.shots.find(item => item.name === match.name);
          if (shot && shot.duration > 0) {
            const scale = (match.end - match.start) / shot.duration;
            const project = t => offset + window.YH.utils.clamp(match.start + (t - shot.start) * scale - clip.start, 0, clipDuration(clip));
            for (const cue of state.script.storyCues) {
              if (cue.start < shot.start || cue.start >= shot.start + shot.duration) continue;
              const start = project(cue.start);
              const end = project(Math.min(cue.end, shot.start + shot.duration));
              if (end > start) cues.push({ start, end, text: cue.text });
            }
          }
          offset += clipDuration(clip);
        }
        return cues;
      }
      const scale = total / Number(state.brief.duration);
      return state.script.storyCues.map(cue => ({...cue, start: cue.start * scale, end: cue.end * scale}));
    }
    const lines = (state.script.captions && state.script.captions.length)
      ? state.script.captions.filter(Boolean)
      : [state.script.hook].filter(Boolean);
    if (!lines.length) return [];
    const per = total / lines.length;
    return lines.map((text, index) => {
      const start = Number((index * per + per * 0.08).toFixed(2));
      const span = Math.max(2, Math.min(5, per * 0.85));
      return { start, end: Number(Math.min(total, start + span).toFixed(2)), text };
    });
  }
  return {parseSrt, downloadSrt, download, project, transcriptFor};
})();
