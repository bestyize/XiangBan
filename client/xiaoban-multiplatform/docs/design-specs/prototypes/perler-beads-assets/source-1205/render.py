
from collections import Counter
from pathlib import Path
from html import escape
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
import argparse
import json

STAGE = (1280, 1280)
PALETTE = {
    "ink": ("墨黑", "#222733"), "slate": ("岩灰", "#536479"),
    "cocoa": ("焦可可", "#52302E"), "wine": ("葡萄酒红", "#732138"),
    "plum": ("桑葚紫", "#442849"), "purple": ("鸢尾紫", "#7455A3"),
    "lilac": ("丁香紫", "#BDA5E9"), "indigo": ("夜海蓝", "#25396F"),
    "blue": ("群青", "#426FB2"), "sky": ("晴空蓝", "#86C5EC"),
    "ice": ("冰晶蓝", "#CDEAF1"), "darkteal": ("墨绿", "#164C53"),
    "teal": ("孔雀青", "#247E82"), "aqua": ("海水蓝", "#6ECFC1"),
    "olive": ("苔藓绿", "#7D943C"), "bronze": ("焦糖棕", "#986041"),
    "rust": ("陶土红", "#B94931"), "red": ("朱砂红", "#D3364F"),
    "coral": ("珊瑚红", "#F27778"), "pink": ("樱花粉", "#F3A2BE"),
    "peach": ("蜜桃", "#FBC7A7"), "orange": ("柿橙", "#EF8640"),
    "amber": ("琥珀金", "#EBA747"), "gold": ("麦芽黄", "#F8CA63"),
    "sand": ("杏仁米", "#D8AC76"), "cream": ("奶油白", "#FFF0D3"),
    "white": ("雪白", "#FFFCF5"),
}
OUTLINE = {
    "人物": "ink", "动物": "cocoa", "地标": "indigo",
    "风景": "indigo", "节日": "wine", "宇宙": "ink", "自然": "cocoa",
}

def dump(path, payload):
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def read_designs(path):
    meta, shapes = None, []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("@ "):
            if meta:
                yield meta, shapes
            meta, shapes = line[2:].split(), []
        elif line.strip() and not line.startswith("#"):
            shapes.extend(x.split() for x in line.split(";") if x.strip())
    if meta:
        yield meta, shapes

def draw_design(meta, shapes):
    im = Image.new("L", (50, 50))
    d = ImageDraw.Draw(im)
    names = list(PALETTE)
    for shape, color, *args in shapes:
        number = 0 if color == "X" else names.index(color) + 1
        nums = list(map(int, args))
        if shape == "d":
            d.ellipse(nums, fill=number)
        elif shape == "b":
            d.rectangle(nums, fill=number)
        elif shape == "q":
            d.rounded_rectangle(nums[:4], nums[4], fill=number)
        elif shape == "p":
            d.polygon(list(zip(nums[::2], nums[1::2])), fill=number)
        elif shape == "l":
            d.line(list(zip(nums[1::2], nums[2::2])), fill=number, width=nums[0], joint="curve")
        elif shape == "a":
            width, *box, start, end = nums
            d.arc(box, start, end, fill=number, width=width)
        else:
            raise ValueError(shape)
    # Pixel-precise one-cell keyline, including the inside of cut-outs.
    mask = im.point(lambda x: 255 if x else 0)
    result = Image.new("L", im.size)
    outline = names.index(OUTLINE[meta[2]]) + 1
    result.paste(outline, mask=mask.filter(ImageFilter.MaxFilter(3)))
    result.paste(im, mask=mask)
    left, top, right, bottom = result.getbbox()
    cropped = result.crop((left, top, right, bottom))
    centred = Image.new("L", (50, 50))
    centred.paste(cropped, ((51 - cropped.width)//2, (51 - cropped.height)//2))
    return centred

def components(cells):
    remaining = set(cells)
    groups = []
    while remaining:
        todo = [remaining.pop()]
        piece = set(todo)
        while todo:
            x, y = todo.pop()
            for p in ((x+1,y),(x-1,y),(x,y+1),(x,y-1)):
                if p in remaining:
                    remaining.remove(p)
                    piece.add(p)
                    todo.append(p)
        groups.append(piece)
    return sorted(groups, key=len, reverse=True)

def tinted(sprite, hexcode):
    rgb = ImageChops.multiply(sprite.convert("RGB"), Image.new("RGB", sprite.size, hexcode))
    rgb.putalpha(sprite.getchannel("A"))
    return rgb

def sprite(pack, spec):
    return Image.open(pack / spec["path"]).convert("RGBA").resize((32, 32), Image.Resampling.LANCZOS)

def svg_tile(layout):
    keyhex = {k:v["hex"] for k,v in layout["palette"].items()}
    paths = {k:[] for k in keyhex}
    for row, line in enumerate(layout["grid"]):
        col = 0
        while col < len(line):
            k = line[col]
            end = col + 1
            while end < len(line) and line[end] == k:
                end += 1
            if k in paths:
                paths[k].append(f"M{col} {row}h{end-col}v1h-{end-col}z")
            col = end
    return "".join(f'<path fill="{keyhex[k]}" d="{"".join(items)}"/>' for k,items in paths.items())

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--contact", type=Path)
    opts = parser.parse_args()
    here = Path(__file__).resolve().parent
    pack = here.parent
    manifest_path = pack / "manifest.json"
    manifest = json.loads(manifest_path.read_text())
    stage = manifest["stage"]
    assert stage["canvasPx"] == list(STAGE) and stage["columns"] == stage["rows"] == 50
    assert stage["firstPegCenterPx"] == [52, 52] and stage["pitchPx"] == 24
    names = list(PALETTE)
    base_ids = ("strawberry-corgi", "strawberry-bunny", "red-rose", "clockwork-puppet")
    rows = [r for r in manifest["levels"] if r["id"] in base_ids]
    assert tuple(x["id"] for x in rows) == base_ids
    bead_spec = manifest["shared"]["tubeBead"]
    bead = sprite(pack, bead_spec)
    highlight = sprite(pack, bead_spec["highlight"])
    fused = sprite(pack, manifest["shared"]["fusedCell"])
    swatches = {}
    for key, (_, col) in PALETTE.items():
        placed = tinted(bead, col)
        placed.alpha_composite(highlight)
        swatches[key] = placed, tinted(fused, col)
    designers = list(read_designs(here / "designs.txt"))
    assert len(designers) == 32, len(designers)
    seen = set(base_ids)
    previews = []
    for meta, shapes in designers:
        uid, name, category, accent, secondary = meta
        assert uid not in seen, uid
        seen.add(uid)
        im = draw_design(meta, shapes)
        pts = {(x,y):names[im.getpixel((x,y))-1] for y in range(50) for x in range(50) if im.getpixel((x,y))}
        groups = components(pts)
        if len(groups) != 1:
            raise ValueError((uid, [(len(g), min(g)) for g in groups]))
        keys = Counter(pts.values())
        assert 320 <= len(pts) <= 2000 and 5 <= len(keys) <= 15, (uid, len(pts), len(keys))
        assert all(1 <= x <= 48 and 1 <= y <= 48 for x,y in pts), uid
        keymap = dict(zip(keys, "ABCDEFGHIJKLMNOPQRSTUVWXYZ"))
        grid = ["".join(keymap.get(pts.get((x,y)), ".") for x in range(50)) for y in range(50)]
        left, top, right, bottom = im.getbbox()
        layout = {
            "id":uid, "name":name, "columns":50, "rows":50, "empty":".", "grid":grid,
            "palette":{keymap[key]:{"name":PALETTE[key][0],"hex":PALETTE[key][1],"count":n} for key,n in keys.items()},
            "beadCount":len(pts),
            "pieces":[{"id":uid,"name":name,"beadCount":len(pts),
                "bounds":{"column":left,"row":top,"width":right-left,"height":bottom-top}}]
        }
        folder = pack / "levels" / uid
        folder.mkdir(parents=True, exist_ok=True)
        dump(folder / "layout.json", layout)
        placed_im, fused_im = [Image.new("RGBA", STAGE) for _ in range(2)]
        for (x,y), key in pts.items():
            tube, cell = swatches[key]
            at = (52+24*x-16, 52+24*y-16)
            placed_im.alpha_composite(tube, at)
            fused_im.alpha_composite(cell, at)
        placed_im.save(folder / "placed.png", optimize=True)
        fused_im.save(folder / "fused.png", optimize=True)
        rows.append({
            "id":uid, "name":name, "theme":{"accent":PALETTE[accent][1],"secondary":PALETTE[secondary][1]},
            "layout":f"levels/{uid}/layout.json", "placed":f"levels/{uid}/placed.png", "fused":f"levels/{uid}/fused.png",
            "beadCount":len(pts), "colorCount":len(keys)
        })
        previews.append((layout, category, placed_im, fused_im))
        print(f"{uid:22} {len(pts):4} beads  {len(keys):2} colors")
    manifest["levels"] = rows
    dump(manifest_path, manifest)
    # Self-contained quick-look board: raw 50x50 pattern, beside both real PNGs.
    parts = [
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width,initial-scale=1">',
        '<title>豆豆工坊 · 32 款新增图案</title>',
        '<style>body{font:16px/1.5 system-ui,sans-serif;background:#f6efe5;color:#332923;margin:0;padding:24px}'
        'main{max-width:1120px;margin:auto}h1{margin:0 0 6px}section{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}'
        'article{padding:14px;border-radius:18px;background:#fffcf7}h3{margin:0}p{margin:6px 0 12px}'
        '.samples{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}figure{margin:0;text-align:center;font-size:13px}'
        'img,svg{display:block;width:100%;height:auto;aspect-ratio:1;background:#f1e6d8;border-radius:8px}</style>',
        '<main><h1>豆豆工坊 · 新增图案图鉴</h1><p>32 款 · 50 × 50 格 · 顺序为原始格色、圆孔摆齐、熨平成品。'
        '点开图片可看 1280 × 1280 透明原图。</p>'
    ]
    for category in dict.fromkeys(category for _,category,*_ in previews):
        parts.append(f'<h2>{escape(category)}</h2><section>')
        for layout, group, *_ in previews:
            if category != group:
                continue
            uid, title = layout["id"], escape(layout["name"])
            parts.append(f'<article id="{uid}"><h3>{title}</h3>'
                         f'<p>{layout["beadCount"]} 颗 · {len(layout["palette"])} 色 · <a href="levels/{uid}/layout.json">格图 JSON</a></p>'
                         '<div class="samples"><figure>'
                         f'<svg viewBox="0 0 50 50" role="img" aria-label="{title}的逐格图" shape-rendering="crispEdges">{svg_tile(layout)}</svg>'
                         '<figcaption>格图</figcaption></figure>'
                         + "".join(f'<figure><a href="levels/{uid}/{mode}.png"><img loading="lazy" src="levels/{uid}/{mode}.png" width="1280" height="1280" alt="{title}：{label}"></a><figcaption>{label}</figcaption></figure>' for mode,label in (("placed","圆孔摆齐"),("fused","熨平成品")))
                         +'</div></article>')
        parts.append('</section>')
    parts.append('</main></html>')
    (pack / "collection-1205.html").write_text("\n".join(parts) + "\n", encoding="utf-8")
    if opts.contact:
        page = Image.new("RGB", (1080, 560), "#f7eee2")
        font = ImageFont.load_default(size=11)
        for i,(layout,_,_,fused_im) in enumerate(previews):
            x,y=(i%8)*135, (i//8)*140
            tile=fused_im.resize((116,116), Image.Resampling.LANCZOS)
            page.paste(tile,(x+9,y+3),tile)
            ImageDraw.Draw(page).text((x+7,y+118),layout["id"],font=font,fill="#352820")
        page.save(opts.contact)

if __name__ == "__main__":
    main()
