#!/usr/bin/env python3
"""Builds the web assets in assets/ from the source files in the repo root.

    pip install pillow numpy scipy
    python3 tools/build_assets.py            # everything
    python3 tools/build_assets.py --no-video # skip the ffmpeg step

What it makes
    photo.webp       the group photo, 2880 wide, irises painted out
    photo-lq.webp    tiny untouched copy of the photo, for an instant first paint
    eyes.webp        full-resolution strip around the six eyes with the original
                     irises painted out, so the new ones have clean whites behind them
    eyes-mask.png    the eye openings: white where an iris may show
    eyes-glint.webp  the original flash catchlights and Jordan's lens glare, added back on top
    iris.webp        Jordan | Lieu | Cannon iris tiles
    eyes.json        where each eye is, in 1920x1280 image units
    flash.webp       DSCF1479, sized for the web
    xerox.png        DSCF1479 as a black-and-white photocopy, for the last screen
    logo.png         the band logo
    toner.png        speckle used to wear the lettering on the last screen
    tape-N.webp      pieces of black tape cut out of the scan, for the two links
    video.mp4        IMG_7321.mov minus its first second, sped up, as H.264 (the .mov is
                     HEVC, which most browsers refuse)
    poster.jpg       the photo as it is, shown if WebGL is unavailable
    share.jpg        1200x630 crop of the photo for link previews
    icon-*.png       one of the eyes, for the browser tab, search results and home screen
                     (also written to favicon.ico next to index.html)

The eye outlines below were traced by hand on MCF06551.jpeg (pixel coordinates of that file).
"""
import json
import math
import os
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageOps
from scipy import ndimage as ndi

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets")

SRC_PHOTO = "MCF06551.jpeg"
SRC_FLASH = "DSCF1479.jpeg"
SRC_VIDEO = "IMG_7321.mov"
VIDEO_SPEED = 3                    # how many times faster than filmed the video plays
SRC_LOGO = "6998b32f2bced49ebf41c9ce_RC_v1 Large.png"
SRC_TAPE = "valeria-reverdo-L9pXCSkmyQM-unsplash.jpg"
TAPE_USED = (1, 4)                 # which pieces of tape the page uses, counted top to bottom
SRC_IRIS = ["Jordan Eye.png", "lieu eye.png", "Cannon Eye.png"]  # person 0, 1, 2

IMG_W, IMG_H = 1920, 1280          # the coordinate space the page works in
PHOTO_W, PHOTO_H = 2880, 1920      # size of photo.webp
BAND = (1400, 1500, 2672, 704)     # x, y, w, h of the eye strip in source pixels
TILE, TILE_R = 256, 120            # iris tile size and the iris radius inside it
SS = 4                             # supersampling for the traced outlines

# poly: eye opening, clockwise from the image-left corner along the upper lid.
# iris: centre x, centre y, radius of the iris in the original photo.
# glint: (lo, hi) brightness above the iris at which original highlights are kept.
EYES = [
    dict(id="jordan-l", person=0, glint=(26, 70),
         iris=(1568.5, 1694.5, 21.0),
         poly=[(1528, 1705), (1531, 1696), (1536.5, 1689.5), (1544, 1685), (1553.5, 1682),
               (1565, 1680), (1577, 1679.5), (1588.5, 1680), (1601, 1681.5), (1613.5, 1685),
               (1621, 1688), (1626.5, 1690.5), (1620, 1692.5), (1613.5, 1695), (1601, 1701),
               (1591, 1708), (1581, 1714), (1571, 1717.5), (1557, 1718.5), (1545, 1718.5),
               (1535, 1715.5)]),
    dict(id="jordan-r", person=0, glint=(26, 70),
         iris=(1822.0, 1626.0, 21.0),
         poly=[(1790.5, 1631), (1793.5, 1625), (1798, 1620), (1807, 1614.6), (1819.5, 1611.5),
               (1832, 1611), (1844.5, 1614), (1854.5, 1619.6), (1863, 1626.5), (1867.5, 1631.5),
               (1860.75, 1637.75), (1852, 1642), (1842, 1645.25), (1832, 1646.75),
               (1819.5, 1647), (1807, 1646), (1797, 1643.4), (1791.4, 1637.75)]),
    dict(id="lieu-l", person=1, glint=(70, 120),
         iris=(2590.2, 2003.5, 20.3),
         poly=[(2553.4, 2015.4), (2561.5, 2007.9), (2570.25, 2002.25), (2580.25, 1997.25),
               (2594, 1995), (2605.25, 1995.4), (2615, 1996.6), (2626.5, 2000.4),
               (2636.5, 2005.4), (2645, 2010.4), (2651, 2016), (2646.5, 2017.5),
               (2636.5, 2019.5), (2626.5, 2021.6), (2615, 2024.75), (2604, 2027.25),
               (2594, 2027.9), (2580.25, 2026.6), (2570.25, 2024), (2561.5, 2019.75)]),
    dict(id="lieu-r", person=1, glint=(70, 120),
         iris=(2818.8, 1990.5, 21.0),
         poly=[(2764, 2006.8), (2772, 1997), (2778, 1992), (2788, 1986.6), (2797, 1983),
               (2809.5, 1980.4), (2822, 1979.75), (2834.5, 1981.6), (2847, 1986),
               (2854.5, 1991), (2859.5, 1995.4), (2853, 1999), (2847, 2003), (2834.5, 2009),
               (2822, 2012.25), (2809.5, 2012.25), (2797, 2010.4), (2784.5, 2009),
               (2772, 2008.5)]),
    dict(id="cannon-l", person=2, glint=(80, 130),
         iris=(3622.5, 1649.0, 23.5),
         poly=[(3572, 1660.4), (3579, 1654.5), (3588.5, 1648.5), (3601, 1642), (3613.5, 1639.5),
               (3626, 1638.75), (3638.5, 1640.4), (3651, 1644.75), (3663.5, 1651.6),
               (3673.5, 1657.5), (3681, 1661.5), (3676, 1664.75), (3663.5, 1666),
               (3651, 1667), (3638.5, 1670.75), (3626, 1672), (3613.5, 1671.6),
               (3601, 1668.75), (3588.5, 1665), (3578.5, 1662)]),
    dict(id="cannon-r", person=2, glint=(80, 130),
         iris=(3884.5, 1641.0, 23.5),
         poly=[(3829.5, 1656.8), (3839, 1649.6), (3851.5, 1642.75), (3864, 1637),
               (3876.5, 1634.25), (3889, 1633.4), (3901.5, 1635.25), (3914, 1639.6),
               (3924, 1645.25), (3932.75, 1651), (3924, 1654), (3914, 1657.75),
               (3901.5, 1662.75), (3889, 1664.6), (3876.5, 1664.6), (3864, 1663.4),
               (3851.5, 1661.5), (3841.5, 1662)]),
]


def log(*a):
    print(*a, flush=True)


def smooth_closed(points, per_seg=10):
    """Closed Catmull-Rom spline through the traced points."""
    p = np.asarray(points, float)
    n = len(p)
    out = []
    for i in range(n):
        p0, p1, p2, p3 = p[(i - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]
        for k in range(per_seg):
            t = k / per_seg
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    return np.array(out)


def poly_mask(points, x0, y0, w, h):
    """Anti-aliased mask (0..1) of a polygon given in source pixels."""
    im = Image.new("L", (w * SS, h * SS), 0)
    pts = [((x - x0) * SS, (y - y0) * SS) for x, y in points]
    ImageDraw.Draw(im).polygon(pts, fill=255)
    return np.asarray(im.resize((w, h), Image.LANCZOS), np.float32) / 255.0


def lum(a):
    return a[..., 0] * 0.299 + a[..., 1] * 0.587 + a[..., 2] * 0.114


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def paint_out_iris(win, mask, iris_xy, iris_r, rng):
    """Replace the iris with eye-white grown in from the whites on either side.

    Returns (new pixels, fill weight, the original highlights that sat on the iris).
    """
    h, w = mask.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.hypot(xx - iris_xy[0], yy - iris_xy[1])
    inside = mask > 0.5
    target = (d < iris_r + 7.0) & (mask > 0.01)
    L = lum(win)
    # eye-white we can trust: inside the opening, away from the iris, lids and highlights
    core = ndi.binary_erosion(inside, iterations=2)
    known = core & (d > iris_r + 8.0) & (L < 238)
    if known.sum() < 30:
        known = inside & (d > iris_r + 7.0)
    # drop the darkest third (lashes, shadow) and anything tinted like a highlight
    thr = np.percentile(L[known], 35)
    known &= L >= thr
    val = np.zeros_like(win)
    val[known] = win[known]
    wgt = known.astype(np.float32)
    domain = known | target
    v, wt = val.copy(), wgt.copy()
    for _ in range(400):
        v = ndi.uniform_filter(v, size=(5, 5, 1)) * domain[..., None]
        wt = ndi.uniform_filter(wt, size=5) * domain
        v[known] = win[known] * 1.0
        wt[known] = 1.0
    fill = v / np.maximum(wt, 1e-4)[..., None]
    dom = domain.astype(np.float32)
    fill = (ndi.gaussian_filter(fill * dom[..., None], sigma=(2.0, 2.0, 0))
            / np.maximum(ndi.gaussian_filter(dom, 2.0), 1e-4)[..., None])
    grain = ndi.gaussian_filter(rng.normal(0, 3.2, (h, w)).astype(np.float32), 0.7)
    fill = fill + grain[..., None]
    blend = (1 - smoothstep(iris_r + 3.5, iris_r + 7.0, d)) * smoothstep(0.15, 0.6, mask)
    return fill, blend.astype(np.float32), d


def build_eyes(photo):
    bx, by, bw, bh = BAND
    band = np.asarray(photo.crop((bx, by, bx + bw, by + bh)), np.float32)
    mask_all = np.zeros((bh, bw), np.float32)
    glint_all = np.zeros((bh, bw, 3), np.float32)
    rng = np.random.default_rng(7)
    f = photo.width / IMG_W
    meta = []
    for e in EYES:
        outline = smooth_closed(e["poly"])
        xs, ys = outline[:, 0], outline[:, 1]
        pad = 40
        x0, y0 = int(xs.min()) - pad, int(ys.min()) - pad
        x1, y1 = int(xs.max()) + pad, int(ys.max()) + pad
        w, h = x1 - x0, y1 - y0
        mask = poly_mask(outline, x0, y0, w, h)
        sl = (slice(y0 - by, y1 - by), slice(x0 - bx, x1 - bx))
        win = band[sl].copy()
        ix, iy, ir = e["iris"]
        fill, blend, d = paint_out_iris(win, mask, (ix - x0, iy - y0), ir, rng)

        # highlights that sat on the old iris: keep them as a layer to add back on top
        on_iris = (d < ir + 1.0) & (mask > 0.3)
        base = np.percentile(win[on_iris].reshape(-1, 3), 30, axis=0)
        extra = np.clip(win - base, 0, 255)
        lo, hi = e["glint"]
        keep = smoothstep(lo, hi, lum(extra)) * (1 - smoothstep(ir - 1.0, ir + 2.5, d)) * mask
        keep = np.maximum(keep, ndi.gaussian_filter(keep, 0.8))
        glint = extra * keep[..., None]

        painted = win * (1 - blend[..., None]) + fill * blend[..., None]
        band[sl] = painted
        mask_all[sl] = np.maximum(mask_all[sl], mask)
        glint_all[sl] = np.maximum(glint_all[sl], glint)

        # geometry for the page, in 1920x1280 units
        my, mx = np.nonzero(mask > 0.5)
        cx, cy = mx.mean() + x0, my.mean() + y0
        cov = np.cov(np.vstack([mx, my]))
        evals, evecs = np.linalg.eigh(cov)
        major = evecs[:, 1]
        if major[0] < 0:
            major = -major
        ang = math.atan2(major[1], major[0])
        along = (mx + x0 - cx) * major[0] + (my + y0 - cy) * major[1]
        across = -(mx + x0 - cx) * major[1] + (my + y0 - cy) * major[0]
        meta.append(dict(
            id=e["id"], person=e["person"],
            c=[round(cx / f, 3), round(cy / f, 3)],
            a=round(float(np.abs(along).max()) / f, 3),
            b=round(float(np.abs(across).max()) / f, 3),
            top=round(float(-across.min()) / f, 3),   # opening above / below its centre line
            bot=round(float(across.max()) / f, 3),
            ang=round(ang, 4),
            iris=[round(ix / f, 3), round(iy / f, 3)],
            r=round(ir / f, 3),
        ))
        log(f"  {e['id']:9s} centre=({cx:.1f},{cy:.1f}) a={meta[-1]['a']} b={meta[-1]['b']} "
            f"ang={math.degrees(ang):.1f}")
    for i, m in enumerate(meta):
        m["partner"] = next(j for j, o in enumerate(meta) if o["person"] == m["person"] and j != i)
    return band, mask_all, glint_all, meta


def build_iris_atlas():
    atlas = Image.new("RGBA", (TILE * len(SRC_IRIS), TILE), (0, 0, 0, 0))
    for i, name in enumerate(SRC_IRIS):
        im = Image.open(os.path.join(ROOT, name)).convert("RGBA")
        box = im.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox()
        im = im.crop(box)
        side = TILE_R * 2
        im = im.resize((side, side), Image.LANCZOS)
        # the art has a hard cut-out edge; replace it with a clean round one
        a = np.asarray(im, np.float32)
        yy, xx = np.mgrid[0:side, 0:side].astype(np.float32)
        d = np.hypot(xx - side / 2 + 0.5, yy - side / 2 + 0.5) / TILE_R
        alpha = (1 - smoothstep(0.965, 0.995, d)) * 255
        a[..., 3] = np.minimum(a[..., 3], alpha)
        off = (TILE - side) // 2
        atlas.paste(Image.fromarray(a.astype(np.uint8), "RGBA"), (i * TILE + off, off))
    return atlas


def u8(a):
    return np.clip(a + 0.5, 0, 255).astype(np.uint8)


def photocopy(im, width=1100, seed=3):
    """Hard black-and-white copy with clumpy toner grain, like the logo."""
    g = ImageOps.grayscale(im)
    g = g.resize((width, round(width * g.height / g.width)), Image.LANCZOS)
    a = np.asarray(g, np.float32) / 255.0
    a = a + 1.1 * (a - ndi.gaussian_filter(a, 14))            # local contrast
    lo, hi = np.percentile(a, 6), np.percentile(a, 97)
    a = np.clip((a - lo) / (hi - lo), 0, 1) ** 1.15
    rng = np.random.default_rng(seed)
    grain = ndi.gaussian_filter(rng.normal(0, 1, a.shape).astype(np.float32), 0.9)
    grain /= grain.std()
    spots = ndi.gaussian_filter(rng.normal(0, 1, a.shape).astype(np.float32), 5.0)
    spots /= spots.std()
    ink = (a + 0.20 * grain + 0.05 * spots) > 0.52
    return Image.fromarray((ink * 255).astype(np.uint8), "L").convert("1")


def cut_out_tape(path, width=900):
    """Lifts each piece of black tape off the white paper, top to bottom."""
    scan = Image.open(path).convert("RGB")
    grey = np.asarray(ImageOps.grayscale(scan), np.float32)
    dark = grey < 120
    dark = ndi.binary_closing(dark, iterations=6)       # bridge the shiny creases
    dark = ndi.binary_fill_holes(dark)
    dark = ndi.binary_opening(dark, iterations=3)       # drop dust
    labels, count = ndi.label(dark)
    boxes = ndi.find_objects(labels)
    pieces = []
    for i, box in enumerate(boxes):
        if (labels[box] == i + 1).sum() < 0.01 * dark.size:
            continue
        pad = 12
        y0, y1 = max(box[0].start - pad, 0), min(box[0].stop + pad, grey.shape[0])
        x0, x1 = max(box[1].start - pad, 0), min(box[1].stop + pad, grey.shape[1])
        alpha = (labels[y0:y1, x0:x1] == i + 1).astype(np.float32)
        alpha = ndi.binary_erosion(alpha > 0.5, iterations=2).astype(np.float32)  # no paper halo
        alpha = ndi.gaussian_filter(alpha, 1.2)
        rgb = np.asarray(scan.crop((x0, y0, x1, y1)), np.float32)
        rgba = np.dstack([rgb, alpha * 255])
        piece = Image.fromarray(u8(rgba), "RGBA")
        piece = piece.resize((width, round(width * piece.height / piece.width)), Image.LANCZOS)
        pieces.append((y0, piece))
    return [p for _, p in sorted(pieces, key=lambda t: t[0])]


def toner_tile(size=256, seed=11):
    """Mostly solid tile with pinholes and a few worn patches; used as a CSS mask."""
    rng = np.random.default_rng(seed)
    n = rng.normal(0, 1, (size, size)).astype(np.float32)
    fine = ndi.gaussian_filter(n, 0.8, mode="wrap")
    fine /= fine.std()
    patch = ndi.gaussian_filter(rng.normal(0, 1, (size, size)).astype(np.float32), 9, mode="wrap")
    patch /= patch.std()
    solid = (fine + 0.7 * np.clip(patch - 0.8, 0, None)) < 1.9
    alpha = ndi.gaussian_filter(solid.astype(np.float32), 0.45, mode="wrap")
    rgba = np.zeros((size, size, 4), np.uint8)
    rgba[..., 3] = u8(alpha * 255)
    return Image.fromarray(rgba, "RGBA")


def main():
    os.makedirs(OUT, exist_ok=True)
    photo = Image.open(os.path.join(ROOT, SRC_PHOTO)).convert("RGB")
    assert abs(photo.width / photo.height - IMG_W / IMG_H) < 0.002

    log("eyes")
    band, mask, glint, meta = build_eyes(photo)
    bx, by, bw, bh = BAND
    Image.fromarray(u8(band)).save(os.path.join(OUT, "eyes.webp"), quality=86, method=6)
    Image.fromarray(u8(mask * 255), "L").save(os.path.join(OUT, "eyes-mask.png"), optimize=True)
    Image.fromarray(u8(glint)).save(os.path.join(OUT, "eyes-glint.webp"), quality=92, method=6)

    log("photo")
    blank = photo.copy()
    blank.paste(Image.fromarray(u8(band)), (bx, by))
    blank.resize((PHOTO_W, PHOTO_H), Image.LANCZOS).save(
        os.path.join(OUT, "photo.webp"), quality=78, method=6)
    # tiny first-paint version, eyes still in, shown while the rest arrives
    photo.resize((480, 320), Image.LANCZOS).save(
        os.path.join(OUT, "photo-lq.webp"), quality=50, method=6)
    poster = photo.resize((1600, round(1600 * photo.height / photo.width)), Image.LANCZOS)
    poster.save(os.path.join(OUT, "poster.jpg"), quality=82, optimize=True, progressive=True)
    # link preview: the three of them, cropped to the 1200x630 card shape around the faces
    f = photo.width / IMG_W
    share = photo.crop((round(150 * f), round(230 * f), round(1650 * f), round(1017.5 * f)))
    share.resize((1200, 630), Image.LANCZOS).save(
        os.path.join(OUT, "share.jpg"), quality=86, optimize=True, progressive=True)

    log("iris")
    build_iris_atlas().save(os.path.join(OUT, "iris.webp"), quality=90, method=6, exact=True)
    eye = Image.open(os.path.join(ROOT, SRC_IRIS[2])).convert("RGBA")
    eye = eye.crop(eye.getchannel("A").point(lambda v: 255 if v > 128 else 0).getbbox())
    # Tab and search-result icons are the bare eye; Google wants a multiple of 48 px.
    for size in (32, 48, 192):
        eye.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"icon-{size}.png"), optimize=True)
    eye.resize((48, 48), Image.LANCZOS).save(
        os.path.join(ROOT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])
    # Phones square it off themselves, so the home-screen one sits on black.
    touch = Image.new("RGBA", (180, 180), (0, 0, 0, 255))
    dot = eye.resize((156, 156), Image.LANCZOS)
    touch.alpha_composite(dot, (12, 12))
    touch.convert("RGB").save(os.path.join(OUT, "icon-180.png"), optimize=True)

    log("flash")
    flash = Image.open(os.path.join(ROOT, SRC_FLASH)).convert("RGB")
    flash.thumbnail((1600, 2400), Image.LANCZOS)
    flash.save(os.path.join(OUT, "flash.webp"), quality=76, method=6)

    log("last screen")
    photocopy(flash).save(os.path.join(OUT, "xerox.png"), optimize=True)
    toner_tile().save(os.path.join(OUT, "toner.png"), optimize=True)
    for n, piece in enumerate(cut_out_tape(os.path.join(ROOT, SRC_TAPE)), 1):
        if n in TAPE_USED:
            piece.save(os.path.join(OUT, f"tape-{n}.webp"), quality=88, method=6)
    logo = Image.open(os.path.join(ROOT, SRC_LOGO)).convert("RGBA")
    logo = logo.crop(logo.getchannel("A").getbbox())
    logo = logo.resize((1600, round(1600 * logo.height / logo.width)), Image.LANCZOS)
    # it is pure white on clear, so two palette entries are enough
    cut = logo.getchannel("A").point(lambda v: 1 if v >= 128 else 0).convert("P")
    cut.putpalette([0, 0, 0, 255, 255, 255])
    cut.save(os.path.join(OUT, "logo.png"), transparency=0, bits=1, optimize=True)

    f = photo.width / IMG_W
    info = dict(
        image=[IMG_W, IMG_H],
        band=[round(bx / f, 4), round(by / f, 4), round(bw / f, 4), round(bh / f, 4)],
        tile=dict(count=len(SRC_IRIS), radius=TILE_R / TILE),
        flash=list(flash.size),
        logo=list(logo.size),
        eyes=meta,
    )
    with open(os.path.join(OUT, "eyes.json"), "w") as fh:
        json.dump(info, fh, indent=1)
        fh.write("\n")

    if "--no-video" not in sys.argv:
        log("video")
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-i", os.path.join(ROOT, SRC_VIDEO),
            # The clip has black bars baked in above and below, and its own black is slightly
            # grey: trim to the picture and pull the black point down to true black.
            # ...and drop the first second, then speed it up.
            "-vf", "trim=start=1,crop=1080:1680:0:120,"
                   "colorlevels=rimin=0.04:gimin=0.04:bimin=0.04,"
                   f"setpts=(PTS-STARTPTS)/{VIDEO_SPEED},fps=24000/1001",
            "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "23", "-profile:v", "high",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", os.path.join(OUT, "video.mp4"),
        ], check=True)

    for name in sorted(os.listdir(OUT)):
        log(f"  {name:16s} {os.path.getsize(os.path.join(OUT, name)) / 1024:8.0f} KB")


if __name__ == "__main__":
    main()
