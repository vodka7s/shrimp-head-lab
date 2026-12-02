"""Measure apparent dark pixels in a manually outlined shrimp head and compare storage endpoints."""
import argparse
import csv
import json
import os
from pathlib import Path
import tempfile

import numpy as np
from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
THRESHOLD = 0.55
LABELS = {"early": "接近初期外观", "late": "接近后期外观", "review": "需复核"}
GROUPS = ("Control", "LJT", "4HR")
DAYS = (0, 3, 6, 9)


def load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def store_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(data, f, ensure_ascii=False, indent=2, allow_nan=False)
            f.write("\n")
        except BaseException:
            tmp.unlink(missing_ok=True)
            raise
    os.replace(tmp, path)


def write_rows(path, rows):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", newline="", encoding="utf-8-sig", dir=path.parent, delete=False) as f:
        writer = csv.DictWriter(f, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
        tmp = Path(f.name)
    os.replace(tmp, path)


def load_image(path):
    with Image.open(path) as src:
        src = ImageOps.exif_transpose(src)
        if src.width < 24 or src.height < 24:
            raise ValueError("图片太小，无法选取有效区域。")
        # Keep large phone photographs practical and use the same scale in both entry points.
        src.thumbnail((2200, 2200), Image.Resampling.LANCZOS)
        return src.convert("RGB")


def positions(image, region):
    if not isinstance(region, dict) or not {"head", "reference"} <= set(region):
        raise ValueError("选区文件需要 head 多边形和 reference 矩形。")
    head = np.asarray(region["head"], dtype=float)
    ref = np.asarray(region["reference"], dtype=float)
    if head.ndim != 2 or head.shape[1] != 2 or len(head) < 3 or ref.shape != (4,):
        raise ValueError("头甲壳至少需要三个顶点，参考区需要矩形的两个对角。")
    if not all(np.isfinite(a).all() and ((a >= 0) & (a <= 1)).all() for a in [head, ref]):
        raise ValueError("选区必须是 0 到 1 范围内的有限坐标。")
    if ref[2] <= ref[0] or ref[3] <= ref[1]:
        raise ValueError("参考矩形没有正面积。")
    size = np.array(image.size) - 1
    points = [tuple(v) for v in np.rint(head * size).astype(int).tolist()]
    box = tuple(np.rint(ref * np.tile(size, 2)).astype(int).tolist())
    return points, box


def polygon_mask(size, points):
    """Even–odd fill evaluated at pixel centers, with consistent edges across Pillow versions."""
    w, h = size
    xs, ys = zip(*points)
    left, right = min(xs), max(xs)
    top, bottom = min(ys), max(ys)
    yy, xx = np.ogrid[top:bottom + 1, left:right + 1]
    x, y = 2 * xx + 1, 2 * yy + 1
    inside = np.zeros((bottom-top+1, right-left+1), dtype=bool)
    for (xa, ya), (xb, yb) in zip(points, points[1:] + points[:1]):
        if ya == yb:
            continue
        if ya > yb:
            xa, ya, xb, yb = xb, yb, xa, ya
        crossing = (2*ya <= y) & (y < 2*yb)
        left_of_edge = (x-2*xa)*(yb-ya) < (y-2*ya)*(xb-xa)
        inside ^= crossing & left_of_edge
    mask = np.zeros((h, w), dtype=bool)
    mask[top:bottom+1, left:right+1] = inside
    return mask


def measure(image, region, threshold=THRESHOLD):
    pts, (x0, y0, x1, y1) = positions(image, region)
    head = polygon_mask(image.size, pts)
    if head.sum() < 40 or (x1 - x0 + 1) * (y1 - y0 + 1) < 25:
        raise ValueError("选区太小，请放大后重新圈定。")
    if head[y0:y1 + 1, x0:x1 + 1].any():
        raise ValueError("参考区不能和头甲壳重叠。")
    arr = np.asarray(image, dtype=np.int32)
    luma = (2126 * arr[:, :, 0] + 7152 * arr[:, :, 1] + 722 * arr[:, :, 2]) / 10000.0
    ref = luma[y0:y1 + 1, x0:x1 + 1]
    ref_y = float(np.median(ref))
    if ref_y < 45:
        raise ValueError("参照物太暗，请改选同一光照下的浅色无纹区域。")
    inside = luma[head]
    spread = float(np.percentile(ref, 90) - np.percentile(ref, 10))
    issues = []
    if spread > 25:
        issues.append("参考区明暗不均")
    if ref_y > 249:
        issues.append("参考区可能过曝")
    dark = head & (luma / ref_y < threshold)
    numbers = {
        "roi_pixels": int(head.sum()), "dark_pixels": int(dark.sum()),
        "dark_pct": round(100 * float(dark.sum()) / int(head.sum()), 4),
        "ref_luma": round(ref_y, 3), "median_relative_luma": round(float(np.median(inside)) / ref_y, 4),
        "pct_t050": round(100 * float(np.mean(inside < .50 * ref_y)), 4),
        "pct_t060": round(100 * float(np.mean(inside < .60 * ref_y)), 4),
        "quality": "；".join(issues) if issues else "OK",
    }
    return numbers, dark


def paint_overlay(image, region, dark):
    rgb = np.array(image, copy=True)
    rgb[dark] = np.rint(.40 * rgb[dark] + .60 * np.array([194, 45, 107])).astype("uint8")
    marked = Image.fromarray(rgb)
    pen = ImageDraw.Draw(marked)
    pts, box = positions(image, region)
    thickness = max(2, round(min(image.size) / 170))
    pen.line(pts + [pts[0]], fill="#007f83", width=thickness, joint="curve")
    pen.rectangle(box, outline="#b66b18", width=thickness)
    return marked


def fit_anchors(rows):
    # Each end is represented by the training median, robust to isolated dark organs and highlights.
    result = {}
    for day, stage in ((0, "early"), (9, "late")):
        values = [r["dark_pct"] for r in rows if int(r["day"]) == day and r["quality"] == "OK"]
        if not values:
            raise ValueError("训练记录中缺少合格的起点或终点样品。")
        result[stage] = round(float(np.median(values)), 4)
    if result["late"] <= result["early"]:
        raise ValueError("两端的中位数没有按预期分开，无法建立参照。")
    return result


def classify(numbers, anchors):
    score = (numbers["dark_pct"] - anchors["early"]) / (anchors["late"] - anchors["early"])
    if numbers["quality"] != "OK" or .35 <= score <= .65:
        stage = "review"
    elif score < .35:
        stage = "early"
    else:
        stage = "late"
    return {"stage": stage, "stage_zh": LABELS[stage], "relative_position": round(score, 5)}


def records():
    with (DATA / "crops.csv").open(encoding="utf-8-sig", newline="") as f:
        meta = list(csv.DictReader(f))
    regions = load_json(DATA / "regions.json")
    output = []
    for m in meta:
        image = load_image(DATA / "photos" / (m["id"] + ".png"))
        numbers, _ = measure(image, regions[m["id"]])
        output.append({"id": m["id"], "treatment": m["treatment"], "day": int(m["day"]), **numbers})
    return output


def batch(out):
    rows = records()
    out = Path(out)
    write_rows(out / "measurements.csv", rows)
    anchors = fit_anchors(rows)
    store_json(out / "anchors.json", anchors)
    summaries = []
    held = []
    for group in GROUPS:
        other = [r for r in rows if r["treatment"] != group]
        fold = fit_anchors(other)
        for r in rows:
            if r["treatment"] != group or r["day"] not in (0, 9):
                continue
            true = "early" if r["day"] == 0 else "late"
            pred = classify(r, fold)
            outcome = "review" if pred["stage"] == "review" else ("correct" if pred["stage"] == true else "wrong")
            held.append({"id": r["id"], "test_treatment": group, "day": r["day"], "true_endpoint": true,
                         "early_anchor": fold["early"], "late_anchor": fold["late"], "dark_pct": r["dark_pct"],
                         **pred, "outcome": outcome})
        for day in DAYS:
            sample = [r for r in rows if r["treatment"] == group and r["day"] == day]
            summaries.append({"treatment": group, "day": day, "n_crops": len(sample), **{
                name: round(float(np.median([r[key] for r in sample])), 4) for name, key in [
                    ("median_dark_pct", "dark_pct"), ("median_t050", "pct_t050"), ("median_t060", "pct_t060")]}})
    write_rows(out / "by_group_day.csv", summaries)
    write_rows(out / "heldout_endpoints.csv", held)
    counts = {key: sum(r["outcome"] == key for r in held) for key in ("correct", "wrong", "review")}
    store_json(out / "evaluation.json", counts)
    return rows, summaries, held, counts


def interpret(image, region, anchors, out, identifier):
    numbers, dark = measure(image, region)
    record = {"sample": identifier, **numbers, **classify(numbers, anchors), "threshold": THRESHOLD}
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    overlay = paint_overlay(image, region, dark)
    overlay.save(out / "overlay.png")
    store_json(out / "roi.json", region)
    store_json(out / "result.json", record)
    return record, overlay


def cli():
    parser = argparse.ArgumentParser(description="虾头黑化识别与鲜度外观辅助评价")
    subs = parser.add_subparsers(dest="action", required=True)
    demo = subs.add_parser("demo", help="复现全部36张的测量和按处理组留出比较")
    demo.add_argument("--out", type=Path, default=Path("run/demo"))
    single = subs.add_parser("predict", help="分析示例或自有照片，保存区域、叠加图和结果")
    grp = single.add_mutually_exclusive_group(required=True)
    grp.add_argument("--sample", help="示例编号，如 Control_D6_2")
    grp.add_argument("--image", type=Path, help="自己的生虾照片")
    single.add_argument("--roi", type=Path, help="自有照片的选区文件，由桌面程序生成")
    single.add_argument("--out", type=Path, default=Path("run/single"))
    subs.add_parser("gui", help="启动可点选头甲壳和拍摄参照的桌面程序")
    args = parser.parse_args()
    try:
        if args.action == "gui":
            try:
                from desktop import launch
            except ModuleNotFoundError as err:
                if err.name != "PyQt5":
                    raise
                raise ValueError("桌面模式需要 PyQt5，请先按 README 安装 requirements.txt。") from err
            launch()
        elif args.action == "demo":
            rows, _, _, counts = batch(args.out)
            print(f"完成 {len(rows)} 张测量。端点留组检验：{counts}。输出 {args.out}")
        else:
            if args.sample:
                if args.roi:
                    raise ValueError("示例编号自动使用附带选区，无需另给 --roi。")
                areas = load_json(DATA / "regions.json")
                if args.sample not in areas:
                    raise ValueError("示例编号不存在，请查看 data/crops.csv。")
                image_path, region = DATA / "photos" / (args.sample + ".png"), areas[args.sample]
            else:
                if not args.roi:
                    raise ValueError("自有照片需要 --roi，请先运行 gui 圈选。")
                image_path, region = args.image, load_json(args.roi)
            result, _ = interpret(load_image(image_path), region, load_json(DATA / "anchors.json"), args.out, image_path.stem)
            print(f"{result['sample']}  暗区占比 {result['dark_pct']:.2f}%  {result['stage_zh']}  输出 {args.out}")
    except (ValueError, KeyError, OSError) as err:
        parser.exit(2, f"输入或运行错误：{err}\n")


if __name__ == "__main__":
    cli()
