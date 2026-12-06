"""剧本与分镜引擎。

两条路径：
1. 本地规则引擎（默认）：风格模板 × 平台惯例 × 门店变量，产出可执行的剧本、分镜与 AIGC 提示词；
2. 大模型路径：在本地骨架之上让模型改写文案与画面描述，失败即回退，保证演示不中断。

两者的输出结构完全一致，前端无需区分。
"""

from __future__ import annotations

import hashlib
from typing import Any

from . import config, llm

# 广告法常见极限词，用于自动合规检查（模板里刻意不用，但用户输入与模型输出可能带进来）
LIMIT_WORDS = [
    "最好", "最佳", "最强", "最优", "最低", "最高级", "第一", "唯一", "独家",
    "顶级", "国家级", "世界级", "纯天然", "绝对", "首选", "王牌", "神器",
    "100%", "百分百", "永不", "彻底", "根治",
]

STYLES: dict[str, dict[str, Any]] = {
    "烟火纪实": {
        "tone": "手持纪实感，低饱和暖调，锅气与蒸汽可见",
        "music": "川味打击乐，由慢到快，保留锅铲与油爆同期声",
        "hooks": [
            "真正的鲜辣，不在滤镜里，在{sig}出锅的那一秒。",
            "在{store}，{subject}是从一口热锅开始的。",
            "这口锅气，是{principal}每天守到凌晨换来的。",
        ],
        "captions": ["{hook}", "热油一响，鲜辣就来了", "{brand} · 今天开锅了"],
        "beats": [
            ("清晨门头", "店门与晨光，招牌入画，留 1 秒安静", "全景推近", "自然晨光", "环境原声", 1.0),
            ("备菜特写", "手部处理{sig}主料，刀工与水汽", "近景特写", "侧顶光", "砧板声", 1.0),
            ("食材下锅", "主料入热油，油花与蒸汽同时爆开", "近景跟拍", "灶火主光", "爆油声", 1.4),
            ("锅气颠勺", "厨师颠勺，火焰与蒸汽一起升腾", "中景手持", "灶火逆光", "锅铲声", 1.5),
            ("主理人讲述", "主理人自然讲述选材坚持，保留口音", "中近景", "窗边柔光", "同期声", 1.2),
            ("成品摆盘", "成品装盘，热气未散，筷子夹起拉丝", "特写", "顶光加侧光", "轻微环境声", 1.2),
            ("顾客反应", "顾客夹菜、点头、交谈的自然瞬间", "中景抓拍", "室内暖光", "现场人声", 1.0),
            ("招牌定格", "招牌菜定格，门店名与地址信息入画", "全景", "稳定光", "音乐收尾", 1.0),
        ],
    },
    "菜品冲击": {
        "tone": "高对比强色彩，快切卡点，成品极近景开场",
        "music": "强鼓点 128BPM，切点踩鼓，结尾留半秒静音",
        "hooks": [
            "别眨眼，{sig}最香的三秒现在开始。",
            "{subject}的鲜辣，是听得见声音的那种。",
            "这一口下去，{store}的招牌就立住了。",
        ],
        "captions": ["{hook}", "一锅一锅现炒，只做刚出锅那一口", "{brand} · 鲜辣有层次"],
        "beats": [
            ("成品开场", "成品极近景，酱汁还在冒泡", "微距", "硬质顶光", "鼓点起", 1.6),
            ("辣椒快切", "干辣椒、花椒、鲜椒依次快切三连", "特写", "高色温侧光", "切菜声踩点", 1.2),
            ("下锅爆炒", "主料入锅，大火包裹整个画面", "近景", "火光", "爆油声", 1.4),
            ("颠勺慢放", "颠勺慢动作，火焰拉出橙红色轨迹", "中景升格", "逆光", "音乐上扬", 1.4),
            ("浇汁细节", "滚油浇在辣椒面上，红油激起", "微距", "侧逆光", "滋啦声", 1.3),
            ("夹菜拉近", "筷子夹起，红油垂落", "特写", "柔和侧光", "节奏停顿", 1.2),
            ("菜名收尾", "菜名与到店引导同屏，品牌符号压角", "图形画面", "平面光", "收尾鼓点", 1.0),
        ],
    },
    "人物故事": {
        "tone": "低机位长镜，自然光，粗颗粒胶片感",
        "music": "温暖木吉他，环境声保留，人声优先",
        "hooks": [
            "做{sig}这件事，{principal}认真了很多年。",
            "在{store}，每一道菜都先是人的故事。",
            "{subject}不是一道菜，是{principal}的一天。",
        ],
        "captions": ["{hook}", "手艺这件事，急不来", "{brand} · 有来处的盐帮味"],
        "beats": [
            ("人物背影", "主理人换工作服、系围裙的背影", "中景长镜", "侧窗自然光", "环境声", 1.2),
            ("手部细节", "手部处理食材的细节，指节与刀光", "特写", "柔光", "原声放大", 1.3),
            ("同期采访", "主理人自述一句朴素的话，直视镜头", "近景手持", "窗光", "同期声", 1.5),
            ("团队沟通", "后厨与前厅交接，简短对话", "中景", "室内光", "现场声", 1.0),
            ("烹饪过程", "完整烹饪过程，火光映在脸上", "中景到近景", "火光", "锅气声", 1.4),
            ("人物与菜", "主理人与成品同框，轻轻放盘", "中景", "顶光", "环境声", 1.2),
            ("一句收尾", "主理人一句朴素的收尾，画面留白", "近景", "自然光", "音乐收", 1.0),
        ],
    },
    "精致东方": {
        "tone": "对称构图，深色留白，慢门与浅景深",
        "music": "新中式器乐，留白节奏，古琴与呼吸感",
        "hooks": [
            "今天开锅了，慢慢成就{sig}。",
            "{subject}，是{store}写给盐帮菜的一封慢信。",
            "急火是手艺，慢工是心意。",
        ],
        "captions": ["{hook}", "今天开锅了", "{brand} · 盐帮菜的当代表达"],
        "beats": [
            ("静物开场", "器皿、粗盐与食材的静物构图，暗部留白", "俯拍对称", "单侧窗光", "环境静音", 1.4),
            ("手工处理", "手工处理食材的慢细节，水珠与纹理", "微距", "柔光", "轻器乐", 1.3),
            ("火焰升腾", "火焰升腾的慢动作，色温偏暖", "中景升格", "低角度逆光", "火焰声", 1.4),
            ("慢动作烹饪", "烹饪过程慢放，蒸汽在光里成形", "近景升格", "侧逆光", "器乐推进", 1.4),
            ("东方摆盘", "对称构图摆盘，留白与器皿呼应", "俯拍", "顶部柔光", "留白", 1.2),
            ("人物剪影", "人物与空间剪影，只留手部动作", "全景", "逆光剪影", "环境声", 1.1),
            ("印章收尾", "品牌印章式图形收尾，门店信息", "图形画面", "平面光", "余音", 1.0),
        ],
    },
}

PLATFORMS: dict[str, dict[str, Any]] = {
    "抖音": {
        "note": "前三秒必须是动作或反差，字幕大、断句短，结尾留 0.5 秒静止帧便于完播",
        "hookSeconds": 3,
        "hashtags": ["#本地美食", "#盐帮菜", "#门店探店", "#后厨现场"],
        "titlePattern": "{sig}｜{store}的招牌，刚出锅那一口",
    },
    "小红书": {
        "note": "首帧即封面，画面更亮、更干净，文案重结构（感受 + 价格 + 位置）",
        "hookSeconds": 2,
        "hashtags": ["#成都美食", "#私房菜", "#盐帮菜", "#探店笔记"],
        "titlePattern": "在{store}吃到{sig}，{brand}的鲜辣是有层次的",
    },
    "视频号": {
        "note": "节奏偏慢、信息更完整，适合 45 秒以上，可加主理人口述",
        "hookSeconds": 4,
        "hashtags": ["#成都美食", "#手艺人的一天", "#餐饮品牌"],
        "titlePattern": "{principal}与{sig}：{store}的一天",
    },
}


def _seed(*parts: str) -> int:
    digest = hashlib.md5("|".join(parts).encode("utf-8")).hexdigest()
    return int(digest[:8], 16)


def _pick(options: list[str], seed: int, offset: int = 0) -> str:
    return options[(seed + offset) % len(options)] if options else ""


def _clean(value: Any, limit: int = 200) -> str:
    text = str(value or "").strip()
    return text[:limit]


def _signature(brand: dict, store: dict) -> str:
    dishes = store.get("signature") or brand.get("signature") or []
    if isinstance(dishes, str):
        dishes = [item.strip() for item in dishes.split("、") if item.strip()]
    return _clean(dishes[0], 20) if dishes else "招牌菜"


def _shot_count(duration: int) -> int:
    if duration <= 15:
        return 5
    if duration <= 30:
        return 7
    if duration <= 45:
        return 9
    return 11


def _blueprints(style: str) -> list[tuple]:
    return STYLES.get(style, STYLES["烟火纪实"])["beats"]


def _select_shots(style: str, count: int) -> list[tuple]:
    beats = _blueprints(style)
    if count >= len(beats):
        return list(beats)
    step = len(beats) / count
    picked = [beats[min(len(beats) - 1, int(round(index * step)))] for index in range(count)]
    # 保证开场与收尾固定：首镜用 beats[0]，末镜用 beats[-1] 的收尾语义
    picked[0] = beats[0]
    if len(beats) > 2:
        picked[-1] = beats[-1]
    unique: list[tuple] = []
    for beat in picked:
        if beat not in unique:
            unique.append(beat)
    return unique


def _prompt(style: str, beat: tuple, brand: dict, store: dict, ratio: str) -> str:
    tone = STYLES.get(style, STYLES["烟火纪实"])["tone"]
    _, visual, camera, light, sound, _ = beat
    return (
        f"{tone}；画面：{visual}；景别与运镜：{camera}；光线：{light}；"
        f"场景：{_clean(store.get('name') or brand.get('name'), 20)}门店实景，餐饮后厨与前厅；"
        f"品牌调性：{_clean(brand.get('slogan'), 24) or '烟火气'}；"
        f"{ratio} 竖构图，手持真实质感，轻微颗粒，25fps，自然色彩，无字幕无水印"
    )


NEGATIVE = "文字水印、logo 错乱、手指畸形、面部崩坏、过度磨皮、塑料质感、过曝、画面拉伸、多手多脚"


def _voiceover(brief: dict, brand: dict, store: dict, seed: int) -> str:
    selling = _clean(brief.get("sellingPoint"), 160) or _clean(brand.get("sellingPoint"), 160)
    personality = _clean(brief.get("personality"), 40) or "、".join(brand.get("personality") or ["真诚"])
    subject = _clean(brief.get("subject"), 40) or _signature(brand, store)
    opening = _pick([
        f"我们相信，好味道不必说得太玄。{selling}",
        f"{subject}这件事，说复杂是手艺，说简单是用心。{selling}",
        f"盐帮菜的底子是鲜辣，{_clean(brand.get('name'), 16)}想给它一点新的表达。{selling}",
    ], seed, 1)
    closing = _pick([
        f"这就是{subject}背后的日常：{personality}。",
        f"{personality}，是我们对每一道菜的态度。",
        f"来{_clean(store.get('name') or brand.get('name'), 16)}，吃一口有来处、也有新意的味道。",
    ], seed, 2)
    return f"{opening} {closing}"


def build_local(brief: dict, brand: dict, store: dict) -> dict:
    style = brief.get("style") or "烟火纪实"
    platform = brief.get("platform") or "抖音"
    ratio = brief.get("ratio") or "9:16"
    try:
        total = max(10, min(120, int(float(brief.get("duration") or 30))))
    except (TypeError, ValueError):
        total = 30

    seed = _seed(_clean(brief.get("subject"), 60), style, platform, str(total), _clean(store.get("name"), 30))
    pattern = STYLES.get(style, STYLES["烟火纪实"])
    plat = PLATFORMS.get(platform, PLATFORMS["抖音"])
    signature = _signature(brand, store)
    subject = _clean(brief.get("subject"), 40) or signature

    hook_vars = {
        "sig": signature,
        "subject": subject,
        "store": _clean(store.get("name") or brand.get("name"), 20),
        "principal": _clean(brand.get("principal"), 20) or "主理人",
        "brand": _clean(brand.get("name"), 20),
    }
    hook = _pick(pattern["hooks"], seed, 0).format(**hook_vars)
    hook_vars["hook"] = hook

    shots_raw = _select_shots(style, _shot_count(total))
    weights = [item[5] for item in shots_raw]
    unit = total / sum(weights)
    shots: list[dict] = []
    cursor = 0.0
    previous_unique_key = ""
    for index, beat in enumerate(shots_raw):
        name, visual, camera, light, sound, weight = beat
        scene_key = name
        duration = round(weight * unit, 2)
        if index == len(shots_raw) - 1:
            duration = round(max(0.8, total - cursor), 2)
        shots.append({
            "index": index + 1,
            "name": name,
            "direction": visual,
            "camera": camera,
            "light": light,
            "sound": sound,
            "start": round(cursor, 2),
            "duration": duration,
            "prompt": _prompt(style, beat, brand, store, ratio),
            "negative": NEGATIVE,
            "key": scene_key,
        })
        cursor += duration
        previous_unique_key = scene_key

    captions = [line.format(**hook_vars) for line in pattern["captions"]]
    voiceover = _voiceover(brief, brand, store, seed)

    shot_list = sorted({shot["name"] for shot in shots})
    checklist = [
        {"item": "器材", "detail": "手机/微单 + 稳定器；补一支 50mm 或手机长焦拍特写"},
        {"item": "光线", "detail": "优先自然侧光；灶台镜头补一盏小型补光灯，避免顶光过曝"},
        {"item": "声音", "detail": "单独录一段 30 秒环境声与锅气声，供后期垫底"},
        {"item": "必须拍到的镜头", "detail": "、".join(shot_list[:6])},
        {"item": "道具", "detail": f"{signature}所需主料与器皿，门店招牌、菜单卡入画 1 次"},
        {"item": "合规", "detail": "涉及员工/顾客出镜需取得授权；不出现价格误导与绝对化用语"},
    ]

    titles = [plat["titlePattern"].format(**hook_vars)]
    titles.append(f"{subject}｜{signature}背后的{_clean(brief.get('personality'), 20) or '手艺'}")
    titles.append(_pick([
        f"在{_clean(store.get('name'), 16)}，把盐帮菜做成了这样",
        f"{signature}出锅的那一秒，{_clean(store.get('name'), 16)}最有烟火气",
    ], seed, 3))

    compliance = scan_compliance(" ".join([hook, voiceover, *captions, *titles]))

    return {
        "engine": "local",
        "style": style,
        "platform": platform,
        "ratio": ratio,
        "duration": total,
        "hook": hook,
        "voiceover": voiceover,
        "music": pattern["music"],
        "tone": pattern["tone"],
        "captions": captions,
        "shots": shots,
        "checklist": checklist,
        "publishing": {
            "titles": titles,
            "cover": f"{signature} · 刚出锅",
            "hashtags": plat["hashtags"],
            "firstComment": f"{_clean(store.get('name') or brand.get('name'), 20)}｜地址与营业时间按门店补充；到店报「{signature}」可咨询当日限量",
            "platformNote": plat["note"],
            "hookSeconds": plat["hookSeconds"],
        },
        "compliance": compliance,
        "tags": [platform, f"{total} 秒", style, ratio, _clean(brand.get("name"), 12) or "品牌"],
    }


def scan_compliance(text: str) -> dict:
    hits = [word for word in LIMIT_WORDS if word in text]
    return {
        "passed": not hits,
        "hits": hits,
        "advice": "建议替换为可验证的具体描述（如「当日现炒」「手工现切」）" if hits else "未发现广告法极限词",
    }


SYSTEM = (
    "你是成都盐帮菜品牌「{brand}」的内容总监，为门店拍摄 15–60 秒竖屏宣传短视频。"
    "风格要求：有人情味、有烟火气、避免机械化套话；不得使用广告法极限词。"
    "只输出 JSON，不要 Markdown。JSON 字段：hook（前三秒钩子，一句）、voiceover（旁白，80–140 字）、"
    "captions（3 条字幕，数组）、shots（数组，每项含 name、direction（画面描述，含动作细节）、"
    "camera（景别与运镜）、light（光线）、sound（声音设计）、prompt（AIGC 视频生成提示词，"
    "包含画面、景别、光线、构图、质感、负面约束））、checklist（拍摄执行清单，数组）。"
)


def build(brief: dict, brand: dict, store: dict) -> dict:
    """本地骨架 + （可用时）大模型改写。"""
    if config.API_ONLY and not llm.available():
        raise llm.LLMError("API 版需要配置 AI_API_KEY 后重启工作台")
    skeleton = build_local(brief, brand, store)
    if not llm.available():
        return skeleton

    context = {
        "品牌": brand,
        "门店": store,
        "创作简报": brief,
        "参考结构": [
            {"name": shot["name"], "时长": shot["duration"]} for shot in skeleton["shots"]
        ],
    }
    try:
        data = llm.json_chat(
            SYSTEM.format(brand=_clean(brand.get("name"), 20) or "示例餐馆"),
            "请按以下上下文重写剧本与分镜，保持分镜数量与时长结构不变：\n"
            + str(context)[:6000],
            temperature=0.8,
        )
    except llm.LLMError as exc:
        if config.API_ONLY:
            raise
        skeleton["engine"] = f"local（模型不可用：{exc}）"
        return skeleton

    if isinstance(data.get("hook"), str) and data["hook"].strip():
        skeleton["hook"] = _clean(data["hook"], 120)
    if isinstance(data.get("voiceover"), str) and data["voiceover"].strip():
        skeleton["voiceover"] = _clean(data["voiceover"], 400)
    if isinstance(data.get("captions"), list):
        captions = [_clean(item, 60) for item in data["captions"] if _clean(item, 60)]
        if captions:
            skeleton["captions"] = captions[:4]
    model_shots = data.get("shots") if isinstance(data.get("shots"), list) else []
    for index, shot in enumerate(skeleton["shots"]):
        incoming = model_shots[index] if index < len(model_shots) else {}
        if not isinstance(incoming, dict):
            continue
        for key in ("name", "direction", "camera", "light", "sound", "prompt"):
            value = incoming.get(key)
            if isinstance(value, str) and value.strip():
                shot[key] = _clean(value, 300)
    if isinstance(data.get("checklist"), list):
        incoming = [
            {"item": _clean(item.get("item"), 20), "detail": _clean(item.get("detail"), 160)}
            for item in data["checklist"]
            if isinstance(item, dict) and item.get("item")
        ]
        if incoming:
            skeleton["checklist"] = incoming[:8]

    skeleton["engine"] = "remote"
    skeleton["compliance"] = scan_compliance(
        " ".join([skeleton["hook"], skeleton["voiceover"], *skeleton["captions"]])
    )
    return skeleton
