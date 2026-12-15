from PIL import Image, ImageDraw, ImageFont
import os

OUT = os.path.join(os.getcwd(), "packages", "tui", "web", "m", "icons")
os.makedirs(OUT, exist_ok=True)

FONT = r"C:\Windows\Fonts\msyh.ttc"

def make(size, pad_ratio, path, radius_ratio=0.24):
    S = size * 4
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # 圆角底：近黑的蓝紫过渡
    pad = int(S * pad_ratio)
    box = (pad, pad, S - pad, S - pad)
    w = box[2] - box[0]
    r = int(w * radius_ratio)
    for y in range(box[1], box[3]):
        t = (y - box[1]) / max(1, w)
        c = (
            int(14 + 22 * t),
            int(16 + 26 * t),
            int(26 + 62 * t),
            255,
        )
        d.line([(box[0], y), (box[2], y)], fill=c)
    # 圆角遮罩
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=r, fill=255)
    img.putalpha(mask)
    # 元
    f = ImageFont.truetype(FONT, int(w * 0.52))
    text = "元"
    bb = d.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    d.text(((S - tw) / 2 - bb[0], (S - th) / 2 - bb[1] - int(w * 0.02)), text, font=f, fill=(240, 243, 255, 255))
    img = img.resize((size, size), Image.LANCZOS)
    img.save(path)
    print("wrote", path)

make(192, 0.0, os.path.join(OUT, "icon-192.png"), 0.22)
make(512, 0.0, os.path.join(OUT, "icon-512.png"), 0.22)
# maskable：内容缩到安全区（四周留 18%）
make(512, 0.18, os.path.join(OUT, "mask-512.png"), 0.34)
