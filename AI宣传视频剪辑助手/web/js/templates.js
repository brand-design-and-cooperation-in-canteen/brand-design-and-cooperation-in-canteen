/* 短片工程模板：保存分镜节奏、运镜、转场、调色与品牌装饰层，套用时不动素材与文案。
   模板只走白名单字段重建，任何导入内容都不会经 Object.assign 落到镜头对象上。 */
window.YH.templates = (() => {
  const KEY = "yanhu-studio-templates-v1";
  const FORMAT = "yanhu-studio-template";
  const VERSION = 1;
  const SHOTS = 5;
  const MAX_TEMPLATES = 24;
  const MAX_NAME = 24;
  const MAX_FILE_BYTES = 64 * 1024;
  const MOTIONS = ["in", "out", "pan", "still"];
  const FITS = ["manual", "contain", "follow"];
  const TRANSITIONS = ["dissolve", "wipe", "dip", "cut"];
  const LENGTHS = [0, .25, .5, .75];
  const EPS = 1e-6;
  // 控制符与零宽字符在界面里不可见：只由它们组成的名称会让下拉出现渲染为空的选项。
  // 用 Unicode 属性类覆盖整类，而不是逐段枚举：Cf 只覆盖一部分（软连字符、阿拉伯字母标记、
  // 标签字符等），组合连接符 U+034F 与变体选择符 U+FE00-FE0F 属 Mn，蒙古文元音分隔符 U+180E
  // 属 Cf；再加 Default_Ignorable_Code_Point（含谚文填充符 U+115F/U+1160/U+3164/U+FFA0）与
  // 盲文空白 U+2800。Me（包围标记）同样要收：U+20DD 组合包围圆与 U+20DE 组合包围方在下拉里
  // 渲染成 0 列墨迹的空白项，U+1ABE 组合括弧只剩 2 列。判定只在「剥掉后什么都不剩」时拒绝，
  // Windows 下拉框中的 U+1CBB、U+1CBC 也可能没有字形。其余未分配码位和私用区保持原样。
  const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}\u2800\u1CBB\u1CBC]/gu;

  function fail(message) { throw new Error(message); }

  // 只接受有限数值，并在容差内夹回区间，避免模板把取景或调色带出可控范围。
  function num(value, min, max, label) {
    if (typeof value !== "number" || !Number.isFinite(value)) fail(`${label}应为数值`);
    if (value < min - EPS || value > max + EPS) fail(`${label}应在 ${min} 到 ${max} 之间`);
    return Math.min(max, Math.max(min, value));
  }

  function pick(value, allowed, label) {
    if (!allowed.includes(value)) fail(`${label}不在允许范围内`);
    return value;
  }

  function plainObject(value, label) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) fail(`${label}应为对象`);
    return value;
  }

  function text(value, max, label) {
    if (typeof value !== "string") fail(`${label}应为文字`);
    const trimmed = value.trim();
    if (trimmed.length > max) fail(`${label}最多 ${max} 个字`);
    return trimmed;
  }

  function subjectBox(value, label) {
    if (value === null || value === undefined) return null;
    plainObject(value, label);
    const w = num(value.w, .06, 1, `${label}宽`);
    const h = num(value.h, .06, 1, `${label}高`);
    return {
      x: num(value.x, w / 2, 1 - w / 2, `${label}中心横坐标`),
      y: num(value.y, h / 2, 1 - h / 2, `${label}中心纵坐标`),
      w,
      h
    };
  }

  function tone(value, label) {
    if (value === null || value === undefined) return null;
    plainObject(value, label);
    return {
      ev: Math.round(num(value.ev, -1, 1, `${label}曝光`) * 100) / 100,
      warm: Math.round(num(value.warm, -30, 30, `${label}冷暖`))
    };
  }

  function shot(raw, index) {
    const label = `第 ${index + 1} 镜`;
    plainObject(raw, label);
    return {
      start: Math.round(num(raw.start, 0, 15, `${label}起点`) * 10) / 10,
      motion: pick(raw.motion, MOTIONS, `${label}运镜`),
      fit: pick(raw.fit, FITS, `${label}取景`),
      x: num(raw.x, 0, 1, `${label}横向位置`),
      y: num(raw.y, 0, 1, `${label}纵向位置`),
      box: subjectBox(raw.box, `${label}主体框`),
      transition: pick(raw.transition, TRANSITIONS, `${label}转场`),
      length: pick(raw.length, LENGTHS, `${label}衔接时长`),
      grade: tone(raw.grade, `${label}调色`)
    };
  }

  function validate(raw) {
    plainObject(raw, "模板");
    if (raw.format !== FORMAT) fail("这不是盐火短片工程模板文件");
    if (raw.version !== VERSION) fail(`不支持的模板版本 ${raw.version}`);
    const rawName = text(raw.name, MAX_NAME, "模板名");
    if (!rawName) fail("模板名不能为空");
    // 剥离夹在可见字符中的不可见控制/零宽字符，避免下拉框出现视觉重名的两行。
    const name = rawName.replace(INVISIBLE, "").trim();
    if (!name) fail("模板名不能只包含控制符或零宽字符");
    const film = plainObject(raw.film, "模板装饰层");
    const credit = text(film.credit, 20, "署名");
    const location = text(film.location, 28, "门店落款");
    if (!Array.isArray(raw.shots) || raw.shots.length !== SHOTS) fail(`模板应包含 ${SHOTS} 个镜头`);
    const shots = raw.shots.map(shot);
    if (shots[0].start > EPS) fail("第 1 镜起点应为 0 秒");
    for (let i = 1; i < shots.length; i++) {
      if (shots[i].start - shots[i - 1].start < .5 - EPS) fail(`第 ${i + 1} 镜起点应比上一镜晚至少 0.5 秒`);
    }
    if (shots[SHOTS - 1].start > 13.5 + EPS) fail("落版镜头起点不能晚于 13.5 秒");
    return {format: FORMAT, version: VERSION, name, film: {credit, location}, shots};
  }

  function capture(name, film, scenes) {
    if (!Array.isArray(scenes) || scenes.length !== SHOTS) fail(`当前短片应包含 ${SHOTS} 个镜头`);
    return validate({
      format: FORMAT,
      version: VERSION,
      name,
      film: {credit: film.credit, location: film.location},
      shots: scenes.map(scene => ({
        start: scene.start,
        motion: scene.motion,
        fit: scene.fit || "manual",
        x: scene.x,
        y: scene.y,
        box: scene.box || null,
        transition: scene.transition,
        length: scene.length ?? 0,
        grade: scene.grade || null
      }))
    });
  }

  function apply(scenes, template) {
    const item = validate(template);
    if (!Array.isArray(scenes) || scenes.length !== item.shots.length) fail("模板镜头数与当前短片不一致");
    scenes.forEach((scene, i) => {
      const next = item.shots[i];
      // 留下取景快照，套用后仍可用「撤销取景」回到套用前的主体与位置。
      scene.undoFocus = {fit: scene.fit, box: scene.box, track: scene.track, x: scene.x, y: scene.y};
      // 跟随采样点绑定旧素材，模板只带主体框，套用后需要重新跟随。
      Object.assign(scene, {
        motion: next.motion,
        fit: next.fit,
        x: next.x,
        y: next.y,
        transition: next.transition,
        length: next.length,
        grade: next.grade ? {...next.grade} : null,
        track: null
      });
      if (next.box) scene.box = {...next.box};
      else delete scene.box;
    });
  }

  function list() {
    let raw;
    try { raw = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
    if (!Array.isArray(raw)) return [];
    const items = [];
    for (const entry of raw) {
      try { items.push(validate(entry)); } catch { /* 丢弃损坏或被篡改的条目 */ }
    }
    return items;
  }

  function write(items) {
    try { localStorage.setItem(KEY, JSON.stringify(items)); }
    catch { fail("模板库写入失败，浏览器存储已满或被禁用"); }
  }

  function save(item) {
    // 入参一律先过白名单再落库：直接写未校验的对象，list() 读回时会把它当损坏条目丢掉，
    // 模板从库里静默消失（UI 两条入口都先校验，这里是接口自身的健壮性）。
    const clean = validate(item);
    const items = list();
    const at = items.findIndex(entry => entry.name === clean.name);
    if (at >= 0) items[at] = clean;
    else {
      if (items.length >= MAX_TEMPLATES) fail(`模板库最多保存 ${MAX_TEMPLATES} 个，请先删除不用的模板`);
      items.push(clean);
    }
    write(items);
    return items;
  }

  function remove(name) {
    const items = list().filter(entry => entry.name !== name);
    write(items);
    return items;
  }

  function parse(source, bytes = 0) {
    if (bytes > MAX_FILE_BYTES || source.length > MAX_FILE_BYTES) fail(`模板文件超过 ${MAX_FILE_BYTES / 1024} KB`);
    let raw;
    try { raw = JSON.parse(source); } catch { fail("模板文件不是合法的 JSON"); }
    return validate(raw);
  }

  function serialize(item) {
    return JSON.stringify(validate(item), null, 2);
  }

  function fileName(name) {
    const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").trim();
    return `${safe || "模板"}.yanhu-template.json`;
  }

  return {
    capture, validate, apply, list, save, remove, parse, serialize, fileName,
    limits: {maxTemplates: MAX_TEMPLATES, maxName: MAX_NAME, maxFileBytes: MAX_FILE_BYTES, shots: SHOTS}
  };
})();
