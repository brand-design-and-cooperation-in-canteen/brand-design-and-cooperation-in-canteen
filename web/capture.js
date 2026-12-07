(() => {
  const button = document.querySelector("#captureScreen");
  const source = document.querySelector("#captureSource");
  const monitor = document.querySelector("#captureMonitor");
  for (const option of source.options) {
    option.disabled = !window.MediaRecorder || !(option.value === "screen" ? navigator.mediaDevices?.getDisplayMedia : navigator.mediaDevices?.getUserMedia);
  }
  const supported = [...source.options].find(option => !option.disabled);
  if (supported) source.value = supported.value;
  const status = document.createElement("small");
  status.id = "captureStatus";
  status.setAttribute("role", "status");
  button.closest(".panel-toolbar").after(status);
  if (!supported) {
    button.disabled = true;
    button.title = "请在支持屏幕共享的桌面浏览器中通过 localhost 或 HTTPS 打开";
    return;
  }
  const cameraChoice = document.querySelector("#captureCamera");
  function updateCameraControls() {
    const screen = source.value === "screen";
    document.querySelectorAll(".screen-option").forEach(el => { el.hidden = !screen; });
    document.querySelectorAll(".camera-detail").forEach(el => {el.hidden = !screen || cameraChoice.value === "off";});
  }
  source.addEventListener("change", updateCameraControls);
  cameraChoice.addEventListener("change", updateCameraControls);
  updateCameraControls();
  let recorder = null, faceRecorder = null;
  const pause = document.querySelector("#pauseCapture");
  let pausedAt = 0, pausedTime = 0;
  pause.onclick = () => {
    if (recorder?.state === "paused") {
      pausedTime += performance.now() - pausedAt;
      pausedAt = 0;
      if (faceRecorder?.state === "paused") faceRecorder.resume();
      recorder.resume();
      pause.textContent = "暂停录制";
      status.textContent = "正在录制";
    } else if (recorder?.state === "recording") {
      if (faceRecorder?.state === "recording") faceRecorder.pause();
      recorder.pause();
      pausedAt = performance.now();
      pause.textContent = "继续录制";
      status.textContent = "已暂停录制";
    }
  };
  button.onclick = async () => {
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
      return;
    }
    button.disabled = true;
    let stream, mic, camera, context, mix;
    source.disabled = true;
    const screen = source.value === "screen";
    const name = screen ? "录屏" : "摄像头";
    const corner = screen ? cameraChoice.value : "off";
    const shape = document.querySelector("#cameraShape").value;
    const cameraSize = document.querySelector("#cameraSize").value;
    const matte = !screen ? "none" : document.querySelector("#captureMatte").value;
    const release = () => {
      for (const input of [stream, mic, camera, mix?.stream]) input?.getTracks().forEach(track => track.stop());
      if (context && context.state !== "closed") context.close().catch(() => {});
      monitor.hidden = true;
      monitor.srcObject = null;
      pause.hidden = true;
    };
    const reset = () => {
      release();
      recorder = null;
      faceRecorder = null;
      button.disabled = false;
      source.disabled = false;
      button.textContent = "开始录制";
    };
    try {
      stream = screen ? await navigator.mediaDevices.getDisplayMedia({video: true, audio: true}) :
        await navigator.mediaDevices.getUserMedia({video: true, audio: source.value === "camera-mic"});
      if (!screen) {
        monitor.srcObject = stream;
        monitor.hidden = false;
      }
      let input = stream;
      if (corner !== "off") {
        camera = await navigator.mediaDevices.getUserMedia({
          video: {width: {ideal: 640}, height: {ideal: 480}, frameRate: {ideal: 24}}, audio: false
        });
      }
      if (screen && document.querySelector("#captureMic").checked) {
        mic = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true}});
        context = new AudioContext();
        await context.resume();
        mix = context.createMediaStreamDestination();
        for (const source of [stream, mic]) {
          if (source.getAudioTracks().length) context.createMediaStreamSource(source).connect(mix);
        }
        input = new MediaStream([...stream.getVideoTracks(), ...mix.stream.getAudioTracks()]);
      }
      if (document.querySelector("#captureDelay").checked) {
        for (let seconds = 3; seconds > 0; seconds--) {
          status.textContent = seconds + " 秒后开始录制";
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      if (stream.getVideoTracks()[0].readyState !== "live") throw new Error("共享已结束");
      const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(input, mimeType ? {mimeType} : undefined);
      const parts = [];
      let failed = false;
      const type = recorder.mimeType;
      let size = 0;
      pausedAt = 0;
      pausedTime = 0;
      const faceParts = [];
      let faceFinished, faceStarted = false;
      function collect(target, event) {
        if (event.data.size) target.push(event.data);
        size += event.data.size;
        if (size >= 185 * 1024 * 1024 && recorder.state !== "inactive") recorder.stop();
      }
      recorder.ondataavailable = event => collect(parts, event);
      if (camera) {
        faceRecorder = new MediaRecorder(camera, mimeType ? {mimeType} : undefined);
        faceRecorder.ondataavailable = event => collect(faceParts, event);
        faceFinished = new Promise(resolve => { faceRecorder.onstop = resolve; });
        faceRecorder.onerror = () => {
          if (recorder.state !== "inactive") recorder.stop();
        };
      }
      recorder.onerror = () => { failed = true; status.textContent = "录制中断，请重新选择共享窗口"; };
      const start = performance.now();
      recorder.onstop = async () => {
        const duration = ((pausedAt || performance.now()) - start - pausedTime) / 1000;
        button.disabled = true;
        pause.hidden = true;
        if (faceRecorder && faceRecorder.state !== "inactive") faceRecorder.stop();
        if (faceFinished && faceStarted) await faceFinished;
        release();
        try {
          if (failed || !parts.length) {
            status.textContent = "没有录到画面，请重试";
            return;
          }
          let blob = new Blob(parts, {type: type || parts[0].type});
          let ext = blob.type.includes("mp4") ? "mp4" : "webm";
          let note = "";
          status.textContent = "正在整理录屏时间轴…";
          try {
            const face = new Blob(faceParts);
            if (camera && !face.size) throw new Error("摄像头未生成画面");
            const headers = {"Content-Type": blob.type, "X-Capture-Matte": matte,
              "X-Capture-Shape": shape, "X-Capture-Size": cameraSize, "X-Capture-Corner": corner, "X-Screen-Bytes": String(blob.size)};
            const response = await fetch("/api/finalize-recording", {
              method:"POST", headers, body:face.size ? new Blob([blob, face]) : blob
            });
            if (!response.ok) throw new Error();
            blob = await response.blob();
            ext = blob.type.includes("mp4") ? "mp4" : "webm";
          } catch {
            note = "（整理失败，已保留原始屏幕画面）";
          }
          const file = new File([blob], name + "-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + ext,
            {type:blob.type});
          document.dispatchEvent(new CustomEvent("yh:recording", {detail:{file, duration}}));
          status.textContent = name + "视频已加入素材库" + note;
        } finally { reset(); }
      };
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      }, {once:true});
      recorder.start(1000);
      if (faceRecorder) {
        faceRecorder.start(1000);
        faceStarted = true;
      }
      pause.hidden = false;
      pause.textContent = "暂停录制";
      button.textContent = "结束并导入";
      button.disabled = false;
      status.textContent = !screen ? (source.value === "camera-mic" ? "正在录制摄像头与麦克风" : "正在录制摄像头（无音轨）") : mic ? "正在录屏并录制麦克风旁白" : stream.getAudioTracks().length ? "正在录屏并录制共享音频" : "正在录屏（无共享音频）";
    } catch (error) {
      reset();
      status.textContent = error.name === "NotAllowedError" ? "已取消或未获共享权限，可以重新录制" : "无法录屏，请检查所选摄像头、麦克风和屏幕共享权限";
    }
  };
})();
