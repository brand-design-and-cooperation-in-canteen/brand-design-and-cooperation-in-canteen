(() => {
  const button = document.querySelector("#captureScreen");
  const supported = navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder;
  const status = document.createElement("small");
  status.setAttribute("role", "status");
  button.closest(".panel-toolbar").after(status);
  if (!supported) {
    button.disabled = true;
    button.title = "请在支持屏幕共享的桌面浏览器中通过 localhost 或 HTTPS 打开";
    return;
  }
  let recorder = null;
  const pause = document.querySelector("#pauseCapture");
  let pausedAt = 0, pausedTime = 0;
  pause.onclick = () => {
    if (recorder?.state === "paused") {
      pausedTime += performance.now() - pausedAt;
      pausedAt = 0;
      recorder.resume();
      pause.textContent = "暂停录制";
      status.textContent = "正在录制";
    } else if (recorder?.state === "recording") {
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
    let stream, mic, context, mix;
    const release = () => {
      for (const input of [stream, mic, mix?.stream]) input?.getTracks().forEach(track => track.stop());
      if (context && context.state !== "closed") context.close().catch(() => {});
      pause.hidden = true;
    };
    const reset = () => {
      release();
      recorder = null;
      button.disabled = false;
      button.textContent = "录制屏幕";
    };
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: true});
      let input = stream;
      if (document.querySelector("#captureMic").checked) {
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
      recorder.ondataavailable = event => {
        if (event.data.size) parts.push(event.data);
        size += event.data.size;
        if (size >= 190 * 1024 * 1024 && recorder.state !== "inactive") recorder.stop();
      };
      recorder.onerror = () => { failed = true; status.textContent = "录制中断，请重新选择共享窗口"; };
      const start = performance.now();
      recorder.onstop = async () => {
        const duration = ((pausedAt || performance.now()) - start - pausedTime) / 1000;
        release();
        button.disabled = true;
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
            const response = await fetch("/api/finalize-recording", {
              method:"POST", headers:{"Content-Type":blob.type}, body:blob
            });
            if (!response.ok) throw new Error();
            blob = await response.blob();
          } catch {
            note = "，已保留原始录屏，拖动定位可能受限";
          }
          const file = new File([blob], "录屏-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + ext,
            {type:blob.type});
          document.dispatchEvent(new CustomEvent("yh:recording", {detail:{file, duration}}));
          status.textContent = "录屏已加入素材库" + note;
        } finally { reset(); }
      };
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (recorder && recorder.state !== "inactive") recorder.stop();
      }, {once:true});
      recorder.start(1000);
      pause.hidden = false;
      pause.textContent = "暂停录制";
      button.textContent = "结束并导入";
      button.disabled = false;
      status.textContent = mic ? "正在录屏并录制麦克风旁白" : stream.getAudioTracks().length ? "正在录屏并录制共享音频" : "正在录屏（无共享音频）";
    } catch (error) {
      reset();
      status.textContent = error.name === "NotAllowedError" ? "已取消或未获共享权限，可以重新录制" : "无法录屏，请检查浏览器的屏幕共享设置";
    }
  };
})();
