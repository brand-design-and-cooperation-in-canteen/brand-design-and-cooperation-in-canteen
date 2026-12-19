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
  // 录屏与摄像头录制互斥：摄像头录制期间提词浮层（含采访原话）渲染在页面上，录屏会把它一起录进去。
  let cameraBusy = false;
  document.addEventListener("yh:capture-busy", event => {
    cameraBusy = event.detail?.source === "camera" && !!event.detail.active;
  });
  button.onclick = async () => {
    if (recorder?.state === "recording") {
      recorder.stop();
      return;
    }
    if (cameraBusy) {
      status.textContent = "正在录制摄像头，请先结束摄像头录制再录屏";
      return;
    }
    button.disabled = true;
    let stream;
    const reset = () => {
      stream?.getTracks().forEach(track => track.stop());
      recorder = null;
      button.disabled = false;
      button.textContent = "录制屏幕";
      document.dispatchEvent(new CustomEvent("yh:capture-busy", {detail: {source: "screen", active: false}}));
    };
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({video: true, audio: true});
      const mimeType = ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
        .find(type => MediaRecorder.isTypeSupported(type));
      recorder = new MediaRecorder(stream, mimeType ? {mimeType} : undefined);
      const parts = [];
      let failed = false;
      const type = recorder.mimeType;
      recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
      recorder.onerror = () => { failed = true; status.textContent = "录制中断，请重新选择共享窗口"; };
      const start = performance.now();
      recorder.onstop = async () => {
        const duration = (performance.now() - start) / 1000;
        stream.getTracks().forEach(track => track.stop());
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
        if (recorder?.state === "recording") recorder.stop();
      }, {once:true});
      recorder.start(1000);
      button.textContent = "结束并导入";
      button.disabled = false;
      document.dispatchEvent(new CustomEvent("yh:capture-busy", {detail: {source: "screen", active: true}}));
      status.textContent = stream.getAudioTracks().length ? "正在录屏并录制共享音频" : "正在录屏（无共享音频）";
    } catch (error) {
      reset();
      status.textContent = error.name === "NotAllowedError" ? "已取消或未获共享权限，可以重新录制" : "无法录屏，请检查浏览器的屏幕共享设置";
    }
  };
})();
