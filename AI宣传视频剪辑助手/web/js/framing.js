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

  function gradeGains(settings) {
    const gain = 2 ** ((settings?.ev || 0) / 2.2);
    const warm = (settings?.warm || 0) / 100;
    return [gain * (1 + warm), gain, gain * (1 - warm)];
  }

  // Correct the picture layer before compositing titles and transitions.
  function grade(ctx, settings) {
    const frame = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    const data = frame.data;
    const [red, gain, blue] = gradeGains(settings);
    for (let i = 0; i < data.length; i += 4) {
      data[i] *= red;
      data[i+1] *= gain;
      data[i+2] *= blue;
    }
    ctx.putImageData(frame, 0, 0);
  }

  // Hardware-accelerated WebGL2 grading with automatic SVG feColorMatrix / CPU fallback.
  function createGrader() {
    let glCanvas = null, gl = null, program = null, texture = null;
    let uGainLoc = null, uCropLoc = null, lastImage = null, lastW = 0, lastH = 0;
    let glFailed = false;
    let svgMatrix = null, svgFilterId = null;
    let cpuCanvas = null, cpuCtx = null;

    function initWebGL2() {
      if (glFailed) return false;
      if (gl && !gl.isContextLost()) return true;
      try {
        glCanvas ||= document.createElement("canvas");
        gl = glCanvas.getContext("webgl2", {
          alpha: false, antialias: false, depth: false, stencil: false,
          premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "high-performance"
        });
        if (!gl) { glFailed = true; return false; }
        glCanvas.addEventListener("webglcontextlost", e => { e.preventDefault(); lastImage = null; }, {once: true});
        const vs = `#version 300 es
          in vec2 aPos;
          out vec2 vUv;
          void main() {
            vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
            gl_Position = vec4(aPos, 0.0, 1.0);
          }`;
        const fs = `#version 300 es
          precision highp float;
          uniform sampler2D uTex;
          uniform vec3 uGain;
          uniform vec4 uCrop;
          in vec2 vUv;
          out vec4 fragColor;
          void main() {
            vec2 uv = uCrop.xy + vUv * uCrop.zw;
            vec3 c = texture(uTex, uv).rgb * uGain;
            fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
          }`;
        const compile = (type, src) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
          return s;
        };
        program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER, vs));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fs));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "link");
        gl.useProgram(program);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(program, "aPos");
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
        texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        uGainLoc = gl.getUniformLocation(program, "uGain");
        uCropLoc = gl.getUniformLocation(program, "uCrop");
        lastImage = null;
        return true;
      } catch {
        glFailed = true;
        gl = null;
        return false;
      }
    }

    function ensureSvgFilter() {
      if (svgMatrix) return true;
      if (typeof document === "undefined" || !document.body) return false;
      try {
        const ns = "http://www.w3.org/2000/svg";
        svgFilterId = "yhGradeMatrix_" + Math.random().toString(36).slice(2, 8);
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("width", "0");
        svg.setAttribute("height", "0");
        svg.style.position = "absolute";
        svg.style.pointerEvents = "none";
        const filter = document.createElementNS(ns, "filter");
        filter.id = svgFilterId;
        filter.setAttribute("color-interpolation-filters", "sRGB");
        svgMatrix = document.createElementNS(ns, "feColorMatrix");
        svgMatrix.setAttribute("type", "matrix");
        filter.appendChild(svgMatrix);
        svg.appendChild(filter);
        document.body.appendChild(svg);
        return true;
      } catch {
        return false;
      }
    }

    function draw(targetCtx, image, cropRect, settings, dstX, dstY, dstW, dstH) {
      const [red, gain, blue] = gradeGains(settings);
      const outW = Math.max(1, Math.round(dstW));
      const outH = Math.max(1, Math.round(dstH));
      if (initWebGL2()) {
        if (glCanvas.width !== outW || glCanvas.height !== outH) {
          glCanvas.width = outW;
          glCanvas.height = outH;
          gl.viewport(0, 0, outW, outH);
        }
        const isVideo = typeof HTMLVideoElement !== "undefined" && image instanceof HTMLVideoElement;
        const iw = image.videoWidth || image.width;
        const ih = image.videoHeight || image.height;
        if (isVideo || image !== lastImage || iw !== lastW || ih !== lastH) {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
          lastImage = isVideo ? null : image;
          lastW = iw;
          lastH = ih;
        }
        gl.useProgram(program);
        gl.uniform3f(uGainLoc, red, gain, blue);
        gl.uniform4f(uCropLoc, cropRect.x, cropRect.y, cropRect.width, cropRect.height);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        targetCtx.drawImage(glCanvas, 0, 0, outW, outH, dstX, dstY, dstW, dstH);
        return "webgl2";
      }
      if ("filter" in targetCtx && ensureSvgFilter()) {
        svgMatrix.setAttribute("values", `${red} 0 0 0 0  0 ${gain} 0 0 0  0 0 ${blue} 0 0  0 0 0 1 0`);
        targetCtx.save();
        targetCtx.filter = `url(#${svgFilterId})`;
        targetCtx.drawImage(image, cropRect.x * image.width, cropRect.y * image.height,
          cropRect.width * image.width, cropRect.height * image.height, dstX, dstY, dstW, dstH);
        targetCtx.restore();
        return "svg";
      }
      cpuCanvas ||= document.createElement("canvas");
      if (cpuCanvas.width !== outW || cpuCanvas.height !== outH) {
        cpuCanvas.width = outW;
        cpuCanvas.height = outH;
        cpuCtx = cpuCanvas.getContext("2d", {willReadFrequently: true});
      }
      cpuCtx.drawImage(image, cropRect.x * image.width, cropRect.y * image.height,
        cropRect.width * image.width, cropRect.height * image.height, 0, 0, outW, outH);
      grade(cpuCtx, settings);
      targetCtx.drawImage(cpuCanvas, 0, 0, outW, outH, dstX, dstY, dstW, dstH);
      return "cpu";
    }

    return {draw, get mode() { return initWebGL2() ? "webgl2" : ("filter" in (document.createElement("canvas").getContext("2d") || {})) ? "svg" : "cpu"; }};
  }
  return {crop, retention, position, track, sample, balance, grade, gradeGains, createGrader};
})();
