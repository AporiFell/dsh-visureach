"""Optional source-bound pixel, CLIP and text channels for the installed tools."""

import argparse
from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
VENDOR = HERE.parent / "vendor" / "P2_24"
sys.path.insert(0, str(VENDOR))
from if16_research.nominate import regions
from if16_research.common import RULES
from p1.core import Parameters, pair_metrics, quality
from p1.photometric import brightness_metrics
from p14_scene_prototypes.features import histogram, sift_pair

FEATURES = json.loads((VENDOR / "p14_scene_prototypes/protocol.json").read_text(encoding="utf-8"))


def file_hash(path):
    with Path(path).open("rb") as handle:
        return sha256(handle.read()).hexdigest()


def inspect_pair(args):
    raw = [Image.open(p).convert("RGB") for p in args["paths"]]
    native = raw[0].size
    width, height = 320, max(8, round(320 * native[1] / native[0]))
    colors = [np.asarray(image.resize((width, height), Image.Resampling.BILINEAR)) for image in raw]
    first, second = (cv2.cvtColor(im, cv2.COLOR_RGB2GRAY) for im in colors)
    params = Parameters()
    motion = pair_metrics(first, second, params)
    light = brightness_metrics(first, second, motion, params)
    detector = cv2.SIFT_create(nfeatures=FEATURES["sift"]["nfeatures"])
    try:
        sift = sift_pair(detector.detectAndCompute(first, None), detector.detectAndCompute(second, None),
                         first.shape, second.shape, FEATURES["sift"], args["root"])
    except cv2.error as exc:
        sift = {"verified": False, "reason": str(exc), "inlier_pairs": []}
    hue = [histogram(c, FEATURES["histogram"]) for c in colors]
    edge = [cv2.Canny(gray, 48, 124) > 0 for gray in (first, second)]
    local = {"state": "unassessable", "reason": "no supported 2D alignment", "regions": []}
    if motion["registration_valid"]:
        warp = np.float32([[1, 0, motion["dx"]], [0, 1, motion["dy"]]])
        aligned = cv2.warpAffine(first.astype(np.float32), warp, (width, height))
        valid = cv2.warpAffine(np.ones_like(aligned), warp, (width, height)) > .999
        if light["supported"]:
            aligned = np.clip(light["gain"] * aligned + 255 * light["offset"], 0, 255)
        residual = np.abs(aligned - second) / 255
        residual[~valid] = 0
        changes, reason = regions(residual, RULES["local"])
        local = {"state": "supported" if changes else "unsupported", "reason": reason,
                 "regions": changes, "valid_pixels": int(valid.sum()), "total_pixels": width * height,
                 "overlap_mad": float(np.mean(residual[valid])), "region_frame": "second", "outside_overlap": "unassessable"}
    measured = {"sift": sift, "hsv_total_variation": float(np.abs(hue[0] - hue[1]).sum() / 2),
                "edge_xor_fraction_unregistered": float(np.mean(edge[0] != edge[1])), "phase": motion,
                "quality": [quality(first), quality(second)], "exposure_mean": [float(a.mean() / 255) for a in (first, second)],
                "photometry": light, "local": local}
    verdicts = [
        {"claim": "direct_pair_local_appearance_correspondence", "state": "supported" if sift["verified"] else "unassessable", "channel": "SIFT",
         "reason": sift["reason"]},
        {"claim": "2d_image_displacement", "state": "supported" if motion["motion_supported"] else "unsupported" if motion["registration_valid"] else "unassessable", "channel": "phase"},
        {"claim": "locally_different_image_state_on_valid_overlap", "state": local["state"], "channel": "aligned_residual"},
        {"claim": "photometric_alternative", "state": "supported" if light["supported"] else "unassessable" if light["validation_pixels"] == 0 else "unsupported", "channel": "gain_offset"},
    ]
    return {"channels": measured, "judgements": [row | {"evidence_roots": [args["root"]]} for row in verdicts],
            "coordinate_space": {"analysis_width": width, "analysis_height": height, "native_width": native[0], "native_height": native[1],
                                 "mapping": "(analysis_pixel + 0.5) * native_extent / analysis_extent - 0.5"},
            "unsupported_claims": ["physical identity", "world pose", "continuous motion", "contact", "causality"],
            "provenance": "computed metadata from exact original source frames; zero images"}


def semantic(args):
    assets = Path(args["assets"])
    for dependency in args.get("python_paths", []):
        sys.path.append(dependency)
    from p215_research.semantic import Clip, regions as semantic_regions, tensor

    names = [assets / "assets" / name for name in ("text.onnx", "vision.onnx", "tokenizer.json")]
    signature = sha256("|".join(file_hash(p) for p in names).encode()).hexdigest()
    model = Clip(assets)
    vector = model.text([f"a photo of {args['query']}."])[0]
    scores = []
    compared_regions = []
    for row in args["rows"]:
        image = Image.open(row["path"]).convert("RGB")
        boxes = semantic_regions(image, row["observations"], args["coordinates"])
        values = model.vision([tensor(image, b) for b, _ in boxes]) @ vector
        compared_regions.append({"frame_id": row["frame_id"], "pts": row["pts"],
                                  "regions": [{"analysis_xywh": list(box), "region_kind": k, "cosine": float(score)}
                                              for (box, k), score in zip(boxes, values)]})
        i = int(np.argmax(values))
        box, kind = boxes[i]
        scores.append({"frame_id": row["frame_id"], "pts": row["pts"], "time_base": row["time_base"], "seconds": row["t"],
                       "cosine": float(values[i]), "analysis_xywh": list(box), "region_kind": kind,
                       "source_image_sha256": file_hash(row["path"]), "evidence_roots": row["roots"]})
    scores.sort(key=lambda row: (-row["cosine"], row["seconds"]))
    offset, count = args["cursor"], args["page_size"]
    return {"status": "completed", "channel": "CLIP ViT-B/32 regional retrieval", "model_asset_signature": signature,
            "query": args["query"], "items": scores[offset:offset + count], "total_scored": len(scores),
            "all_scores": scores, "compared_regions": compared_regions,
            "next_cursor": offset + count if offset + count < len(scores) else None,
            "scope": "Analysis-resolution image similarities, not identity, absence, actions or evidence citations."}


@contextmanager
def text_workdir():
    with TemporaryDirectory(prefix="observer_text_") as folder:
        yield Path(folder)


def command(args, **kwargs):
    return subprocess.run(args, check=True, capture_output=True, encoding="utf-8", errors="replace", **kwargs).stdout


def ocr(args):
    exe = args.get("executable") or shutil.which("tesseract")
    if exe:
        cmd = [exe, args["path"], "stdout"]
        if args.get("language"):
            cmd += ["-l", args["language"]]
        result = []
        for line in command(cmd + ["tsv"]).splitlines()[1:]:
            fields = line.split("\t", 11)
            if len(fields) == 12 and fields[11].strip() and float(fields[10]) >= 0:
                result.append({"text": fields[11], "native_xywh": [int(v) for v in fields[6:10]], "engine_confidence": float(fields[10])})
        return {"status": "completed", "channel": "OCR", "engine": "tesseract", "items": result}
    if sys.platform == "win32":
        raw = command(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File",
                       str(HERE / "ocr_windows.ps1"), args["path"], args.get("language") or ""])
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            if parsed.get("status") == "failed":
                return {
                    "status": "failed",
                    "channel": "OCR",
                    "engine": "Windows.Media.Ocr",
                    "reason": parsed.get("reason", "Windows OCR failed."),
                    "requested_language": parsed.get("requested_language"),
                    "installed_languages": parsed.get("installed_languages", []),
                }
            return {
                "status": "completed",
                "channel": "OCR",
                "engine": "Windows.Media.Ocr",
                "resolved_language": parsed.get("resolved_language"),
                "installed_languages": parsed.get("installed_languages", []),
                "items": parsed.get("items", []),
            }
        return {"status": "completed", "channel": "OCR", "engine": "Windows.Media.Ocr", "items": parsed}
    return {"status": "dependency_missing", "channel": "OCR", "reason": "Configure a Tesseract executable and installed language data."}


def get_text_track(args):
    ffmpeg = args["ffmpeg"]
    ffprobe = args["ffprobe"]
    kind = args["channel"]
    selector = "s:0" if kind == "subtitle" else "a:0"
    source_info = json.loads(command([ffprobe, "-v", "error", "-select_streams", selector, "-show_entries",
                                      "stream=index,start_time,time_base,codec_name:format=start_time", "-of", "json", args["source"]]))
    if not source_info.get("streams"):
        return {"status": "unavailable", "channel": kind, "reason": "No corresponding source stream."}
    stream = source_info["streams"][0]
    offset = float((source_info.get("format") or {}).get("start_time", 0))
    with text_workdir() as scratch:
        target = scratch / "text.srt"
        if kind == "subtitle":
            command([ffmpeg, "-v", "error", "-i", args["source"], "-map", "0:s:0", "-c:s", "srt", str(target)])
        else:
            if not args.get("model") or not Path(args["model"]).is_file():
                return {"status": "dependency_missing", "channel": kind, "reason": "Configure a local whisper.cpp model (GGML)."}
            # Relative scratch paths avoid FFmpeg filter escaping of Windows drive letters.
            try:
                (scratch / "model.bin").hardlink_to(Path(args["model"]).resolve())
            except OSError:
                shutil.copyfile(args["model"], scratch / "model.bin")
            command([ffmpeg, "-v", "error", "-i", args["source"], "-map", "0:a:0", "-af",
                     "whisper=model=model.bin:destination=text.srt:format=srt:queue=30:use_gpu=false", "-f", "null", "-"], cwd=scratch)
        srt = target.read_text(encoding="utf-8-sig") if target.exists() else ""
    def second(stamp):
        hours, minutes, tail = stamp.replace(",", ".").split(":")
        return offset + 3600 * int(hours) + 60 * int(minutes) + float(tail)

    blocks = []
    time = r"(\d+:\d+:\d+[,.]\d+)"
    for cue in re.finditer(rf"(?m)^{time} --> {time}[^\n]*\n(.*?)(?=\n\n|\Z)", srt, re.S):
        lo, hi = second(cue.group(1)), second(cue.group(2))
        if lo <= args["end"] and hi >= args["start"]:
            blocks.append({"start_seconds": lo, "end_seconds": hi, "text": cue.group(3).strip()})
    return {"status": "completed", "channel": kind, "stream": stream, "items": blocks, "source_time_offset": offset,
            "model_sha256": file_hash(args["model"]) if kind == "asr" else None,
            "scope": "Timestamped text track excerpts. ASR times are estimated, and neither track is visual evidence."}


def crop(args):
    with Image.open(args["path"]) as source:
        x, y, width, height = args["native_xywh"]
        if x < 0 or y < 0 or width < 1 or height < 1 or x + width > source.width or y + height > source.height:
            raise ValueError("Crop must be inside the native image.")
        output = source.convert("RGB").crop((x, y, x + width, y + height))
    if args["scale"] != 1:
        output = output.resize((max(1, round(width * args["scale"])), max(1, round(height * args["scale"]))), Image.Resampling.LANCZOS)
    output.save(args["out"], format="PNG")
    return {"status": "completed", "width": output.width, "height": output.height}


def crop_pack(args):
    items = args.get("items") or []
    if not items:
        raise ValueError("Provide at least one ROI view item.")
    scale = float(args.get("scale", 1))
    if not np.isfinite(scale) or scale < 1:
        raise ValueError("Scale must be a finite number >= 1.")
    pad = int(args.get("pad", 8))
    header_h = int(args.get("header_height", 22))
    max_w = min(4096, max(256, int(args.get("max_panel_width", 1920))))
    max_h = min(4096, max(256, int(args.get("max_panel_height", 1080))))
    out_dir = Path(args["out_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)

    prepared = []
    for item in items:
        x, y, w, h = item["native_xywh"]
        with Image.open(item["path"]) as source:
            if x < 0 or y < 0 or w < 1 or h < 1 or x + w > source.width or y + h > source.height:
                raise ValueError(
                    f"Crop [{x}, {y}, {w}, {h}] is outside the native image ({source.width}x{source.height}); "
                    "coordinates are never silently clamped."
                )
            tile_img = source.convert("RGB").crop((x, y, x + w, y + h))
        if scale != 1:
            tw = max(1, round(w * scale))
            th = max(1, round(h * scale))
            tile_img = tile_img.resize((tw, th), Image.Resampling.LANCZOS)
        else:
            tw, th = w, h
        if tw + 2 * pad > 4096 or th + header_h + 2 * pad > 4096 or (tw * th) > 12_000_000:
            raise ValueError(f"Tile {tw}x{th} exceeds attachment envelope bounds.")
        prepared.append({**item, "tile_img": tile_img, "tw": tw, "th": th})

    panels = []
    cur = []
    cur_x = pad
    cur_y = pad + header_h
    row_h = 0

    def flush():
        nonlocal cur, cur_x, cur_y, row_h
        if not cur:
            return
        pw = max(c["px"] + c["tw"] + pad for c in cur)
        ph = max(c["py"] + c["th"] + pad for c in cur)
        if pw > 4096 or ph > 4096 or (pw * ph) > 12_000_000:
            raise ValueError(f"Packed panel {pw}x{ph} exceeds attachment envelope bounds.")
        canvas = Image.new("RGB", (pw, ph), (22, 24, 28))
        draw = ImageDraw.Draw(canvas)
        for c in cur:
            hx, hy, hw, hh = c["px"], c["py"] - header_h, c["tw"], header_h
            draw.rectangle([hx, hy, hx + hw - 1, hy + hh - 1], fill=(38, 44, 54))
            lbl = f"pts={c['pts']} {c['seconds']:.2f}s {c['native_xywh']}"
            if c.get("label"):
                lbl = f"{c['label']} | {lbl}"
            max_chars = max(8, hw // 6)
            draw.text((hx + 3, hy + 4), lbl[:max_chars], fill=(235, 240, 245))
            canvas.paste(c["tile_img"], (c["px"], c["py"]))
        panel_idx = len(panels)
        panel_path = out_dir / f"pack_{panel_idx}.png"
        canvas.save(panel_path, format="PNG")
        reloaded = Image.open(panel_path).convert("RGB")
        panel_tiles = []
        for c in cur:
            crop_back = reloaded.crop((c["px"], c["py"], c["px"] + c["tw"], c["py"] + c["th"]))
            src_arr = np.asarray(c["tile_img"], dtype=np.int16)
            dst_arr = np.asarray(crop_back, dtype=np.int16)
            diff = np.abs(src_arr - dst_arr)
            panel_tiles.append({
                "input_index": c["input_index"],
                "parent_evidence_id": c["parent_evidence_id"],
                "pts": c["pts"],
                "seconds": c["seconds"],
                "source_frame": c["source_frame"],
                "time_base": c["time_base"],
                "native_xywh": c["native_xywh"],
                "panel_xywh": [c["px"], c["py"], c["tw"], c["th"]],
                "header_xywh": [c["px"], c["py"] - header_h, c["tw"], header_h],
                "scale": scale,
                "label": c.get("label"),
                "pixel_parity_max_diff": int(diff.max()),
                "pixel_parity_mae": float(diff.mean()),
            })
        panels.append({
            "panel_index": panel_idx,
            "path": str(panel_path),
            "width": pw,
            "height": ph,
            "pixel_count": pw * ph,
            "bytes": panel_path.stat().st_size,
            "tiles": panel_tiles,
        })
        cur = []
        cur_x = pad
        cur_y = pad + header_h
        row_h = 0

    for c in prepared:
        eff_max_w = max(max_w, c["tw"] + 2 * pad)
        eff_max_h = max(max_h, c["th"] + header_h + 2 * pad)
        if cur and (cur_x + c["tw"] + pad > eff_max_w):
            cur_x = pad
            cur_y += row_h + pad + header_h
            row_h = 0
        if cur:
            next_pw = max(max(x["px"] + x["tw"] + pad for x in cur), cur_x + c["tw"] + pad)
            next_ph = max(max(x["py"] + x["th"] + pad for x in cur), cur_y + c["th"] + pad)
            if next_ph > eff_max_h or (next_pw * next_ph) > 12_000_000:
                flush()
        cur.append({**c, "px": cur_x, "py": cur_y})
        cur_x += c["tw"] + pad
        row_h = max(row_h, c["th"])
    flush()
    return {"status": "completed", "scale": scale, "panels": panels}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("pair", "semantic", "ocr", "text", "crop", "crop_pack", "research", "local_observation"))
    parser.add_argument("request", type=Path)
    args = parser.parse_args()
    request = json.loads(args.request.read_text(encoding="utf-8"))
    if args.operation == "research":
        from research_bridge import research
        fn = research
    elif args.operation == "local_observation":
        from local_observation import inspect
        fn = inspect
    else:
        fn = {"pair": inspect_pair, "semantic": semantic, "ocr": ocr, "text": get_text_track, "crop": crop, "crop_pack": crop_pack}[args.operation]
    try:
        result = fn(request)
    except ValueError as exc:
        result = {"status": "failed", "reason": str(exc)}
    except (ImportError, FileNotFoundError) as exc:
        result = {"status": "dependency_missing", "reason": str(exc)}
    except subprocess.CalledProcessError as exc:
        result = {"status": "failed", "reason": (exc.stderr or str(exc))[-600:]}
    print(json.dumps(result, allow_nan=False, ensure_ascii=False))


if __name__ == "__main__":
    main()
