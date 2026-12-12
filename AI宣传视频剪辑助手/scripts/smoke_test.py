"""接口冒烟测试：不依赖第三方库，服务启动后直接跑。

用法：python scripts/smoke_test.py [--base http://127.0.0.1:4173]
退出码 0 表示全部通过。
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "http://127.0.0.1:4173"
for index, item in enumerate(sys.argv):
    if item == "--base" and index + 1 < len(sys.argv):
        BASE = sys.argv[index + 1]

passed: list[str] = []
failed: list[str] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    if condition:
        passed.append(name)
        print(f"  PASS  {name}")
    else:
        failed.append(f"{name} {detail}")
        print(f"  FAIL  {name} {detail}")


def get(path: str) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(BASE + path, timeout=20) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read()


def post(path: str, payload: dict | None = None, raw: bytes | None = None, headers: dict | None = None):
    body = raw if raw is not None else json.dumps(payload or {}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        BASE + path, data=body, method="POST",
        headers={"Content-Type": "application/json; charset=utf-8", **(headers or {})},
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read().decode("utf-8"))
        except json.JSONDecodeError:
            return exc.code, {}


def options(path: str, headers: dict | None = None):
    request = urllib.request.Request(BASE + path, method="OPTIONS", headers=headers or {})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, dict(response.headers)
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers)


def main() -> int:
    presets = json.loads((ROOT / "data" / "presets.json").read_text(encoding="utf-8"))
    brand = presets["brand"]
    store = presets["stores"][0]
    dishes = presets["dishes"]

    print(f"目标服务：{BASE}\n")

    print("[1] 健康检查")
    status, body = get("/api/status")
    info = json.loads(body.decode("utf-8")) if body else {}
    check("GET /api/status 返回 200", status == 200, str(status))
    check("status.ok 为真", info.get("ok") is True)
    check("能识别 ffmpeg", bool(info.get("ffmpeg")))
    check("能识别中文字体", bool(info.get("font")))
    check("离线字幕组件来源可读", info.get("offlineSpeech") in
          {"FocuSee 本地组件", "项目本地组件", "系统组件", "未配置"},
          str(info.get("offlineSpeech")))
    check("离线字幕模型列表格式正确", isinstance(info.get("offlineModels"), list))
    check("状态接口不暴露程序安装路径", "ffmpegPath" not in info)
    check("状态接口不暴露模型与服务地址", not any(key in info for key in
          ("visionModel", "transcribeModel", "textModel", "engineReason")))

    status, body = get("/api/presets")
    check("GET /api/presets 提供本版本配置", status == 200 and json.loads(body) == presets)

    print("\n[2] 静态资源与目录安全")
    check("首页可访问", get("/")[0] == 200)
    check("app.js 可访问", get("/app.js")[0] == 200)
    check("模块化工具脚本可访问", get("/js/utils.js")[0] == 200)
    check("模块化视觉分析脚本可访问", get("/js/vision-analysis.js")[0] == 200)
    for probe in ("/server.py", "/yanhu/config.py", "/data/presets.json", "/../.env.example", "/.work/x"):
        code, _ = get(probe)
        check(f"拒绝 {probe}", code == 404, f"实际 {code}")
    check("未知接口返回 404", get("/api/nope")[0] == 404)
    cross_status, _ = post("/api/script", {}, headers={"Origin": "http://invalid.example"})
    check("拒绝跨站 POST", cross_status in {400, 403}, f"实际 {cross_status}")
    option_status, option_headers = options("/api/script", {"Origin": BASE})
    check("同源预检可用", option_status == 204, f"实际 {option_status}")
    check("不开放任意来源跨域", option_headers.get("Access-Control-Allow-Origin") != "*")

    print("\n[3] 剧本与分镜")
    status, script = post("/api/script", {
        "brief": {
            "subject": "招牌盐帮菜与主理人的一天", "platform": "抖音", "duration": "30",
            "style": "烟火纪实", "ratio": "9:16",
            "sellingPoint": brand["sellingPoint"], "personality": "热情、真诚",
        },
        "brand": brand, "store": store,
    })
    check("POST /api/script 返回 200", status == 200, str(status))
    shots = script.get("shots") or []
    check("产出 7 个分镜（30 秒口径）", len(shots) == 7, f"实际 {len(shots)}")
    check("分镜含 AIGC 提示词", all(shot.get("prompt") for shot in shots))
    check("分镜时长合计接近目标时长", abs(sum(shot.get("duration", 0) for shot in shots) - 30) < 1.5,
          f"实际 {sum(shot.get('duration', 0) for shot in shots):.1f}s")
    check("钩子不为空", bool(script.get("hook")))
    check("含合规检查结果", isinstance(script.get("compliance"), dict))
    check("含拍摄清单", bool(script.get("checklist")))
    check("含发布建议", bool((script.get("publishing") or {}).get("titles")))

    print("\n[4] 菜单结构生成与优化")
    status, menu = post("/api/menu", {"brand": brand, "store": store, "dishes": dishes})
    check("POST /api/menu 返回 200", status == 200, str(status))
    items = menu.get("items") or []
    check("逐道生成文案", len(items) == len(dishes), f"{len(items)}/{len(dishes)}")
    check("每道菜都有菜单卡文案", all(item.get("card") for item in items))
    check("每道菜都有定价建议", all((item.get("pricing") or {}).get("band") for item in items))
    structure = menu.get("structure") or {}
    check("结构诊断含分类统计", bool(structure.get("categories")))
    check("结构诊断含优化建议", bool(structure.get("advice")))
    check("识别缺少饮品类目", "饮品" in (structure.get("missing") or []))

    print("\n[5] 渲染任务")
    status, job = post("/api/render", {"session": "smoke", "ratio": "9:16", "clips": []})
    check("空时间线被拒绝", status == 400, f"实际 {status}")
    check("错误信息可读", "时间线" in (job.get("error") or ""), str(job.get("error")))

    print("\n" + "=" * 46)
    print(f"通过 {len(passed)} 项，失败 {len(failed)} 项")
    for item in failed:
        print("  - " + item)
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
