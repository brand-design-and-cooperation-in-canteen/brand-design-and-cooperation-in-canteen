/* 浏览器本地视觉分析：抽样、帧指标与候选片段推荐。 */
window.YH = window.YH || {};

(function () {
  const { clamp } = window.YH.utils;

  function seekVideo(video, time) {
    return new Promise((resolve, reject) => {
      const done = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error("无法读取视频帧")); };
      const cleanup = () => {
        video.removeEventListener("seeked", done);
        video.removeEventListener("error", fail);
      };
      video.addEventListener("seeked", done, { once: true });
      video.addEventListener("error", fail, { once: true });
      video.currentTime = Math.min(Math.max(0, time), Math.max(0, video.duration - .05));
    });
  }

  function measureFrame(context, width, height, previous) {
    const data = context.getImageData(0, 0, width, height).data;
    let luminance = 0, saturation = 0, edges = 0, motion = 0;
    const gray = new Uint8Array(width * height);
    for (let pixel = 0, index = 0; pixel < data.length; pixel += 4, index++) {
      const red = data[pixel], green = data[pixel + 1], blue = data[pixel + 2];
      const max = Math.max(red, green, blue), min = Math.min(red, green, blue);
      const value = red * .299 + green * .587 + blue * .114;
      gray[index] = value;
      luminance += value;
      saturation += max ? (max - min) / max : 0;
      if (previous) motion += Math.abs(value - previous[index]);
    }
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const index = y * width + x;
      edges += Math.abs(gray[index + 1] - gray[index - 1])
        + Math.abs(gray[index + width] - gray[index - width]);
    }
    const count = width * height;
    return {
      brightness: luminance / count,
      saturation: saturation / count * 100,
      sharpness: edges / ((width - 2) * (height - 2) * 2),
      motion: previous ? motion / count : 0,
      gray
    };
  }

  async function analyze(asset, onProgress = () => {}) {
    const video = document.createElement("video");
    video.src = asset.url;
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () => reject(new Error("视频格式暂不受浏览器支持"));
    });
    asset.duration = Number.isFinite(video.duration) ? video.duration : asset.duration;
    const canvas = document.createElement("canvas"), width = 160;
    const height = Math.max(90, Math.round(width * (video.videoHeight || 90) / (video.videoWidth || 160)));
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const sampleCount = clamp(Math.ceil(asset.duration / 3), 5, 12), samples = [];
    let previous = null, thumbnail = "";
    for (let index = 0; index < sampleCount; index++) {
      const time = asset.duration * ((index + .5) / sampleCount);
      await seekVideo(video, time);
      context.drawImage(video, 0, 0, width, height);
      const metric = measureFrame(context, width, height, previous);
      previous = metric.gray;
      const exposure = 100 - Math.min(100, Math.abs(metric.brightness - 128) / 1.1);
      const score = Math.round(clamp(exposure * .34 + metric.sharpness * 2.1
        + Math.min(metric.saturation, 60) * .42 + Math.min(metric.motion, 32) * 1.05, 0, 100));
      samples.push({ time, brightness: metric.brightness, saturation: metric.saturation,
        sharpness: metric.sharpness, motion: metric.motion, score });
      if (index === Math.floor(sampleCount / 2)) thumbnail = canvas.toDataURL("image/jpeg", .68);
      onProgress(index + 1, sampleCount);
    }
    const average = key => samples.reduce((sum, item) => sum + item[key], 0) / samples.length;
    const tags = [];
    if (average("brightness") < 55) tags.push("暗场");
    else if (average("brightness") > 175) tags.push("明亮");
    else tags.push("曝光正常");
    tags.push(average("saturation") > 38 ? "色彩丰富" : "自然色彩");
    if (average("motion") > 15) tags.push("高动态");
    else if (average("motion") < 5) tags.push("稳定镜头");
    else tags.push("动作适中");
    if (average("sharpness") > 13) tags.push("细节清晰");
    const ranked = [...samples].filter(item => item.brightness > 28 && item.brightness < 225)
      .sort((left, right) => right.score - left.score);
    const segments = [];
    for (const point of ranked) {
      const length = point.motion > 16 ? 2.2 : 3.2;
      const start = clamp(point.time - length / 2, 0, Math.max(0, asset.duration - length));
      if (!segments.some(item => Math.abs(item.start - start) < 1.2)) {
        segments.push({ start, end: Math.min(asset.duration, start + length),
          score: point.score, motion: point.motion });
      }
      if (segments.length >= 3) break;
    }
    return {
      thumbnail,
      analysis: { score: Math.round(average("score")), brightness: Math.round(average("brightness")),
        sharpness: Math.round(average("sharpness")), saturation: Math.round(average("saturation")),
        motion: Math.round(average("motion")), tags, samples, segments }
    };
  }

  window.YH.visionAnalysis = Object.freeze({ analyze, measureFrame, seekVideo });
})();
