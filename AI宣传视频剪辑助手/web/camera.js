(() => {
  const button = document.querySelector("#captureCamera");
  const status = document.createElement("small");
  status.id = "cameraStatus";
  status.setAttribute("role", "status");
  button.closest(".panel-toolbar").after(status);
  // 品牌短片只认文件输入框（#adVideo），素材库与短片之间没有现成通道；录好的文件又只存在于内存里。
  // 这里给一条显式入口：把同一个 File 交给「导入视频」那条既有路径，不另写一套载入逻辑。
  const filmInput = document.querySelector("#adVideo");
  const filmButton = document.createElement("button");
  filmButton.type = "button";
  filmButton.className = "button ghost";
  filmButton.id = "cameraToFilm";
  filmButton.textContent = "带入短片当前镜头";
  filmButton.hidden = true;
  button.after(filmButton);
  // 麦克风被拒时浏览器不会告诉你是哪一路被拒：给一个显式的「只录画面」入口，不自动重试
  // （对 NotAllowedError 自动重试只会再弹一次权限框，体验更差）。
  const videoOnly = document.createElement("button");
  videoOnly.type = "button";
  videoOnly.className = "button ghost";
  videoOnly.id = "cameraVideoOnly";
  videoOnly.textContent = "只录画面";
  videoOnly.hidden = true;
  filmButton.after(videoOnly);
  let lastFile = null;
  const prompter = document.querySelector("#cameraPrompter");
  const lines = document.querySelector("#cameraPrompterLines");
  const sourceLabel = document.querySelector("#cameraPrompterSource");
  const toggle = document.querySelector("#cameraPrompterToggle");
  const preview = document.querySelector("#cameraPreview");
  const supported = navigator.mediaDevices?.getUserMedia && window.MediaRecorder;
  if (!supported) {
    button.disabled = true;
    button.title = "请在支持摄像头采集的桌面浏览器中通过 localhost 或 HTTPS 打开";
    status.textContent = "当前浏览器无法录制摄像头";
    return;
  }

  let recorder = null;
  let stream = null;
  let cursor = 0;
  let onKey = null;
  let recordStartedAt = 0;
  let mediaReady = null;
  // 录屏与摄像头录制互斥：提词浮层（含采访原话）渲染在页面上，同时开着录屏会把它一起录进去。
  let screenBusy = false;
  document.addEventListener("yh:capture-busy", event => {
    screenBusy = event.detail?.source === "screen" && !!event.detail.active;
  });
  const announce = active => document.dispatchEvent(
    new CustomEvent("yh:capture-busy", {detail: {source: "camera", active}}));
  const SCREEN_BUSY = "正在录屏，请先结束录屏再录制摄像头";

  // 失败后不能让上一条录像继续挂在「带入短片」上：它会覆盖当前镜头，而且这条路径不留撤销快照。
  function clearBridge() {
    lastFile = null;
    filmButton.hidden = true;
  }

  const DENIED = "未获摄像头或麦克风授权，可以重新录制";
  const reason = error => error?.name === "NotAllowedError" ? DENIED
    : error?.name === "NotFoundError" ? "未检测到摄像头，请连接设备后重试"
    : error?.name === "NotReadableError" ? "摄像头被其他程序占用，请关闭后重试"
    : "无法启用摄像头，请检查设备与浏览器权限";
  const fail = message => { reset(); clearBridge(); videoOnly.hidden = true; status.textContent = message; };

  // 单行上限按浮层实际放得下的字数取：浮层宽 min(520px, 92vw)，去掉三层左右内边距（16 + 4 + 8）
  // 后 li 内容宽 464px，字号 22px → 21.09 字；实测 21 字是 1 个视觉行、22 字会折成 2 个。
  // 页面没有自定义滚动条样式，行数多时经典滚动条还会再占约 15px（449px → 20.4 字），所以取 20：
  // 不管有没有滚动条，一行提词都只占一个视觉行。
  const MAX_ROW = 20;
  // 超长从句按 MAX_ROW 硬折：英文优先在空格处断，避免把单词切开；中文没有空格就是硬切。
  // 不把代理对切成两半，否则折行处会留下半个字符。
  function hardWrap(clause) {
    const out = [];
    let rest = clause;
    while (rest.length > MAX_ROW) {
      const space = rest.lastIndexOf(" ", MAX_ROW);
      let cut = space > MAX_ROW / 2 ? space : MAX_ROW;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xD800 && code <= 0xDBFF) cut -= 1;
      out.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) out.push(rest);
    return out;
  }

  // 按标记切分但保留标记本身。不用 lookbehind：camera.js 是经典脚本，
  // Safari < 16.4 会在解析期抛 SyntaxError，整份脚本不执行。
  function cut(text, marks) {
    const out = [];
    let buffer = "";
    for (const ch of text) {
      buffer += ch;
      if (marks.includes(ch)) { out.push(buffer); buffer = ""; }
    }
    if (buffer) out.push(buffer);
    return out;
  }

  // 提词按句读拆行，单行不超过 MAX_ROW 字（含句首从句、无标点长句与英文），保证一行就是一行。
  function split(text) {
    const rows = [];
    const push = row => { const trimmed = row.trim(); if (trimmed) rows.push(trimmed); };
    for (const paragraph of text.split(/\n+/)) {
      for (const sentence of cut(paragraph, "。！？；!?;")) {
        let row = "";
        for (const clause of cut(sentence, "，、,：:")) {
          for (const piece of hardWrap(clause)) {
            if (row && (row + piece).length > MAX_ROW) { push(row); row = piece; }
            else row += piece;
          }
        }
        push(row);
      }
    }
    return rows;
  }

  // 优先用采访整理里的原话，其次采访原文，最后退回分镜台词。
  function scriptSource() {
    const interview = document.querySelector("#filmInterview")?.value.trim();
    if (interview) return {label: "采访整理", text: interview};
    const raw = document.querySelector("#interviewRaw")?.value.trim();
    if (raw) return {label: "采访原文", text: raw};
    const shots = [...document.querySelectorAll("#filmList button")]
      .map(row => row.children[2]?.textContent.trim() || "").filter(Boolean);
    if (shots.length) return {label: "分镜台词", text: shots.join("\n")};
    return {label: "暂无提纲", text: "还没有采访提纲，可先在「策划与剧本」填写采访整理或粘贴采访原文。"};
  }

  function show(index) {
    const items = [...lines.children];
    if (!items.length) return;
    cursor = Math.max(0, Math.min(index, items.length - 1));
    items.forEach((item, i) => item.classList.toggle("is-current", i === cursor));
    items[cursor].scrollIntoView({block: "center"});
  }

  function openPrompter() {
    const {label, text} = scriptSource();
    const rows = split(text);
    lines.hidden = false;
    toggle.textContent = "收起提词";
    lines.replaceChildren(...rows.map(row => {
      const item = document.createElement("li");
      item.textContent = row;
      return item;
    }));
    sourceLabel.textContent = `${label} · 共 ${rows.length} 行`;
    prompter.hidden = false;
    show(0);
    onKey = event => {
      const step = {ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1}[event.key];
      if (!step) return;
      // 输入框里的方向键属于光标，不该被提词导航吃掉。
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      show(cursor + step);
    };
    document.addEventListener("keydown", onKey);
  }

  function closePrompter() {
    if (onKey) document.removeEventListener("keydown", onKey);
    onKey = null;
    prompter.hidden = true;
    lines.replaceChildren();
    sourceLabel.textContent = "";
    preview.srcObject = null;
  }

  function reset() {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    recorder = null;
    mediaReady = null;
    button.disabled = false;
    button.textContent = "录制摄像头";
    closePrompter();
    announce(false);
  }

  // 刚开播就结束只会拿到 init 段：finalize 的 ffmpeg -c copy 处理不完整 MP4 会失败，
  // playable() 也读不出画面（videoWidth 为 0），最后只能报「没有录到画面」。
  // 冷启动时编码器出第一块数据能晚到 1.3–1.9 秒（实测），1 秒内结束有 5/8 概率拿到 9 KB 残缺输入。
  // 所以「开播不足 2 秒就点结束」需要兜底：先补满 2 秒，补满后若还没有任何真实媒体数据落地
  // （累计 >= 1 KB，36 B 的 init 段不算），再等首个分片，最多 1 秒。
  // 2 秒以上结束的录制一律不拉长；设备断开时两样都不等，先把已录部分保住。
  const MIN_RECORD_MS = 2000;
  const CHUNK_WAIT_MS = 1000;
  async function stopRecording(patient = true) {
    if (recorder?.state !== "recording") return;
    button.disabled = true;
    button.textContent = "正在导入…";
    const early = performance.now() - recordStartedAt < MIN_RECORD_MS;
    if (patient && early) {
      const wait = recordStartedAt + MIN_RECORD_MS - performance.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      if (mediaReady) {
        await Promise.race([mediaReady, new Promise(resolve => setTimeout(resolve, CHUNK_WAIT_MS))]);
      }
    }
    if (recorder?.state === "recording") recorder.stop();
  }

  // 只有能解出画面的文件才进素材库，避免断开时静默产出空文件。
  async function playable(blob) {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    const url = URL.createObjectURL(blob);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("timeout")), 8000);
        video.onloadeddata = () => { clearTimeout(timer); resolve(); };
        video.onerror = () => { clearTimeout(timer); reject(new Error("decode")); };
        video.src = url;
      });
      return video.videoWidth > 0 && video.videoHeight > 0;
    } catch {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  document.querySelector("#cameraPrev").onclick = () => show(cursor - 1);
  document.querySelector("#cameraNext").onclick = () => show(cursor + 1);
  toggle.onclick = () => {
    lines.hidden = !lines.hidden;
    toggle.textContent = lines.hidden ? "展开提词" : "收起提词";
  };
  lines.onclick = event => {
    const item = event.target.closest("li");
    if (item) show([...lines.children].indexOf(item));
  };
  filmButton.onclick = () => {
    if (!lastFile || !filmInput) return;
    const transfer = new DataTransfer();
    transfer.items.add(lastFile);
    filmInput.files = transfer.files;
    filmInput.dispatchEvent(new Event("change"));
    status.textContent = "已带入品牌短片的当前镜头";
  };

  async function record(mediaStream, note) {
    stream = mediaStream;
    try {
      // 显式优先 H.264：/api/finalize-recording 用 -c copy 不转码，VP9-in-MP4 在不少剪辑软件里兼容性弱。
      const mimeType = ["video/mp4;codecs=avc1,opus", "video/mp4;codecs=avc1", "video/mp4",
        "video/webm;codecs=vp8,opus", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(mediaStream, mimeType ? {mimeType} : undefined);
      const parts = [];
      let failed = false;
      let interrupted = false;
      const type = recorder.mimeType;
      const started = performance.now();
      // mediaReady 在第一块真正的媒体数据落地时兑现；stopRecording() 等它，但最多再等 CHUNK_WAIT_MS。
      let resolveMedia = null;
      let bytes = 0;
      mediaReady = new Promise(resolve => { resolveMedia = resolve; });
      recorder.ondataavailable = event => {
        if (!event.data.size) return;
        parts.push(event.data);
        bytes += event.data.size;
        // 开头那块只有 36 字节的 init 段不算媒体分片：放行条件是「500 ms 之后」且「累计超过 1 KB」，
        // 也就是至少已经有一块真正的媒体数据进了 parts，finalize 的 -c copy 才拿得到视频流。
        if (resolveMedia && performance.now() - recordStartedAt >= 500 && bytes >= 1024) {
          resolveMedia();
          resolveMedia = null;
        }
      };
      recorder.onerror = () => { failed = true; status.textContent = "录制中断，请重新录制"; };
      recorder.onstop = async () => {
        const duration = (performance.now() - started) / 1000;
        mediaStream.getTracks().forEach(track => track.stop());
        button.disabled = true;
        try {
          if (failed || !parts.length) {
            clearBridge();
            status.textContent = interrupted ? "设备中途断开，没有录到画面，请重试" : "没有录到画面，请重试";
            return;
          }
          let blob = new Blob(parts, {type: type || parts[0].type});
          const ext = blob.type.includes("mp4") ? "mp4" : "webm";
          let keep = "";
          status.textContent = "正在整理摄像头素材…";
          try {
            const response = await fetch("/api/finalize-recording", {
              method: "POST", headers: {"Content-Type": blob.type}, body: blob
            });
            if (!response.ok) throw new Error();
            const finalized = await response.blob();
            if (!finalized.size) throw new Error();
            blob = finalized;
          } catch {
            keep = "，已保留原始录制，拖动定位可能受限";
          }
          if (!blob.size || !(await playable(blob))) {
            clearBridge();
            status.textContent = interrupted ? "设备中途断开，没有录到画面，请重试" : "没有录到画面，请重试";
            return;
          }
          const file = new File([blob], "摄像头-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + ext,
            {type: blob.type});
          lastFile = file;
          filmButton.hidden = !filmInput;
          document.dispatchEvent(new CustomEvent("yh:recording", {detail: {file, duration}}));
          status.textContent = "摄像头素材已加入素材库" + note + keep +
            (interrupted ? "（设备中途断开，已保存已录部分）" : "");
        } finally { reset(); }
      };
      // 权限被撤销或设备拔出都会触发 ended：安全收尾，不留空文件。
      for (const track of mediaStream.getTracks()) {
        track.addEventListener("ended", () => {
          if (recorder?.state !== "recording") return;
          interrupted = true;
          status.textContent = "设备中途断开，正在保存已录部分…";
          stopRecording(false);
        }, {once: true});
      }
      openPrompter();
      preview.srcObject = mediaStream;
      preview.play().catch(() => {});
      recordStartedAt = performance.now();
      recorder.start(1000);
      button.textContent = "结束并导入";
      button.disabled = false;
      announce(true);
      status.textContent = mediaStream.getAudioTracks().length ? "正在录制摄像头与麦克风" : "正在录制摄像头（无麦克风）";
    } catch {
      fail("无法开始录制摄像头，请检查设备与浏览器设置");
    }
  }

  button.onclick = async () => {
    if (recorder?.state === "recording") return stopRecording();
    if (screenBusy) { status.textContent = SCREEN_BUSY; return; }
    button.disabled = true;
    videoOnly.hidden = true;
    let note = "";
    try {
      stream = await navigator.mediaDevices.getUserMedia({video: true, audio: true});
    } catch (error) {
      if (error.name === "NotAllowedError") {
        // 不自动重试：麦克风被拒时再请求一次只会再弹权限框。改成给一个显式入口。
        fail(DENIED);
        videoOnly.hidden = false;
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({video: true});
        note = "（未检测到麦克风，只录画面）";
      } catch (retry) {
        return fail(reason(retry));
      }
    }
    await record(stream, note);
  };

  videoOnly.onclick = async () => {
    if (screenBusy) { status.textContent = SCREEN_BUSY; return; }
    videoOnly.hidden = true;
    button.disabled = true;
    try {
      stream = await navigator.mediaDevices.getUserMedia({video: true});
    } catch (error) {
      return fail(reason(error));
    }
    await record(stream, "（只录画面）");
  };
})();
