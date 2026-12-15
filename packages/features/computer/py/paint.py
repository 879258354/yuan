#!/usr/bin/env python3
# 笔触渲染器：把「笔画清单」算成一张图。
#
# 为什么走这条路：在 PS 里逐笔描边，一笔带羽化要 400ms 以上，整张要几小时；
# 同样的笔触用 numpy/PIL 光栅化是毫秒级，而且可重复、可调参。
#
# 用法：
#   python paint.py cat out.png 1024
#   python paint.py spec spec.json out.png 1024
#
# 笔画 = {points:[[x,y],...], width, color:[r,g,b], opacity, blur, taper}
# 坐标是 0~1 归一化，渲染时按画布尺寸放大。

import json
import math
import sys
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def _rgb(c):
    if isinstance(c, str):
        c = c.lstrip("#")
        return [int(c[i:i + 2], 16) for i in (0, 2, 4)]
    return list(c)[:3]


def _stroke_mask(size, pts, width, blur, taper, fill=False):
    w, h = size
    m = Image.new("L", size, 0)
    d = ImageDraw.Draw(m)
    if fill:
        d.polygon([(p[0], p[1]) for p in pts], fill=255)
    else:
        n = len(pts)
        for i in range(n - 1):
            x0, y0 = pts[i]
            x1, y1 = pts[i + 1]
            t = i / max(1, n - 2)
            # 两端收笔：中间粗、两头细
            k = 1.0 if not taper else max(0.15, math.sin(math.pi * t) ** 0.6)
            wd = max(0.6, width * k)
            d.line([x0, y0, x1, y1], fill=255, width=int(round(wd)))
            r = wd / 2
            d.ellipse([x0 - r, y0 - r, x0 + r, y0 + r], fill=255)
    if blur > 0:
        m = m.filter(ImageFilter.GaussianBlur(blur))
    return m


def _blend(base, top, mode):
    b = np.asarray(base).astype(np.float32) / 255.0
    t = np.asarray(top).astype(np.float32) / 255.0
    ta = t[..., 3:4]
    rgb = t[..., :3]
    if mode == "multiply":
        out = b[..., :3] * rgb
    elif mode == "screen":
        out = 1.0 - (1.0 - b[..., :3]) * (1.0 - rgb)
    elif mode == "overlay":
        out = np.where(b[..., :3] < 0.5, 2 * b[..., :3] * rgb, 1 - 2 * (1 - b[..., :3]) * (1 - rgb))
    else:
        out = rgb
    mixed = b[..., :3] * (1.0 - ta) + out * ta
    alpha = np.clip(b[..., 3:4] + ta, 0, 1)
    return Image.fromarray(np.dstack([np.clip(mixed, 0, 1) * 255, alpha * 255]).astype(np.uint8), "RGBA")


def render(spec):
    W = int(spec.get("width", 1024))
    H = int(spec.get("height", W))
    bg = spec.get("background", [252, 250, 246])
    canvas = Image.new("RGBA", (W, H), tuple(_rgb(bg)) + (255,))
    stats = {"strokes": 0, "layers": 0}

    for layer in spec.get("layers", []):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        for st in layer.get("strokes", []):
            pts = [(p[0] * W, p[1] * H) for p in st["points"]]
            if len(pts) < 2:
                continue
            blur = float(st.get("blur", 0.6)) * (W / 1024.0)
            mask = _stroke_mask(
                (W, H),
                pts,
                float(st.get("width", 3)) * (W / 1024.0),
                blur,
                st.get("taper", True),
                bool(st.get("fill", False)),
            )
            col = tuple(_rgb(st.get("color", [30, 30, 30])))
            op = float(st.get("opacity", 1.0))
            if op < 1.0:
                mask = mask.point(lambda v, o=op: int(v * o))
            paint = Image.new("RGBA", (W, H), col + (0,))
            paint.putalpha(mask)
            img = Image.alpha_composite(img, paint)
            stats["strokes"] += 1
        if layer.get("blur"):
            img = img.filter(ImageFilter.GaussianBlur(float(layer["blur"]) * (W / 1024.0)))
        canvas = _blend(canvas, img, layer.get("blend", "normal"))
        stats["layers"] += 1
    return canvas, stats


# ---------------- 火柴人：骨架 + 关键帧 ----------------
# 动画的难点在「动作」，不在「渲染」：骨架只有十几个关节，
# 渲染就是几十条线，一帧几毫秒，120 帧也只要几百毫秒。

def stick_frame(t, size):
    """t in [0,1) → 一帧的笔画（走路循环）"""
    ph = t * 2 * math.pi
    ink = [40, 38, 36]
    w = size / 512.0

    bob = 0.012 * abs(math.sin(ph))
    hip = (0.5, 0.575 - bob)
    neck = (0.5, 0.325 - bob)
    head = (0.5, 0.245 - bob)

    def limb(x, y, a1, l1, a2, l2):
        x1 = x + math.sin(a1) * l1
        y1 = y + math.cos(a1) * l1
        x2 = x1 + math.sin(a2) * l2
        y2 = y1 + math.cos(a2) * l2
        return [[x, y], [x1, y1], [x2, y2]]

    def line(pts, width=4.0, op=1.0):
        return {"points": pts, "width": width * w, "color": ink, "opacity": op, "blur": 0.35 * w, "taper": True}

    strokes = []
    # 躯干
    strokes.append(line([neck, hip], 5.0))
    # 头
    strokes.append({"points": [[head[0] + math.cos(a) * 0.062, head[1] + math.sin(a) * 0.062] for a in
                               [i / 28 * 2 * math.pi for i in range(29)]],
                    "width": 4.0 * w, "color": ink, "opacity": 1.0, "blur": 0.3 * w, "taper": False})

    # 腿：大腿摆动 + 膝盖弯曲
    for side, off in ((-1, 0.0), (1, math.pi)):
        p = ph + off
        thigh = 0.48 * math.sin(p)
        knee = max(0.0, -math.sin(p)) * 0.9
        pts = limb(hip[0] + side * 0.012, hip[1], thigh, 0.14, thigh - knee, 0.14)
        strokes.append(line(pts, 5.0))
        # 脚
        foot = pts[-1]
        strokes.append(line([foot, [foot[0] + side * 0.045, foot[1] + 0.002]], 4.0))

    # 手臂：与腿反相
    for side, off in ((-1, math.pi), (1, 0.0)):
        p = ph + off
        up = 0.35 * math.sin(p)
        elbow = 0.35 + 0.25 * max(0.0, math.sin(p))
        pts = limb(neck[0] + side * 0.052, neck[1] + 0.022, up + side * 0.10, 0.105, up + side * 0.08 + elbow * 0.25, 0.10)
        strokes.append(line(pts, 4.2))

    # 地面
    strokes.append({"points": [[0.22, 0.905], [0.78, 0.905]], "width": 2.0 * w, "color": [120, 116, 110],
                    "opacity": 0.35, "blur": 1.2 * w, "taper": True})
    return strokes


def stick_anim(size=512, frames=24, fps=24):
    return {"width": size, "height": size, "background": [250, 249, 246], "layers": []}, frames, fps


# ---------------- 猫脸：参数化笔触 ----------------

def cat_spec(size=1024, seed=7):
    rng = np.random.default_rng(seed)

    fur = [233, 176, 118]
    fur_dark = [198, 132, 78]
    fur_light = [250, 219, 176]
    muzzle = [252, 238, 222]
    ink = [44, 36, 32]
    pink = [228, 148, 150]
    amber = [196, 132, 52]

    def jitter(c, amt=10):
        return [int(max(0, min(255, v + rng.integers(-amt, amt + 1)))) for v in c]

    def ellipse(cx, cy, rx, ry, n=48, a0=0, a1=2 * math.pi):
        return [[cx + math.cos(a0 + (a1 - a0) * i / n) * rx, cy + math.sin(a0 + (a1 - a0) * i / n) * ry] for i in range(n + 1)]

    # 底色层：先铺实（fill 是面，不是线），再叠毛发
    base = [
        {"points": ellipse(0.5, 0.54, 0.235, 0.202, 64), "fill": True, "color": fur, "opacity": 1.0, "blur": 1.2},
        {"points": ellipse(0.5, 0.63, 0.115, 0.075, 48), "fill": True, "color": muzzle, "opacity": 0.95, "blur": 2.5},
    ]
    for sx in (-1, 1):
        cx = 0.5 + sx * 0.155
        base.append({"points": [[cx - 0.085, 0.465], [cx - 0.02, 0.235], [cx + 0.075, 0.425]], "fill": True, "color": fur,
                     "opacity": 1.0, "blur": 1.2})
        base.append({"points": [[cx - 0.045, 0.43], [cx - 0.018, 0.305], [cx + 0.038, 0.40]], "fill": True,
                     "color": pink, "opacity": 0.6, "blur": 2.0})

    # 毛发：只在轮廓上半圈和两侧，短、密、有方向
    fur_strokes = []
    for i in range(180):
        a = -math.pi * 1.05 + (i / 180) * math.pi * 1.9
        r = 0.235
        x0 = 0.5 + math.cos(a) * r * 0.96
        y0 = 0.54 + math.sin(a) * r * 0.96 * 0.92
        length = rng.uniform(0.012, 0.034)
        x1 = 0.5 + math.cos(a) * (r + length)
        y1 = 0.54 + math.sin(a) * (r + length) * 0.92
        fur_strokes.append({
            "points": [[x0, y0], [(x0 + x1) / 2 + rng.uniform(-0.008, 0.008), (y0 + y1) / 2], [x1, y1]],
            "width": rng.uniform(1.8, 4.2),
            "color": jitter(fur_dark if i % 4 == 0 else fur, 12),
            "opacity": rng.uniform(0.35, 0.7),
            "blur": 0.7, "taper": True,
        })
    # 额头短毛
    for i in range(60):
        x = 0.5 + rng.uniform(-0.12, 0.12)
        y = 0.38 + rng.uniform(-0.04, 0.04)
        fur_strokes.append({
            "points": [[x, y], [x + rng.uniform(-0.006, 0.006), y + 0.02], [x + rng.uniform(-0.012, 0.012), y + 0.038]],
            "width": rng.uniform(1.6, 3.2), "color": jitter(fur_light, 10),
            "opacity": rng.uniform(0.2, 0.45), "blur": 0.9, "taper": True,
        })

    # 眼睛：杏形眼白 → 琥珀虹膜 → 竖瞳 → 高光
    eyes = []
    for sx in (-1, 1):
        cx = 0.5 + sx * 0.088
        eyes.append({"points": ellipse(cx, 0.505, 0.052, 0.042, 40), "fill": True, "color": [252, 246, 236], "opacity": 1.0, "blur": 0.8})
        eyes.append({"points": ellipse(cx, 0.505, 0.036, 0.034, 36), "fill": True, "color": amber, "opacity": 0.95, "blur": 1.2})
        eyes.append({"points": ellipse(cx, 0.505, 0.012, 0.030, 24), "fill": True, "color": [30, 24, 22], "opacity": 0.95, "blur": 0.8})
        eyes.append({"points": ellipse(cx - 0.012, 0.494, 0.009, 0.008, 16), "fill": True, "color": [255, 255, 255], "opacity": 0.95, "blur": 0.4})
        # 上眼线
        eyes.append({"points": ellipse(cx, 0.50, 0.062, 0.05, 30, math.pi * 1.05, math.pi * 1.95), "width": 3.0,
                     "color": ink, "opacity": 0.9, "blur": 0.4, "taper": True})

    # 鼻子 / 嘴
    face = [
        {"points": [[0.472, 0.585], [0.528, 0.585], [0.5, 0.612]], "fill": True, "color": pink, "opacity": 0.95, "blur": 1.2},
        {"points": [[0.5, 0.612], [0.5, 0.628]], "width": 2.2, "color": ink, "opacity": 0.75, "blur": 0.35, "taper": True},
        {"points": [[0.5, 0.628], [0.474, 0.652], [0.448, 0.646]], "width": 2.4, "color": ink, "opacity": 0.8, "blur": 0.35, "taper": True},
        {"points": [[0.5, 0.628], [0.526, 0.652], [0.552, 0.646]], "width": 2.4, "color": ink, "opacity": 0.8, "blur": 0.35, "taper": True},
    ]

    # 胡须
    whisk = []
    for sx in (-1, 1):
        for dy, ln in [(-0.018, 0.15), (0.008, 0.17), (0.034, 0.14)]:
            x0 = 0.5 + sx * 0.06
            y0 = 0.615 + dy
            whisk.append({
                "points": [[x0, y0], [x0 + sx * ln * 0.55, y0 + dy * 1.4 - 0.01], [x0 + sx * ln, y0 + dy * 2 - 0.016]],
                "width": 1.5, "color": [124, 108, 96], "opacity": 0.5, "blur": 0.3, "taper": True,
            })

    # 体积：下巴阴影 + 腮部柔光
    shade = [
        {"points": ellipse(0.5, 0.66, 0.17, 0.075, 40), "fill": True, "color": [158, 104, 62], "opacity": 0.16, "blur": 22},
        {"points": ellipse(0.40, 0.47, 0.045, 0.03, 24), "fill": True, "color": [255, 248, 236], "opacity": 0.35, "blur": 10},
        {"points": ellipse(0.60, 0.47, 0.045, 0.03, 24), "fill": True, "color": [255, 248, 236], "opacity": 0.35, "blur": 10},
    ]

    return {
        "width": size, "height": size, "background": [250, 247, 241],
        "layers": [
            {"name": "base", "strokes": base},
            {"name": "fur", "strokes": fur_strokes},
            {"name": "shade", "blend": "multiply", "strokes": shade},
            {"name": "eyes", "strokes": eyes},
            {"name": "face", "strokes": face},
            {"name": "whiskers", "strokes": whisk},
        ],
    }


def main():
    if len(sys.argv) < 2:
        print("usage: paint.py cat|spec|stick <out> [size] [frames]")
        return 1
    plan = sys.argv[1]
    t0 = time.time()

    if plan == "stick":
        out = sys.argv[2] if len(sys.argv) > 2 else "stick.gif"
        size = int(sys.argv[3]) if len(sys.argv) > 3 else 512
        frames = int(sys.argv[4]) if len(sys.argv) > 4 else 24
        imgs = []
        total = 0
        for i in range(frames):
            spec = {"width": size, "height": size, "background": [250, 249, 246],
                    "layers": [{"name": "stick", "strokes": stick_frame(i / frames, size)}]}
            img, st = render(spec)
            imgs.append(img.convert("RGB"))
            total += st["strokes"]
        dur = int(1000 / 24)
        imgs[0].save(out, save_all=True, append_images=imgs[1:], duration=dur, loop=0)
        # 联络表：6 帧并排，方便一眼看动作
        cols = 6
        rows = max(1, math.ceil(frames / cols))
        tw = size // 2
        sheet = Image.new("RGB", (tw * min(cols, frames), tw * rows), (250, 249, 246))
        for i, im in enumerate(imgs[: cols * rows]):
            sheet.paste(im.resize((tw, tw), Image.LANCZOS), ((i % cols) * tw, (i // cols) * tw))
        sheet_path = out.rsplit(".", 1)[0] + "-sheet.png"
        sheet.save(sheet_path, "PNG")
        print(json.dumps({"out": out, "sheet": sheet_path, "ms": int((time.time() - t0) * 1000),
                          "frames": frames, "strokes": total // max(1, frames)}))
        return 0

    if plan == "cat":
        out = sys.argv[2] if len(sys.argv) > 2 else "cat.png"
        size = int(sys.argv[3]) if len(sys.argv) > 3 else 1024
        spec = cat_spec(size)
    elif plan == "spec":
        with open(sys.argv[2], "r", encoding="utf-8") as f:
            spec = json.load(f)
        out = sys.argv[3] if len(sys.argv) > 3 else "out.png"
    else:
        print("unknown plan: " + plan)
        return 1

    img, stats = render(spec)
    img.convert("RGB").save(out, "PNG")
    print(json.dumps({"out": out, "ms": int((time.time() - t0) * 1000), "strokes": stats["strokes"], "layers": stats["layers"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())


