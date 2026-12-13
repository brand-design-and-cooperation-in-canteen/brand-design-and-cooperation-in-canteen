window.YH.framing = (() => {
  const {clamp} = window.YH.utils;
  function position(track, t) {
    const i = track.findIndex(p => p.t >= t);
    if (i < 0) return track.at(-1);
    if (!i) return track[0];
    const a = track[i - 1], b = track[i];
    const u = (t - a.t) / (b.t - a.t);
    return {x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u};
  }

  function crop(image, ratio, subject, zoom = 1) {
    const aspect = image.width / image.height;
    const width = Math.min(1, ratio / aspect) / zoom;
    const height = Math.min(1, aspect / ratio) / zoom;
    return {x: clamp(subject.x - width / 2, 0, 1 - width), y: clamp(subject.y - height / 2, 0, 1 - height), width, height};
  }

  function retention(box, frame) {
    const w = Math.min(box.x + box.w / 2, frame.x + frame.width) - Math.max(box.x - box.w / 2, frame.x);
    const h = Math.min(box.y + box.h / 2, frame.y + frame.height) - Math.max(box.y - box.h / 2, frame.y);
    return Math.round(100 * Math.max(0, w) * Math.max(0, h) / (box.w * box.h));
  }

  // Keep a fixed template so an occluder cannot become the new target.
  function matcher(first, box) {
    const {width, height} = first;
    const w = Math.max(2, Math.floor(box.w * width / 2));
    const h = Math.max(2, Math.floor(box.h * height / 2));
    const ox = clamp(Math.round(box.x * width), w, width - w);
    const oy = clamp(Math.round(box.y * height), h, height - h);
    const offsets = [];
    for (let y = -h; y < h; y += Math.ceil(h / 6)) {
      for (let x = -w; x < w; x += Math.ceil(w / 6)) offsets.push((y * width + x) * 4);
    }
    const base = (oy * width + ox) * 4;
    let last = {x: ox, y: oy};
    return frame => {
      let best = Infinity, second = Infinity, point = last;
      const radius = Math.ceil(width * .085);
      for (let y = Math.max(h, last.y - radius); y <= Math.min(height - h, last.y + radius); y++) {
        for (let x = Math.max(w, last.x - radius); x <= Math.min(width - w, last.x + radius); x++) {
          let error = 0;
          const start = (y * width + x) * 4;
          for (const offset of offsets) {
            for (let c = 0; c < 3; c++) error += Math.abs(first.data[base + offset + c] - frame.data[start + offset + c]);
            if (error > second) break;
          }
          if (error < best) { second = best; best = error; point = {x, y}; }
          else if (error < second) second = error;
        }
      }
      const lost = best > offsets.length * 3 * 38 || second === best;
      if (!lost) last = point;
      return {x: last.x / width, y: last.y / height, lost};
    };
  }

  async function track(scene, box, anchor, start, end, signal) {
    const video = scene.live.video;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(240 * video.width / Math.max(video.width, video.height));
    canvas.height = Math.round(240 * video.height / Math.max(video.width, video.height));
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    async function read(t) {
      await window.YH.liveShots.frame(scene, t, signal);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
    const first = await read(anchor);
    const points = [{x: box.x, y: box.y, t: anchor - scene.start}];
    for (const direction of [-1, 1]) {
      const locate = matcher(first, box);
      for (let t = anchor + direction / 12; t >= start && t <= end; t += direction / 12) {
        points.push({...locate(await read(t)), t: t - scene.start});
      }
    }
    points.sort((a, b) => a.t - b.t);
    return points.map((point, i) => {
      if (!i || i === points.length - 1 || point.lost) return point;
      const prev = points[i - 1], next = points[i + 1];
      return {...point, x: (prev.x + 2 * point.x + next.x) / 4, y: (prev.y + 2 * point.y + next.y) / 4};
    });
  }
  function sample(image) {
    const surface = document.createElement("canvas");
    surface.width = 96;
    surface.height = 54;
    const ctx = surface.getContext("2d");
    ctx.drawImage(image, 0, 0, 96, 54);
    const data = ctx.getImageData(0, 0, 96, 54).data;
    const levels = [], tones = [];
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const luma = .2126 * r + .7152 * g + .0722 * b;
      if (luma < 14 || luma > 241) continue;
      levels.push(luma);
      if (luma > 65 && Math.max(r,g,b) - Math.min(r,g,b) < 42) tones.push((r - b) / luma);
    }
    const median = values => values.sort((a,b) => a - b)[Math.floor(values.length / 2)];
    if (levels.length < 100) throw new Error("当前帧明暗极端，请换帧取样");
    return {luma: median(levels), cast: tones.length > 80 ? median(tones) : null};
  }

  function balance(image, reference) {
    const {luma, cast} = sample(image);
    const ev = clamp(1.3 * Math.log2((reference?.luma ?? 112) / luma), -.55, .55);
    const warm = cast === null ? 0 : clamp(Math.round(((reference?.cast ?? 0) - cast) * 40), -12, 12);
    return {ev: Number(ev.toFixed(2)), warm};
  }

  // Correct the picture layer before compositing titles and transitions.
  function grade(ctx, settings) {
    const frame = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    const data = frame.data;
    const gain = 2 ** (settings.ev / 2.2);
    const red = gain * (1 + settings.warm / 100), blue = gain * (1 - settings.warm / 100);
    for (let i = 0; i < data.length; i += 4) {
      data[i] *= red;
      data[i+1] *= gain;
      data[i+2] *= blue;
    }
    ctx.putImageData(frame, 0, 0);
  }
  return {crop, retention, position, track, sample, balance, grade};
})();
