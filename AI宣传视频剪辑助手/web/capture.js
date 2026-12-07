(() => {
  const button = document.querySelector("#captureScreen");
  const source = document.querySelector("#captureSource");
  const pause = document.querySelector("#capturePause");
  const status = document.querySelector("#captureStatus");
  const monitor = document.querySelector("#captureMonitor");
  const devices = navigator.mediaDevices;
  for (const option of source.options) {
    option.disabled = !window.MediaRecorder || !(option.value === "screen" ? devices?.getDisplayMedia : devices?.getUserMedia);
  }
  const available = [...source.options].find(option => !option.disabled);
  if (!available) {
    source.disabled = button.disabled = true;
    status.textContent = "请在支持录制的浏览器中通过 localhost 或 HTTPS 打开";
    return;
  }
  source.value = available.value;

  let recorder;
  function stopRecording() {
    if (!recorder || recorder.state === "inactive") return;
    button.disabled = true;
    pause.hidden = true;
    recorder.stop();
    releaseTracks(recorder.stream);
  }

  function releaseTracks(stream) {
    stream?.getTracks().forEach(track => track.stop());
    monitor.srcObject = null;
    monitor.hidden = true;
  }

  button.onclick = async () => {
    if (recorder) {
      stopRecording();
      return;
    }
    source.disabled = button.disabled = true;
    const screen = source.value === "screen";
    const name = screen ? "录屏" : "摄像头";
    status.textContent = "等待录制权限…";
    let stream;
    function reset() {
      releaseTracks(stream);
      recorder = null;
      source.disabled = button.disabled = false;
      button.textContent = "开始录制";
      pause.hidden = true;
      pause.onclick = null;
    }
    try {
      stream = screen ? await devices.getDisplayMedia({video: true, audio: true}) :
        await devices.getUserMedia({video: true, audio: source.value === "camera-mic"});
      if (!screen) {
        monitor.srcObject = stream;
        monitor.hidden = false;
      }
      const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      const take = new MediaRecorder(stream, mimeType ? {mimeType} : undefined);
      recorder = take;
      const parts = [];
      let failed = false;
      let elapsed = 0;
      let runningSince;
      function countActiveTime() {
        if (runningSince !== null) elapsed += performance.now() - runningSince;
        runningSince = null;
      }
      const recordingStatus = !stream.getAudioTracks().length ? "录制中（无音轨）" :
        screen ? "正在录制屏幕与共享声音" : "正在录制摄像头与麦克风";
      pause.onclick = () => {
        if (take.state === "recording") {
          take.pause();
          countActiveTime();
          pause.textContent = "继续录制";
          status.textContent = "已暂停，可继续或结束并导入";
        } else if (take.state === "paused") {
          take.resume();
          runningSince = performance.now();
          pause.textContent = "暂停录制";
          status.textContent = recordingStatus;
        }
      };
      take.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      take.onerror = () => { failed = true; };
      take.onstop = async () => {
        countActiveTime();
        releaseTracks(stream);
        button.disabled = true;
        pause.hidden = true;
        try {
          if (failed || !parts.length) {
            status.textContent = "录制中断或没有收到画面，请重试";
            return;
          }
          let blob = new Blob(parts, {type: take.mimeType || parts[0].type});
          let note = "";
          status.textContent = "正在整理视频时间轴…";
          try {
            const response = await fetch("/api/finalize-recording", {
              method: "POST", headers: {"Content-Type": blob.type}, body: blob
            });
            if (!response.ok) throw new Error();
            blob = await response.blob();
          } catch {
            note = "，已保留原始视频，拖动定位可能受限";
          }
          const ext = blob.type.includes("mp4") ? "mp4" : "webm";
          const file = new File([blob], name + "-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + ext,
            {type: blob.type});
          document.dispatchEvent(new CustomEvent("yh:recording", {detail: {file, duration: elapsed / 1000}}));
          status.textContent = name + "视频已加入素材库" + note;
        } finally { reset(); }
      };
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (recorder === take) stopRecording();
      }, {once: true});
      take.start(1000);
      runningSince = performance.now();
      button.textContent = "结束并导入";
      button.disabled = false;
      pause.hidden = false;
      pause.textContent = "暂停录制";
      status.textContent = recordingStatus;
    } catch (error) {
      reset();
      status.textContent = error.name === "NotAllowedError" ? "已取消或未获录制权限，可重新选择来源" :
        "无法开始录制，请检查所选设备和浏览器权限";
    }
  };
})();
