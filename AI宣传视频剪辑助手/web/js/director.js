window.YH.director = (() => {
  const roles = ["人物", "采访", "后厨", "菜品", "门店", "顾客", "其他"];
  const profiles = {
    抖音: {order: ["菜品", "后厨", "人物", "门店", "顾客"], seconds: 3, bpm: 104},
    小红书: {order: ["门店", "菜品", "后厨", "顾客", "人物"], seconds: 4, bpm: 86},
    视频号: {order: ["人物", "门店", "后厨", "菜品", "顾客"], seconds: 6, bpm: 74},
    门店电视: {order: ["门店", "顾客", "人物", "后厨", "菜品"], seconds: 7, bpm: 68},
    菜单详情页: {order: ["菜品", "后厨", "顾客", "门店", "人物"], seconds: 4, bpm: 92}
  };

  function speakerOf(cue) {
    if (cue.speakerRole) return cue.speakerRole;
    if (/^(记者|提问者|采访者|主持人|问)[：:]|[？?]|请问|能不能说说|怎么样|为什么|怎么想|当时您|是什么|吗[。！]?$/u.test(cue.text.trim())) return "提问者";
    if (/^(主理人|何世榴|回答者|答)[：:]|我(们|当时|决定|想|就|选择|记得)/u.test(cue.text.trim())) return "回答者";
    return "待核对";
  }

  function highlights(segments) {
    const signals = [
      ["转折", /后来|直到|那天|没想到|终于|转折/], ["选择", /决定|放弃|坚持|宁愿|选择/],
      ["难关", /困难|难熬|最难|不敢|担心|害怕/], ["起点", /当初|第一次|那年|开始|为了/],
      ["结果", /结果|从那以后|现在|如今|回头客|三家店/], ["细节", /记得|家人|妈妈|师傅|客人|\d+年|张桌/]
    ];
    const candidates = [];
    for (let i = 0; i < segments.length; i++) {
      const start = segments[i].start;
      let text = "";
      for (let j = i; j < Math.min(segments.length, i + 3); j++) {
        const part = segments[j];
        if (speakerOf(part) === "提问者") break;
        if (!part.text?.trim() || !(part.end > part.start) || start < 0 || part.end - start > 14) break;
        if (j > i && part.start - segments[j - 1].end > 1.2) break;
        text += part.text.trim();
        if (text.length > 60) break;
        const hits = signals.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
        if (!hits.length) continue;
        const arc = hits.includes("难关") && hits.includes("选择");
        const score = hits.length * 3 + (arc ? 4 : 0) + Number(/[我她]/.test(text)) - (j - i) * .5;
        const parts = segments.slice(i, j + 1);
        if (parts.some(c => speakerOf(c) === "待核对")) hits.push("核对说话人");
        if (/没|不|并非|其实|更正|说错|只有|才是|应该是/.test(text)) hits.push("复听限定与纠正");
        candidates.push({cue: {start, end: part.end, text, parts}, reason: hits.join(" · "), score});
      }
    }
    const picks = [];
    for (const item of candidates.sort((a, b) => b.score - a.score)) {
      if (!picks.some(p => p.cue.start < item.cue.end && p.cue.end > item.cue.start)) picks.push(item);
      if (picks.length === 3) break;
    }
    return picks;
  }

  function roleOf(clip, asset) {
    if (clip.role) return clip.role;
    const tags = [clip.scene, asset?.semantic?.category, asset?.semantic?.tags, clip.name].join(" ");
    if (/采访|同期声|口述|选择/.test(tags)) return "采访";
    if (/人物|主理人|厨师/.test(tags)) return "人物";
    if (/手艺|烹饪|后厨|炒锅/.test(tags)) return "后厨";
    if (/菜品|成品|装盘|上菜/.test(tags)) return "菜品";
    if (/顾客|传递|餐桌|入席/.test(tags)) return "顾客";
    if (/门店|庭院|门头|环境|三店|成长|起步/.test(tags)) return "门店";
    return "其他";
  }

  function arrange(channel, clips, assets, subtitles, enabled) {
    const profile = profiles[channel];
    const media = new Map(assets.map(asset => [asset.id, asset]));
    let offset = 0;
    const shots = clips.map(clip => {
      const asset = media.get(clip.assetId);
      const role = roleOf(clip, asset);
      const transcript = window.YH.subtitles.transcriptFor(asset);
      const segments = clip.interview?.parts || transcript?.segments || [];
      const dialogue = segments.filter(c => c.end > clip.start && c.start < clip.end && (c.text?.trim() || transcript?.edited))
        .map(c => [Math.max(0, c.start - clip.start), Math.min(clip.end, c.end) - clip.start]);
      if (role === "采访" && !dialogue.length) dialogue.push([0, clip.end - clip.start]);
      const speech = dialogue.length > 0;
      const original = {clip, role, offset, speech, dialogue, fixed: !!(speech || clip.locked || clip.scene || role === "其他")};
      offset += Math.max(.1, clip.end - clip.start);
      return original;
    });
    // An interview or locked shot divides the edit into independent groups.
    if (enabled) {
      let start = 0;
      for (let i = 0; i <= shots.length; i++) {
        if (i < shots.length && !shots[i].fixed) continue;
        const group = shots.slice(start, i).sort((a, b) => profile.order.indexOf(a.role) - profile.order.indexOf(b.role));
        shots.splice(start, group.length, ...group);
        start = i + 1;
      }
    }
    let duration = 0;
    const cues = [];
    const cuts = shots.map(({clip, role, offset, fixed, speech, dialogue}, i) => {
      const length = clip.end - clip.start;
      const limit = i === 0 && channel === "抖音" ? 2 : profile.seconds;
      const span = enabled && !fixed ? Math.min(length, limit) : length;
      if (enabled) {
        for (const cue of subtitles) {
          const start = Math.max(0, cue.start - offset);
          const end = Math.min(span, cue.end - offset);
          if (end - start >= .001) cues.push({text: cue.text, start: duration + start, end: duration + end});
        }
      }
      duration += span;
      return {asset: clip.assetId, start: clip.start, end: clip.start + span, focus: clip.focus,
        steady: !!(clip.locked || speech), role, dialogue, cutaway: clip.interview ? clip.cutaway : undefined,
        allowTail: !clip.locked && !speech && ["后厨", "菜品", "门店"].includes(role) &&
          !window.YH.subtitles.transcriptFor(media.get(clip.assetId))};
    });
    return {clips: cuts, subtitles: enabled ? cues : subtitles, duration, bpm: profile.bpm};
  }

  const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  function wav(samples, rate, filename) {
    const count = samples.length;
    const buffer = new ArrayBuffer(44 + 2 * count), data = new DataView(buffer);
    const text = (at, s) => { for (let i = 0; i < s.length; i++) data.setUint8(at + i, s.charCodeAt(i)); };
    const u32 = (at, n) => data.setUint32(at, n, true);
    const u16 = (at, n) => data.setUint16(at, n, true);
    text(0, "RIFF"); u32(4, buffer.byteLength - 8); text(8, "WAVEfmt ");
    u32(16, 16); u16(20, 1); u16(22, 1); u32(24, rate); u32(28, rate * 2);
    u16(32, 2); u16(34, 16); text(36, "data"); u32(40, count * 2);
    if (littleEndian) {
      const pcm = new Int16Array(buffer, 44, count);
      for (let i = 0; i < count; i++) {
        const v = samples[i];
        pcm[i] = Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767);
      }
    } else {
      for (let i = 0; i < count; i++) {
        const v = samples[i];
        data.setInt16(44 + i * 2, Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767), true);
      }
    }
    return new File([buffer], filename, {type: "audio/wav"});
  }

  const scoreCache = new Map();
  // Two bars of plucked notes. Integer sample counts keep the loop on the beat.
  function score(bpm) {
    const cached = scoreCache.get(bpm);
    if (cached) return cached;
    const rate = 24000, beat = Math.round(60 * rate / bpm);
    const notes = [62, 69, 74, 76, 78, 76, 69, 66, 59, 66, 71, 74, 76, 74, 69, 66];
    const count = beat * 8;
    const samples = new Float32Array(count);
    function pluck(start, midi, amp, decay) {
      const omega = 2 * Math.PI * 440 * 2 ** ((midi - 69) / 12);
      for (let i = 0; i < rate * 2; i++) {
        const t = i / rate, a = omega * t;
        const envelope = Math.min(1, t * 150) * Math.exp(-t * decay);
        samples[(start + i) % count] += amp * envelope * (Math.sin(a) + .21 * Math.sin(2 * a) + .08 * Math.sin(3 * a));
      }
    }
    notes.forEach((note, i) => {
      const start = Math.round(i * beat / 2);
      if (i % 4 === 0) pluck(start, note - 12, .28, 3);
      pluck(start, note, i % 2 ? .14 : .28, 5);
    });
    const file = wav(samples, rate, `盐火-${bpm}.wav`);
    scoreCache.set(bpm, file);
    return file;
  }
  function matchStory(candidates, script, assets) {
    const roles = {
      开场: /碗筷|开场|餐桌/, 悬念: /碗筷|开场|餐桌/, 入席: /顾客|餐桌/,
      起步: /门头|旧照|开门/, 起点: /门头|旧照|开门/,
      选择: /主理人|采访|人物|口述/, 手艺: /后厨|烹饪|厨师|炒锅/, 上菜: /菜品|成品|装盘/,
      传递: /传菜|上菜|员工|互动|顾客/, 三店: /门店|招牌|店面|环境/, 成长: /门店|环境/,
      落点: /顾客|餐桌|收尾|成品/, 邀请: /顾客|餐桌|互动/, 记忆: /成品|餐桌|菜品/
    };
    const ordered = [];
    const details = (script.interview?.text || "").match(/红烧肉|红燒肉|炒锅|灶台|调味|备菜|后厨|传菜|递盘|接盘|上菜|门头|院子|温江|自贡|饭桌|餐桌/g) || [];
    for (const shot of script.shots) {
      const ref = script.interview;
      if (shot.name === "选择" && ref) {
        const asset = assets.find(item => item.id === ref.assetId);
        if (asset) ordered.push({asset, start: ref.start, end: ref.end, shot: shot.name, interview: ref});
        continue;
      }
      // 角色表是普通对象字面量：原型链上的键（constructor / toString / __proto__）不是正则，
      // 只写 ?. 会在 ?.test 处抛「is not a function」，让粗剪整段静默失败。
      const role = typeof shot.name === "string" && Object.prototype.hasOwnProperty.call(roles, shot.name)
        ? roles[shot.name] : null;
      let best, evidence = [];
      for (const item of candidates) {
        if (ref && item.asset.id === ref.assetId && item.start < ref.end && item.end > ref.start) continue;
        const meta = item.asset.semantic || {};
        const context = [item.semanticLabel, meta.category, meta.tags, item.asset.name].join(" ");
        if (typeof role?.test !== "function" || !role.test(context) || ordered.some(c =>
          c.asset === item.asset && c.start < item.end && c.end > item.start)) continue;
        const hits = [...new Set(details.filter(word => context.includes(word)))];
        if (!best || hits.length > evidence.length) { best = item; evidence = hits; }
      }
      if (best) ordered.push({...best, end: Math.min(best.end, best.start + shot.duration), shot: shot.name,
        semanticLabel: evidence.length ? `呼应采访：${evidence.join("、")}` : best.semanticLabel});
    }
    return ordered;
  }

  return {roles, speakerOf, highlights, matchStory, arrange, score, wav};
})();
