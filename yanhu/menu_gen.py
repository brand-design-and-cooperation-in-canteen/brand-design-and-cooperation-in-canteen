"""菜单结构生成与优化引擎（对应赛题需求二）。

输入结构化菜品信息，输出：
- 每道菜的四套文案（菜单卡 / 一句话卖点 / 视觉呈现 / 短视频口播）
- 定价建议与毛利结构
- 整份菜单的结构诊断：分类覆盖、SKU 冗余、招牌/引流/利润款配比

与剧本引擎一样保持「本地规则 + 大模型改写」双路径，输出结构一致。
"""

from __future__ import annotations

import hashlib
from typing import Any

from . import config, llm
from .script_gen import scan_compliance

# 中餐厅常见结构基线（盐帮菜/私房菜口径），用于诊断缺口
STANDARD_CATEGORIES = ["凉菜", "热菜", "汤品", "主食", "甜品", "饮品"]

# 类目 → 器皿与视觉建议
VESSELS = {
    "凉菜": ("白瓷浅盘或粗陶平盘", "顶光 + 侧向柔光，避免反光压住食材纹理", "俯拍 45°，留白不超过 1/3"),
    "热菜": ("黑釉或铁质器皿，壁厚保温", "侧逆光勾锅气与蒸汽，色温 3800K 偏暖", "45° 三分构图，蒸汽从左上方进入画面"),
    "汤品": ("深口白瓷碗，汤面留一指高度", "顶部柔光，碗沿高光控制在一处", "正俯拍，汤面与配料层次清晰"),
    "主食": ("竹笼或浅口陶碗，衬布入画", "柔和侧光，突出碳水与蒸汽质感", "俯拍加轻微倾斜，保留器皿完整轮廓"),
    "甜品": ("小口白瓷碟，配一支金属勺", "冷调侧光，背景压暗", "极近景，画面只留主体与器皿一部分"),
    "饮品": ("透明直身杯或中式陶杯", "逆光透射，突出液体通透度", "侧逆光 + 背景虚化，杯壁水珠可见"),
}

FLAVOR_WORDS = {
    "鲜辣": ("鲜辣直给", "辣味有层次，回口带一点甜"),
    "麻辣": ("麻香清亮", "花椒的麻先到，辣味随后跟上"),
    "椒麻": ("椒麻通透", "花椒的清香压住油腻"),
    "咸鲜": ("咸鲜见底", "底味扎实，鲜味来自食材本身"),
    "酸辣": ("酸辣开胃", "酸味提神，辣味收得住"),
    "香辣": ("香辣带香", "干辣椒的香先出，辣度适中"),
    "微辣": ("微辣回甘", "辣度克制，更适合家庭客群"),
    "清淡": ("清鲜本味", "调味克制，靠食材本味撑住"),
}

TECHNIQUE_VERBS = {
    "鲜锅": "现炒现上",
    "爆炒": "旺火快炒",
    "水煮": "滚油激香",
    "干锅": "小火慢煨",
    "红烧": "慢火收汁",
    "清蒸": "清蒸锁鲜",
    "凉拌": "现拌上桌",
    "卤": "老卤入味",
    "烤": "炭火慢烤",
    "炖": "文火慢炖",
}


def _seed(*parts: str) -> int:
    return int(hashlib.md5("|".join(parts).encode("utf-8")).hexdigest()[:8], 16)


def _pick(options: list[str], seed: int) -> str:
    return options[seed % len(options)] if options else ""


def _clean(value: Any, limit: int = 120) -> str:
    return str(value or "").strip()[:limit]


def _flavor_of(dish: dict) -> str:
    flavor = _clean(dish.get("flavor"), 12)
    for key in FLAVOR_WORDS:
        if key in flavor:
            return key
    return flavor or "鲜辣"


def _technique_of(dish: dict) -> str:
    technique = _clean(dish.get("technique"), 12)
    for key, verb in TECHNIQUE_VERBS.items():
        if key in technique or key in _clean(dish.get("name"), 20):
            return verb
    return technique or "现炒现做"


def _main_ingredient(dish: dict) -> str:
    ingredients = dish.get("ingredients")
    if isinstance(ingredients, str):
        parts = [item.strip() for item in ingredients.replace(",", "、").split("、") if item.strip()]
    elif isinstance(ingredients, list):
        parts = [_clean(item, 12) for item in ingredients if _clean(item, 12)]
    else:
        parts = []
    return parts[0] if parts else _clean(dish.get("name"), 12)


def _num(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return 0.0


def _one_liner(dish: dict, seed: int) -> str:
    flavor = _flavor_of(dish)
    technique = _technique_of(dish)
    highlight = _clean(dish.get("highlight"), 24)
    if highlight:
        return highlight
    first, second = FLAVOR_WORDS.get(flavor, ("鲜辣直给", "辣味有层次"))[0], FLAVOR_WORDS.get(flavor, ("", "辣味有层次"))[1]
    return _pick([
        f"{first}，{technique}才有的锅气",
        f"{technique}，{first}",
        f"{first}，{second}",
    ], seed)


def _card(dish: dict, brand: dict, store: dict, seed: int) -> str:
    main = _main_ingredient(dish)
    flavor = _flavor_of(dish)
    technique = _technique_of(dish)
    first, second = FLAVOR_WORDS.get(flavor, ("鲜辣直给", "辣味有层次"))
    highlight = _clean(dish.get("highlight"), 30)
    story = _clean(dish.get("story"), 40)
    body = _pick([
        f"{main}，{technique}。{first}，{second}。",
        f"选{main}，{technique}出锅，{first}，{second}。",
        f"{technique}到刚断生，{main}的鲜味压得住{flavor}，{second}。",
    ], seed)
    tail = _pick([
        f"{highlight}。" if highlight else "",
        f"{story}。" if story else "",
        f"{_clean(store.get('name') or brand.get('name'), 16)}当日现做，售完为止。",
    ], seed + 1)
    return (body + tail)[:80]


def _visual(dish: dict, store: dict) -> str:
    category = _clean(dish.get("category"), 8) or "热菜"
    vessel, light, composition = VESSELS.get(category, VESSELS["热菜"])
    flavor = _flavor_of(dish)
    accent = {
        "鲜辣": "配青红椒与葱段点睛，红油不堆在盘底",
        "麻辣": "撒花椒与熟芝麻，表面留一层亮油",
        "椒麻": "淋藤椒油，配青笋或黄瓜条提亮",
        "咸鲜": "以高汤色泽为主，不加多余酱汁",
        "酸辣": "点缀泡椒与香菜，汤汁清亮",
    }.get(flavor, "以主料本色为主，点缀不超过两处")
    return f"器皿：{vessel}；光线：{light}；构图：{composition}；点缀：{accent}"


def _pricing(dish: dict, avg_price: float) -> dict:
    price = _num(dish.get("price"))
    cost = _num(dish.get("cost"))
    suggested = round(cost / 0.32, 0) if cost else price
    margin = round((price - cost) / price * 100, 1) if price and cost else None
    if not price:
        band = "未定价"
    elif avg_price and price <= avg_price * 0.7:
        band = "引流款"
    elif avg_price and price >= avg_price * 1.3:
        band = "利润款"
    else:
        band = "主力款"
    reasons = []
    if margin is not None:
        reasons.append(f"当前毛利率 {margin}%")
        if margin < 55:
            reasons.append("低于餐饮健康线 60%，建议提价或换规格")
        elif margin > 72:
            reasons.append("毛利偏高，注意与门店客单价匹配")
    if cost and suggested and abs(suggested - price) >= 6:
        reasons.append(f"按 32% 食材成本率测算建议定价 ¥{int(suggested)}")
    crowd = _clean(dish.get("crowd"), 20)
    if crowd:
        reasons.append(f"客群：{crowd}")
    return {
        "band": band,
        "price": price,
        "suggested": suggested,
        "margin": margin,
        "reason": "；".join(reasons) or "补充成本数据后可测算毛利",
    }


def _short_video(dish: dict, brand: dict, store: dict, seed: int) -> str:
    main = _main_ingredient(dish)
    flavor = _flavor_of(dish)
    technique = _technique_of(dish)
    name = _clean(dish.get("name"), 20)
    signature = (store.get("signature") or brand.get("signature") or [name])
    if isinstance(signature, str):
        signature = [item.strip() for item in signature.replace(",", "、").split("、") if item.strip()]
    opening = _pick([
        f"{name}一上桌，{flavor}先到。",
        f"别看这道{name}简单，{technique}才是关键。",
        f"在{_clean(store.get('name') or brand.get('name'), 16)}，{name}是回头客点得最多的一道。",
    ], seed)
    middle = f"选{main}，{technique}，出锅还有锅气。"
    closing = _pick([
        f"{flavor}，趁热吃。",
        f"来店点它，趁刚出锅。",
        f"{_clean(brand.get('slogan'), 20) or '今天开锅了'}。",
    ], seed + 2)
    return f"{opening}{middle}{closing}"


def build_item_local(dish: dict, brand: dict, store: dict, avg_price: float) -> dict:
    name = _clean(dish.get("name"), 24) or "未命名菜品"
    seed = _seed(name, _clean(store.get("name"), 20))
    flavor = _flavor_of(dish)
    item = {
        "name": name,
        "menuName": name,
        "subtitle": f"{flavor} · {_technique_of(dish)}",
        "oneLiner": _one_liner(dish, seed),
        "card": _card(dish, brand, store, seed),
        "visual": _visual(dish, store),
        "shortVideo": _short_video(dish, brand, store, seed),
        "category": _clean(dish.get("category"), 8) or "热菜",
        "tags": [tag for tag in [flavor, _technique_of(dish), _clean(dish.get("crowd"), 12)] if tag],
        "pricing": _pricing(dish, avg_price),
    }
    item["compliance"] = scan_compliance(" ".join([item["oneLiner"], item["card"], item["shortVideo"]]))
    return item


def diagnose(items: list[dict], dishes: list[dict]) -> dict:
    total = len(items)
    counts: dict[str, int] = {}
    for item in items:
        counts[item["category"]] = counts.get(item["category"], 0) + 1

    missing = [name for name in STANDARD_CATEGORIES if counts.get(name, 0) == 0]
    flags: list[dict] = []
    advice: list[str] = []

    price_list = [item["pricing"]["price"] for item in items if item["pricing"]["price"]]
    avg_price = round(sum(price_list) / len(price_list), 1) if price_list else 0.0
    bands: dict[str, list[str]] = {}
    for item in items:
        bands.setdefault(item["pricing"]["band"], []).append(item["name"])

    for band, expected in (("引流款", "建议 20–30%"), ("主力款", "建议 50–60%"), ("利润款", "建议 15–25%")):
        share = round(len(bands.get(band, [])) / total * 100) if total else 0
        flags.append({"type": "结构配比", "label": band, "value": f"{share}%", "expected": expected})

    if total and len(bands.get("引流款", [])) == 0:
        advice.append("缺少引流款：建议挑 1–2 道成本可控、出餐快的菜品做低价入口，用于拉新。")
    if total and len(bands.get("利润款", [])) == 0:
        advice.append("缺少利润款：建议把毛利最高、出品稳定的一道菜做成招牌推荐位。")
    if missing:
        advice.append(f"分类存在缺口：{'、'.join(missing)}。多点管理下建议每店至少具备凉菜/热菜/汤品/主食四类骨架。")
    if total < 12:
        advice.append(f"当前 {total} 道菜，SKU 偏少；私房菜建议 12–20 道，兼顾选择面与出品稳定性。")
    if total > 28:
        advice.append(f"当前 {total} 道菜，SKU 偏多；建议按销量与毛利砍掉长尾，控制在 28 道以内。")

    flavors: dict[str, int] = {}
    for item in items:
        for tag in item["tags"][:1]:
            flavors[tag] = flavors.get(tag, 0) + 1
    heavy = [name for name, count in flavors.items() if count >= 4]
    if heavy:
        advice.append(f"味型重复度偏高：{'、'.join(heavy)} 各占 4 道以上，建议替换 1–2 道改用其他味型，避免菜单同质化。")

    low_margin = [
        item["name"] for item in items
        if item["pricing"]["margin"] is not None and item["pricing"]["margin"] < 55
    ]
    if low_margin:
        advice.append(f"毛利率低于 55% 的菜品：{'、'.join(low_margin[:5])}，建议调整规格或采购价。")

    risky = [item["name"] for item in items if not item["compliance"]["passed"]]
    if risky:
        advice.append(f"以下菜名/文案含广告法极限词，需改写：{'、'.join(risky[:5])}。")

    return {
        "total": total,
        "categories": [{"name": name, "count": count} for name, count in sorted(counts.items(), key=lambda kv: -kv[1])],
        "missing": missing,
        "bands": {key: {"count": len(value), "items": value[:8]} for key, value in bands.items()},
        "avgPrice": avg_price,
        "flags": flags,
        "advice": advice,
    }


def build_local(brand: dict, store: dict, dishes: list[dict]) -> dict:
    priced = [_num(dish.get("price")) for dish in dishes if _num(dish.get("price"))]
    avg_price = round(sum(priced) / len(priced), 1) if priced else 0.0
    items = [build_item_local(dish, brand, store, avg_price) for dish in dishes]
    return {
        "engine": "local",
        "store": _clean(store.get("name"), 30),
        "brand": _clean(brand.get("name"), 30),
        "items": items,
        "structure": diagnose(items, dishes),
    }


SYSTEM = (
    "你是餐饮品牌的菜单与内容顾问，服务成都盐帮菜品牌「{brand}」。"
    "任务：为每道菜写可直接印刷到菜单卡上的文案，并给出视觉呈现与短视频口播。"
    "要求：具体、有画面感、口语化，避免「鲜美可口」「色香味俱全」这类空话；"
    "不使用广告法极限词；每道菜文案不超过 80 字。只输出 JSON，不要 Markdown。"
    "JSON 结构：{{\"items\":[{{\"name\":\"原菜名\",\"menuName\":\"菜单名\",\"subtitle\":\"味型副标题\","
    "\"oneLiner\":\"一句话卖点（16 字内）\",\"card\":\"菜单卡描述（40–70 字）\","
    "\"visual\":\"视觉呈现建议\",\"shortVideo\":\"15 秒口播脚本\","
    "\"tags\":[\"味型\",\"技法\"]}}]}}"
)


def build(brand: dict, store: dict, dishes: list[dict]) -> dict:
    if config.API_ONLY and not llm.available():
        raise llm.LLMError("API 版需要配置 AI_API_KEY 后重启工作台")
    skeleton = build_local(brand, store, dishes)
    if not llm.available() or not dishes:
        return skeleton

    payload = {
        "品牌": brand,
        "门店": store,
        "菜品": dishes[:24],
    }
    try:
        data = llm.json_chat(
            SYSTEM.format(brand=_clean(brand.get("name"), 20) or "示例餐馆"),
            "菜品清单与品牌上下文如下，请逐道输出文案：\n" + str(payload)[:8000],
            temperature=0.8,
        )
    except llm.LLMError as exc:
        if config.API_ONLY:
            raise
        skeleton["engine"] = f"local（模型不可用：{exc}）"
        return skeleton

    incoming = data.get("items") if isinstance(data.get("items"), list) else []
    by_name = {item.get("name") for item in skeleton["items"]}
    for index, item in enumerate(skeleton["items"]):
        if index >= len(incoming) or not isinstance(incoming[index], dict):
            continue
        source = incoming[index]
        for key in ("menuName", "subtitle", "oneLiner", "card", "visual", "shortVideo"):
            value = source.get(key)
            if isinstance(value, str) and value.strip():
                item[key] = _clean(value, 200)
        tags = source.get("tags")
        if isinstance(tags, list) and tags:
            item["tags"] = [_clean(tag, 12) for tag in tags if _clean(tag, 12)][:3]
        item["compliance"] = scan_compliance(
            " ".join([item["oneLiner"], item["card"], item["shortVideo"]])
        )

    skeleton["structure"] = diagnose(skeleton["items"], dishes)
    skeleton["engine"] = "remote"
    skeleton["matched"] = len(incoming) >= len(skeleton["items"]) and len(by_name) > 0
    return skeleton
