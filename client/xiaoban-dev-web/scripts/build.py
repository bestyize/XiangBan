"""Build the public static site, documents, and ZIP downloads from checked-in sources."""

import json
import shutil
import subprocess
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

APP = Path(__file__).resolve().parents[1]
ROOT = APP.parents[1]
DIST = APP / "dist"
ORIGIN = "https://dev.xiaban.xyz"
DESKTOP_DOCS = ROOT / "client/xiaoban-desktop/docs"
RUNTIME_DOCS = ROOT / "docs/architecture/app-runtime"
SKILL_NAMES = ("xiaoban-app-studio", "xiaoban-pack-studio")


def read(path):
    return path.read_text(encoding="utf-8")


def excerpt(text, begin, end):
    start = text.index(begin)
    return text[start:text.index(end, start)].strip() + "\n"


def write(destination, text):
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(text, encoding="utf-8")


def json_text(data):
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def zip_files(destination, files):
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(destination, "w") as archive:
        for name, data in sorted(files.items()):
            entry = ZipInfo(name)
            entry.compress_type = ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)


def public_docs():
    runtime = read(RUNTIME_DOCS / "README.md")
    guide = (
        "# 小伴运行时协议 2\n\n"
        "面向小游戏和小程序创作者。能力支持以客户端发布版本和 xb.can() 为准。"
        "小伴 Android 和桌面支持本地导入协议 2 作品。网页独立作品源仍待联动，iOS 宿主尚未交付。\n\n"
        + excerpt(runtime, "## 3. 应用包", "## 5. 安全模型")
        + "\n" + excerpt(runtime, "## 6. 生命周期", "## 7. SDK")
        + "\n" + excerpt(runtime, "## 7. SDK", "#### Android 轻启专用接口")
        + "\n" + excerpt(runtime, "## 8. 权限", "## 10. 发布与检查")
        + "\n## 社区发布\n\n"
        "先校验 ZIP，并在目标宿主检查首屏、返回键、读写存档和断网行为。"
        "社区上传检查另有 2000 个 ZIP 条目限制。浏览器预检和内置示例无法代替真机验证。\n"
    )
    guide = guide.replace("。样式和工具小程序子页导航见[手机端设计规范](../../product/手机端设计规范.md#43-小程序运行页)。", "。")
    desktop = read(DESKTOP_DOCS / "resource-pack-format.md")
    desktop = desktop.split("## 旧版小游戏", 1)[0] + "## 桌宠资源包" + desktop.split("## 桌宠资源包", 1)[1]
    desktop = desktop.replace("../../../docs/architecture/app-runtime/README.md", ORIGIN + "/docs/app-runtime-v2.md")
    effects = read(DESKTOP_DOCS / "effects.md").split("## 实现位置", 1)[0].rstrip() + "\n"
    pets = read(DESKTOP_DOCS / "pets.md").split("## 保存与兼容", 1)[0].rstrip() + "\n"
    pets = "\n".join(line for line in pets.splitlines() if "[伙伴 ZIP]" not in line).rstrip() + "\n"
    brief = read(RUNTIME_DOCS / "ai-brief.md").replace("[运行时规范](README.md)", "[运行时规范](app-runtime-v2.md)")
    files = {
        "app-runtime-v2.md": guide,
        "app-runtime-ai-brief.md": brief,
        "resource-pack-format.md": desktop,
        "effects.md": effects,
        "pets.md": pets,
    }
    for name, text in files.items():
        write(DIST / "docs" / name, text)
    shutil.copy2(DESKTOP_DOCS / "effect-pack-example.json", DIST / "docs/effect-pack-example.json")
    return files


def starter_art(width, height, color):
    size = min(width, height)
    center_x, center_y = width // 2, height // 2
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}">'
        f'<rect width="{width}" height="{height}" fill="{color}"/>'
        f'<circle cx="{center_x}" cy="{center_y}" r="{size * 0.23}" fill="#ffd799"/>'
        f'<circle cx="{center_x + size * 0.22}" cy="{center_y - size * 0.18}" '
        f'r="{size * 0.10}" fill="#fef5dc"/></svg>\n'
    )


def app_starter(kind, identifier, name, category, description, html, color):
    manifest = {
        "schemaVersion": 3, "runtimeProtocol": 2, "kind": kind, "id": identifier,
        "name": name, "description": description, "version": "1.0.0", "category": category,
        "icon": "icon.svg", "cover": "cover.svg", "orientation": "any",
        "input": ["touch", "mouse", "keyboard"],
    }
    return {
        "manifest.json": json_text(manifest), "index.html": html,
        "icon.svg": starter_art(192, 192, color), "cover.svg": starter_art(640, 360, color),
    }


def starters():
    src = APP / "starters"
    game = app_starter("game", "star-tap-starter", "点亮星点", "casual", "点击星点并保存进度。",
                       read(src / "game.html"), "#231e3d")
    app = app_starter("app", "temperature-starter", "温度换算", "tool", "输入摄氏温度，查看华氏温度。",
                      read(src / "app.html"), "#154848")
    zip_files(DIST / "starters/starter-game-v2.zip", game)
    zip_files(DIST / "starters/starter-app-v2.zip", app)

    broken = dict(app)
    del broken["cover.svg"]
    zip_files(DIST / "samples/quiz-missing-cover.zip", broken)

    pet_doc = read(DESKTOP_DOCS / "pets.md")
    section = excerpt(pet_doc, "## 主题 JSON（schemaVersion=1）", "## 保存与兼容")
    fence = chr(96) * 3
    pet = json.loads(section.split(fence + "json\n", 1)[1].split(fence, 1)[0])
    pet["id"] = "starter-little-garden"
    effect = json.loads(read(DESKTOP_DOCS / "effect-pack-example.json"))
    effect["id"] = "starter-glitter"
    desktop = [
        ("wallpaper", "starter-tide", "潮汐", "index.html", read(src / "wallpaper.html"), {}),
        ("effect", effect["id"], effect["name"], "effect.json", json_text(effect), {}),
        ("widget", "focus-card", "五分钟专注卡", "index.html", read(src / "widget.html"), {"width": 280, "height": 240}),
        ("pet", pet["id"], pet["name"], "pet.json", json_text(pet), {}),
    ]
    collection = {"README.txt": "将本合集解压，再分别在小伴桌面的对应资源页导入各个 ZIP。\n"}
    for kind, identifier, name, entry, data, extra in desktop:
        manifest = {"schemaVersion": 3, "kind": kind, "entry": entry, "id": identifier, "name": name, **extra}
        path = DIST / "starters/desktop" / (identifier + ".zip")
        zip_files(path, {"manifest.json": json_text(manifest), entry: data})
        collection[path.name] = path.read_bytes()
    zip_files(DIST / "starters/starter-desktop-v2.zip", collection)


def skills(documents):
    source = ROOT / "tools/claude-skills"
    files_by_skill = [
        ("app-runtime-v2.md", "app-runtime-ai-brief.md"),
        ("resource-pack-format.md", "effects.md", "pets.md", "effect-pack-example.json"),
    ]
    cli = (DIST / "scripts/xiaoban-pack-check.mjs").read_bytes()
    for name, references in zip(SKILL_NAMES, files_by_skill, strict=True):
        folder = DIST / "skills" / name
        entry = read(source / name / "SKILL.md")
        write(folder / "SKILL.md", entry)
        files = {"SKILL.md": entry, "scripts/xiaoban-pack-check.mjs": cli}
        for filename in references:
            reference = documents[filename] if filename in documents else read(DESKTOP_DOCS / filename)
            files["references/" + filename] = reference
            write(folder / "references" / filename, reference)
        folder.joinpath("scripts").mkdir()
        folder.joinpath("scripts/xiaoban-pack-check.mjs").write_bytes(cli)
        zip_files(DIST / "skills" / (name + ".zip"), {name + "/" + path: data for path, data in files.items()})


def agent_index(documents):
    links = {
        "/docs/app-runtime-v2.md": "小游戏和小程序的运行时、清单和 SDK",
        "/docs/app-runtime-ai-brief.md": "游戏与小程序创作简明规则",
        "/docs/resource-pack-format.md": "桌面壁纸、特效、组件和伙伴 V2 包",
        "/docs/effects.md": "粒子特效格式",
        "/docs/pets.md": "桌面伙伴主题格式",
        "/skills/xiaoban-app-studio/SKILL.md": "协议 2 创作 Skill",
        "/skills/xiaoban-pack-studio/SKILL.md": "桌面资源创作 Skill",
        "/schemas/manifest-app-v2.schema.json": "协议 2 清单 Schema",
        "/schemas/manifest-desktop-v2.schema.json": "桌面 V2 清单 Schema",
        "/schemas/limits.json": "文件和包体上限（字节）",
        "/starters/starter-game-v2.zip": "小游戏模板",
        "/starters/starter-app-v2.zip": "工具小程序模板",
        "/starters/starter-desktop-v2.zip": "桌面资源模板合集",
        "/sdk/xb-sdk.d.ts": "类型定义",
        "/sdk/xb-mock.js": "仅用于本地开发的浏览器模拟桥",
        "/scripts/xiaoban-pack-check.mjs": "Node.js 22+ ZIP 校验器",
    }
    index = (
        "# 小伴开发者中心\n\n"
        "> 为小伴创建游戏、小程序和桌面资源。Android 与桌面支持导入协议 2 作品，宿主能力按设备实测。\n\n"
        "游戏和工具清单使用 schemaVersion 3 与 runtimeProtocol 2。桌面资源使用 schemaVersion 3，并省略 runtimeProtocol。\n\n"
        "## 文档、模板和工具\n\n"
        + "\n".join(f"- [{title}]({ORIGIN}{path})" for path, title in links.items())
        + f"\n- [全文规范]({ORIGIN}/llms-full.txt)\n"
    )
    write(DIST / "llms.txt", index)
    full = index + "\n\n" + "\n\n".join(f"--- {ORIGIN}/docs/{name} ---\n\n{text}" for name, text in documents.items())
    write(DIST / "llms-full.txt", full)


def build():
    if DIST.exists():
        shutil.rmtree(DIST)
    shutil.copytree(APP / "src", DIST)
    subprocess.run(["node", str(APP / "scripts/generate-assets.mjs")], check=True)
    documents = public_docs()
    starters()
    skills(documents)
    agent_index(documents)
    write(DIST / "robots.txt", "User-agent: *\nDisallow: /simulator/\nSitemap: " + ORIGIN + "/sitemap.xml\n")
    write(DIST / "sitemap.xml", '<?xml version="1.0" encoding="UTF-8"?>\n'
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
          '  <url><loc>' + ORIGIN + '/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n'
          '</urlset>\n')
    write(DIST / "404.html", '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
          '<meta name="viewport" content="width=device-width, initial-scale=1">'
          '<meta name="robots" content="noindex">'
          '<title>找不到页面 · 小伴开发者中心</title><link rel="stylesheet" href="/styles.css">'
          '<main class="main-wrap"><h1>找不到页面</h1><p><a href="/">返回开发者中心</a></p></main>')
    print(f"Built {sum(path.is_file() for path in DIST.rglob('*'))} files in {DIST}")


if __name__ == "__main__":
    build()
