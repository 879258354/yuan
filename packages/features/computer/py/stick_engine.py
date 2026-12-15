#!/usr/bin/env python3
# 火柴人动画引擎：骨架 → 动作 → 分镜 → 视频。
#
# 设计参考：
#   - toonflow: 两遍渲染（墨线 + 填色）消关节接缝；速度混合；接触阴影随高度缩放
#   - stix: 资产先行（角色/背景/道具复用），分镜按场景拼
#   - StykAnimate: 关节 + 关键帧的工程结构
#
# 坐标一律归一化到「舞台高度」：0 在上，1 在下；y=GROUND 是地面。

import json
import math
import os
import subprocess
import sys
import tempfile
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

GROUND = 0.88
STAGES = {
    "16:9": (16, 9),
    "9:16": (9, 16),
    "1:1": (1, 1),
    "4:5": (4, 5),
}


def _rgba(c, a=255):
    return tuple(_rgb(c)) + (a,)


def _rgb(c):
    if isinstance(c, str):
        c = c.lstrip("#")
        return [int(c[i:i + 2], 16) for i in (0, 2, 4)]
    return list(c)[:3]


def _font(size):
    for name in ("msyh.ttc", "msyhbd.ttc", "simhei.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


class Stage:
    def __init__(self, width=960, height=540):
        self.w = width
        self.h = height
        # 归一化坐标 → 像素：以高度为单位
        self.s = height

    def px(self, p):
        return (p[0] * self.s, p[1] * self.s)


# ---------------- 骨架 ----------------

class Rig:
    """关节长度都是「身高的比例」，换分辨率不用改"""

    def __init__(self, facing=1, scale=1.0):
        self.facing = 1 if facing >= 0 else -1
        self.scale = scale
        self.hip_y = 0.585
        self.neck_y = 0.365
        self.head_r = 0.052
        self.upper_arm = 0.100
        self.forearm = 0.095
        self.thigh = 0.130
        self.shin = 0.130
        self.shoulder_dx = 0.048

    def skeleton(self, pose, t=0.0):
        """pose 给出各关节角度（弧度，0 = 竖直向下），返回关节坐标"""
        hip = (0.5, self.hip_y - pose.get("bob", 0.0))
        neck = (0.5 + pose.get("lean", 0.0), self.neck_y - pose.get("bob", 0.0))
        head = (neck[0] + pose.get("lean", 0.0) * 0.4, neck[1] - 0.075)

        def limb(x, y, a1, l1, a2, l2):
            x1 = x + math.sin(a1) * l1
            y1 = y + math.cos(a1) * l1
            x2 = x1 + math.sin(a2) * l2
            y2 = y1 + math.cos(a2) * l2
            return (x1, y1), (x2, y2)

        sh = (neck[0] + self.shoulder_dx * self.facing, neck[1] + 0.012)
        el_l, ha_l = limb(sh[0], sh[1], pose["arm_l"][0], self.upper_arm, pose["arm_l"][1], self.forearm)
        el_r, ha_r = limb(sh[0], sh[1], pose["arm_r"][0], self.upper_arm, pose["arm_r"][1], self.forearm)
        kn_l, ft_l = limb(hip[0] - 0.014 * self.facing, hip[1], pose["leg_l"][0], self.thigh, pose["leg_l"][1], self.shin)
        kn_r, ft_r = limb(hip[0] + 0.014 * self.facing, hip[1], pose["leg_r"][0], self.thigh, pose["leg_r"][1], self.shin)

        return {
            "hip": hip, "neck": neck, "head": head,
            "sh": sh, "el_l": el_l, "ha_l": ha_l, "el_r": el_r, "ha_r": ha_r,
            "kn_l": kn_l, "ft_l": ft_l, "kn_r": kn_r, "ft_r": ft_r,
        }


def _blend(a, b, k):
    return a + (b - a) * k


# ---------------- 动作 ----------------

def pose_walk(t, speed=1.0, amp=1.0):
    ph = t * 2 * math.pi * speed
    swing = 0.46 * amp
    thigh_l = swing * math.sin(ph)
    thigh_r = swing * math.sin(ph + math.pi)
    knee_l = max(0.0, -math.sin(ph - 0.4)) * 0.95 * amp
    knee_r = max(0.0, -math.sin(ph + math.pi - 0.4)) * 0.95 * amp
    arm = 0.42 * amp * math.sin(ph + math.pi)
    return {
        "bob": 0.012 * abs(math.sin(ph)) * amp,
        "lean": 0.006,
        "leg_l": (thigh_l, thigh_l - knee_l),
        "leg_r": (thigh_r, thigh_r - knee_r),
        "arm_l": (arm, arm + 0.25),
        "arm_r": (-arm, -arm + 0.25),
    }


def pose_run(t, speed=1.0, amp=1.0):
    p = pose_walk(t, speed * 1.45, amp * 1.35)
    p["lean"] = 0.035
    p["bob"] = 0.02 + 0.022 * abs(math.sin(t * 2 * math.pi * speed * 1.45))
    p["arm_l"] = (p["arm_l"][0] * 1.2, p["arm_l"][1] * 1.2)
    p["arm_r"] = (p["arm_r"][0] * 1.2, p["arm_r"][1] * 1.2)
    return p


def pose_idle(t, speed=1.0, amp=1.0):
    ph = t * 2 * math.pi * speed
    return {
        "bob": 0.006 * (0.5 + 0.5 * math.sin(ph)),
        "lean": 0.0,
        "leg_l": (0.02, 0.0),
        "leg_r": (-0.02, 0.0),
        "arm_l": (0.10 + 0.03 * math.sin(ph), 0.16),
        "arm_r": (-0.10 - 0.03 * math.sin(ph), -0.16),
    }


def pose_wave(t, speed=1.0, amp=1.0):
    ph = t * 2 * math.pi * speed
    return {
        "bob": 0.004 * (0.5 + 0.5 * math.sin(ph)),
        "lean": 0.0,
        "leg_l": (0.03, 0.0),
        "leg_r": (-0.03, 0.0),
        "arm_l": (0.12, 0.18),
        "arm_r": (math.pi - 0.35 + 0.28 * math.sin(ph * 2) * amp, math.pi - 0.55 + 0.22 * math.sin(ph * 2) * amp),
    }


def pose_point(t, speed=1.0, amp=1.0):
    return {
        "bob": 0.0,
        "lean": 0.012,
        "leg_l": (0.10, 0.02),
        "leg_r": (-0.08, -0.02),
        "arm_l": (0.12, 0.18),
        "arm_r": (1.35, 1.55),
    }


def pose_jump(t, speed=1.0, amp=1.0):
    """一次完整跳跃：蹲 → 起跳 → 空中 → 落地（t 是这一段内的进度）"""
    if t < 0.18:
        k = t / 0.18
        bob = 0.055 * k
        legs = (0.22 * k, -0.5 * k)
        arms = (-0.5 * k, -0.3 * k)
    elif t < 0.30:
        k = (t - 0.18) / 0.12
        bob = 0.055 * (1 - k) - 0.10 * k
        legs = (0.22 * (1 - k) - 0.05 * k, -0.5 * (1 - k) - 0.1 * k)
        arms = (-0.5 * (1 - k) + 1.4 * k, -0.3 * (1 - k) + 1.2 * k)
    elif t < 0.72:
        k = (t - 0.30) / 0.42
        arc = math.sin(k * math.pi)
        bob = -0.10 - 0.16 * arc
        legs = (-0.15 - 0.25 * arc, -0.2 - 0.3 * arc)
        arms = (1.4 + 0.3 * arc, 1.2 + 0.2 * arc)
    elif t < 0.86:
        k = (t - 0.72) / 0.14
        bob = -0.10 + 0.16 * k + 0.04 * k
        legs = (0.20 * k, -0.45 * k)
        arms = (1.0 * (1 - k) + 0.2 * k, 0.8 * (1 - k) + 0.1 * k)
    else:
        k = (t - 0.86) / 0.14
        bob = 0.04 * (1 - k)
        legs = (0.20 * (1 - k), -0.45 * (1 - k))
        arms = (0.2 * (1 - k), 0.1 * (1 - k))
    return {
        "bob": bob, "lean": 0.01,
        "leg_l": (legs[0], legs[0] + legs[1]),
        "leg_r": (legs[0] * 0.85, legs[0] * 0.85 + legs[1] * 0.85),
        "arm_l": (arms[0], arms[1]),
        "arm_r": (arms[0] * 0.9, arms[1] * 0.9),
    }


MOTIONS = {
    "walk": pose_walk,
    "run": pose_run,
    "idle": pose_idle,
    "wave": pose_wave,
    "point": pose_point,
    "jump": pose_jump,
}


# ---------------- 渲染 ----------------

def draw_frame(stage, motion, t, cfg):
    W, H = stage.w, stage.h
    img = Image.new("RGB", (W, H), tuple(_rgb(cfg.get("bg", [250, 249, 246]))))
    d = ImageDraw.Draw(img, "RGBA")

    rig = Rig(facing=cfg.get("facing", 1), scale=cfg.get("scale", 1.0))
    fn = MOTIONS.get(motion, pose_walk)
    pose = fn(t, float(cfg.get("speed", 1.0)), float(cfg.get("amp", 1.0)))
    joints = rig.skeleton(pose, t)

    ink = _rgb(cfg.get("ink", [32, 30, 28]))
    fill = _rgb(cfg.get("fill", [255, 255, 255]))
    lw = float(cfg.get("line", 5.0)) * (H / 540.0)
    fill_w = max(1.0, lw * 0.45)

    def P(p):
        return (p[0] * H, p[1] * H)

    # 地面阴影：跳得越高越淡越小
    height = max(0.0, -pose.get("bob", 0.0))
    k = max(0.35, 1.0 - height * 3.2)
    sw = 0.075 * k * H
    sh = 0.018 * k * H
    cx, cy = P((0.5, GROUND + 0.008))
    d.ellipse([cx - sw, cy - sh, cx + sw, cy + sh], fill=(0, 0, 0, int(60 * k)))

    # 两遍：先墨线（粗），再填色（细）——关节处不会露出白缝
    bones = [
        ("neck", "hip"), ("neck", "sh"),
        ("sh", "el_l"), ("el_l", "ha_l"),
        ("sh", "el_r"), ("el_r", "ha_r"),
        ("hip", "kn_l"), ("kn_l", "ft_l"),
        ("hip", "kn_r"), ("kn_r", "ft_r"),
    ]
    for a, b in bones:
        d.line([P(joints[a]), P(joints[b])], fill=_rgba(ink), width=int(round(lw)))
    # 脚
    for side in ("l", "r"):
        ft = joints["ft_" + side]
        d.line([P(ft), P((ft[0] + rig.facing * 0.045, ft[1] + 0.002))], fill=_rgba(ink), width=int(round(lw * 0.9)))
    # 头
    hx, hy = P(joints["head"])
    r = rig.head_r * H
    d.ellipse([hx - r, hy - r, hx + r, hy + r], fill=_rgba(fill), outline=_rgba(ink), width=max(2, int(round(lw))))

    # 填色：让身体是白的，墨线是轮廓
    for a, b in bones:
        d.line([P(joints[a]), P(joints[b])], fill=_rgba(fill), width=int(round(fill_w)))


    # 表情：两只眼睛 + 嘴
    ex = r * 0.30
    ey = -r * 0.15
    for sx in (-1, 1):
        d.ellipse([hx + sx * ex - r * 0.09, hy + ey - r * 0.11, hx + sx * ex + r * 0.09, hy + ey + r * 0.11],
                  fill=_rgba(ink))
    mouth = cfg.get("mouth", "smile")
    if mouth == "smile":
        d.arc([hx - r * 0.34, hy + r * 0.05, hx + r * 0.34, hy + r * 0.5], 20, 160, fill=_rgba(ink), width=max(1, int(lw * 0.4)))
    elif mouth == "flat":
        d.line([(hx - r * 0.26, hy + r * 0.32), (hx + r * 0.26, hy + r * 0.32)], fill=_rgba(ink), width=max(1, int(lw * 0.4)))
    elif mouth == "o":
        d.ellipse([hx - r * 0.16, hy + r * 0.14, hx + r * 0.16, hy + r * 0.44], outline=_rgba(ink), width=max(1, int(lw * 0.4)))

    # 字幕
    caption = cfg.get("caption", "")
    if caption:
        fs = int(H * 0.045)
        f = _font(fs)
        tw = d.textlength(caption, font=f)
        pad = fs * 0.5
        bx = W / 2 - tw / 2 - pad
        by = H - fs * 2.2
        d.rounded_rectangle([bx, by, bx + tw + pad * 2, by + fs * 1.6], radius=fs * 0.4, fill=(20, 20, 20, 180))
        d.text((W / 2 - tw / 2, by + fs * 0.25), caption, font=f, fill=(255, 255, 255, 255))

    return img


# ---------------- 分镜 ----------------

def render_shots(shots, out, cfg):
    """shots: [{motion, seconds, caption?, facing?, speed?, amp?}] → mp4 + 联络表"""
    fps = int(cfg.get("fps", 24))
    W, H = int(cfg.get("width", 960)), int(cfg.get("height", 540))
    stage = Stage(W, H)
    tmp = tempfile.mkdtemp(prefix="stick-")
    idx = 0
    sheets = []
    total_frames = 0

    for shot in shots:
        motion = shot.get("motion", "walk")
        seconds = float(shot.get("seconds", 2.0))
        frames = max(1, int(round(seconds * fps)))
        local = dict(cfg)
        local.update({k: v for k, v in shot.items() if k not in ("motion", "seconds")})
        for i in range(frames):
            t = i / max(1, frames)
            img = draw_frame(stage, motion, t, local)
            img.save(os.path.join(tmp, f"{idx:05d}.png"))
            idx += 1
            if i in (0, frames // 4, frames // 2):
                sheets.append(img)
        total_frames += frames

    ff = ["ffmpeg", "-y", "-framerate", str(fps), "-i", os.path.join(tmp, "%05d.png"),
          "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "18", out]
    subprocess.run(ff, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    # 联络表：每个镜头的首/中/尾各取一帧
    if sheets:
        tw = 240
        cols = min(6, len(sheets))
        rows = math.ceil(len(sheets) / cols)
        sheet = Image.new("RGB", (tw * cols, int(tw * H / W) * rows), (250, 249, 246))
        for i, im in enumerate(sheets):
            sheet.paste(im.resize((tw, int(tw * H / W)), Image.LANCZOS), ((i % cols) * tw, (i // cols) * int(tw * H / W)))
        sheet_path = out.rsplit(".", 1)[0] + "-sheet.png"
        sheet.save(sheet_path, "PNG")
    else:
        sheet_path = ""

    return {"out": out, "sheet": sheet_path, "frames": total_frames, "fps": fps, "shots": len(shots)}


def parse_duration(text, fps=24):
    """简单分镜脚本：一行一个镜头  motion 秒数 [caption]"""
    shots = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split(None, 2)
        motion = parts[0]
        seconds = float(parts[1]) if len(parts) > 1 else 2.0
        caption = parts[2] if len(parts) > 2 else ""
        shots.append({"motion": motion, "seconds": seconds, "caption": caption})
    return shots


def main():
    if len(sys.argv) < 2:
        print("usage: stick_engine.py render <motion> <out.mp4> [seconds] [w] [h]")
        print("       stick_engine.py story <shots.json|-> <out.mp4> [w] [h]")
        print("       stick_engine.py list")
        return 1
    cmd = sys.argv[1]
    t0 = time.time()

    if cmd == "list":
        print(json.dumps({"motions": sorted(MOTIONS.keys()), "stages": list(STAGES.keys())}))
        return 0

    if cmd == "render":
        motion = sys.argv[2]
        out = sys.argv[3]
        seconds = float(sys.argv[4]) if len(sys.argv) > 4 else 2.0
        W = int(sys.argv[5]) if len(sys.argv) > 5 else 960
        H = int(sys.argv[6]) if len(sys.argv) > 6 else 540
        cfg = {"fps": 24, "width": W, "height": H}
        res = render_shots([{"motion": motion, "seconds": seconds}], out, cfg)
        res["ms"] = int((time.time() - t0) * 1000)
        print(json.dumps(res))
        return 0

    if cmd == "story":
        src = sys.argv[2]
        out = sys.argv[3]
        W = int(sys.argv[4]) if len(sys.argv) > 4 else 960
        H = int(sys.argv[5]) if len(sys.argv) > 5 else 540
        if src == "-":
            shots = parse_duration(sys.stdin.read())
        else:
            with open(src, "r", encoding="utf-8") as f:
                data = json.load(f)
            shots = data.get("shots", data) if isinstance(data, dict) else data
        cfg = {"fps": int(data.get("fps", 24)) if isinstance(data, dict) else 24, "width": W, "height": H}
        if isinstance(data, dict):
            for k in ("bg", "ink", "fill", "line", "facing", "mouth"):
                if k in data:
                    cfg[k] = data[k]
        res = render_shots(shots, out, cfg)
        res["ms"] = int((time.time() - t0) * 1000)
        print(json.dumps(res))
        return 0

    print("unknown command")
    return 1


if __name__ == "__main__":
    sys.exit(main())


