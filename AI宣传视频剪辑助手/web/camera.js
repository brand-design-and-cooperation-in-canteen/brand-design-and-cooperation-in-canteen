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

  // 提词按句读拆行，单行控制在 22 字以内，方便一眼读完。
  function split(text) {
    const rows = [];
    for (const paragraph of text.split(/\n+/)) {
      for (const sentence of paragraph.split(/(?<=[。！？；])/u)) {
        let row = "";
        for (const clause of sentence.split(/(?<=[，、])/u)) {
          if (row && (row + clause).length > 22) { rows.push(row); row = clause; }
          else row += clause;
        }
        if (row.trim()) rows.push(row);
      }
    }
    return rows.map(row => row.trim()).filter(Boolean);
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
    button.disabled = false;
    button.textContent = "录制摄像头";
    closePrompter();
  }

  function stopRecording() {
    button.disabled = true;
    button.textContent = "正在导入…";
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

  button.onclick = async () => {
    if (recorder?.state === "recording") return stopRecording();
    button.disabled = true;
    const fail = message => { reset(); status.textContent = message; };
    let note = "";
    try {
      stream = await navigator.mediaDevices.getUserMedia({video: true, audio: true});
    } catch (error) {
      if (error.name === "NotAllowedError") return fail("已取消或未获摄像头授权，可以重新录制");
      try {
        stream = await navigator.mediaDevices.getUserMedia({video: true});
        note = "（未检测到麦克风，只录画面）";
      } catch (retry) {
        return fail(retry.name === "NotAllowedError" ? "已取消或未获摄像头授权，可以重新录制"
          : retry.name === "NotFoundError" ? "未检测到摄像头，请连接设备后重试"
          : retry.name === "NotReadableError" ? "摄像头被其他程序占用，请关闭后重试"
          : "无法启用摄像头，请检查设备与浏览器权限");
      }
    }
    try {
      const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, mimeType ? {mimeType} : undefined);
      const parts = [];
      let failed = false;
      let interrupted = false;
      const type = recorder.mimeType;
      const started = performance.now();
      recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      recorder.onerror = () => { failed = true; status.textContent = "录制中断，请重新录制"; };
      recorder.onstop = async () => {
        const duration = (performance.now() - started) / 1000;
        stream?.getTracks().forEach(track => track.stop());
        button.disabled = true;
        try {
          if (failed || !parts.length) {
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
      for (const track of stream.getTracks()) {
        track.addEventListener("ended", () => {
          if (recorder?.state !== "recording") return;
          interrupted = true;
          status.textContent = "设备中途断开，正在保存已录部分…";
          stopRecording();
        }, {once: true});
      }
      openPrompter();
      preview.srcObject = stream;
      preview.play().catch(() => {});
      recorder.start(1000);
      button.textContent = "结束并导入";
      button.disabled = false;
      status.textContent = stream.getAudioTracks().length ? "正在录制摄像头与麦克风" : "正在录制摄像头（无麦克风）";
    } catch {
      fail("无法开始录制摄像头，请检查设备与浏览器设置");
    }
  };
})();
