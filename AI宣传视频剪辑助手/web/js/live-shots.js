window.YH.liveShots = (() => {
  function waitFor(video, event, signal) {
    return new Promise((resolve, reject) => {
      const listeners = new AbortController();
      const timer = setTimeout(() => finish(new Error("视频解码超时，请更换素材")), 12000);
      function finish(error) {
        clearTimeout(timer);
        listeners.abort();
        if (error) reject(error);
        else resolve();
      }
      const options = {once: true, signal: listeners.signal};
      video.addEventListener(event, () => finish(), options);
      video.addEventListener("error", () => finish(new Error("浏览器无法解码该视频，请使用 H.264 MP4 或 WebM")), options);
      signal?.addEventListener("abort", () => finish(signal.reason), options);
    });
  }

  function release(shot) {
    shot.fit = shot.box = shot.track = shot.undoFocus = shot.grade = null;
    shot.photo?.close();
    shot.photo = null;
    const video = shot.live?.video;
    if (!video) return;
    video.pause();
    video.onseeked = null;
    URL.revokeObjectURL(video.src);
    video.removeAttribute("src");
    video.load();
    shot.live.file = null;
    shot.live = null;
  }

  async function open(file, rate) {
    if (file.size > 200 * 1024 * 1024) throw new Error("视频上限 200 MB，请先截取片段");
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const live = {video, file, name: file.name, offset: 0, level: 0, audio: null};
    try {
      const ready = waitFor(video, "loadeddata");
      video.src = URL.createObjectURL(file);
      await ready;
      if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration < .1) {
        throw new Error("视频画面或时长无效");
      }
      video.width = video.videoWidth;
      video.height = video.videoHeight;
      // Bound decoded PCM memory for the five simultaneous sources.
      if (video.duration <= 180) {
        const decoder = new OfflineAudioContext(1, 1, rate);
        const decoded = await decoder.decodeAudioData(await file.arrayBuffer()).catch(() => null);
        if (decoded) {
          live.audio = decoder.createBuffer(1, decoded.length, rate);
          const mono = live.audio.getChannelData(0);
          for (let c = 0; c < decoded.numberOfChannels; c++) {
            const channel = decoded.getChannelData(c);
            for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / decoded.numberOfChannels;
          }
          live.level = 35;
        }
      }
      return live;
    } catch (error) {
      release({live});
      throw error;
    }
  }

  function handle(previous, scene) {
    if (!previous || !scene || scene.transition === "cut") return 0;
    const requested = scene.length / 2;
    if (scene.transition === "dip") return requested;
    const outgoing = previous.live;
    const tail = outgoing ? outgoing.video.duration - outgoing.offset - (scene.start - previous.start) : Infinity;
    const available = Math.min(requested, scene.live?.offset ?? Infinity, tail);
    return available < 1 / 24 ? 0 : available;
  }

  function sourceTime(scene, t) {
    const {offset, video} = scene.live;
    // Seek just inside the frame so fractional timestamps do not resolve to its predecessor.
    return Math.min(video.duration - .001, Math.max(0, offset + t - scene.start) + .0005);
  }

  function sync(scene, t, playing) {
    const {video} = scene.live;
    const at = sourceTime(scene, t);
    const run = playing && at < video.duration - .001;
    if (!run) video.pause();
    if (Math.abs(video.currentTime - at) > (run ? .08 : .001)) video.currentTime = at;
    if (run && video.paused) video.play().catch(() => {});
  }

  async function frame(scene, t, signal) {
    signal?.throwIfAborted();
    const {video} = scene.live;
    video.pause();
    const at = sourceTime(scene, t);
    if (Math.abs(video.currentTime - at) < .0001 && !video.seeking && video.readyState >= 2) return;
    const ready = waitFor(video, "seeked", signal);
    video.currentTime = at;
    await ready;
  }

  function mix(audio, scene, end) {
    const {audio: buffer, offset, level} = scene.live;
    if (!buffer || !level || offset >= buffer.duration) return;
    const span = Math.min(end - scene.start, buffer.duration - offset);
    const fade = Math.min(.045, span / 3);
    const voice = audio.createBufferSource(), gain = audio.createGain();
    voice.buffer = buffer;
    gain.gain.setValueAtTime(0, scene.start);
    gain.gain.linearRampToValueAtTime(level / 100, scene.start + fade);
    gain.gain.setValueAtTime(level / 100, scene.start + span - fade);
    gain.gain.linearRampToValueAtTime(0, scene.start + span);
    voice.connect(gain).connect(audio.destination);
    voice.start(scene.start, offset, span);
  }
  return {open, release, sync, frame, mix, handle};
})();
