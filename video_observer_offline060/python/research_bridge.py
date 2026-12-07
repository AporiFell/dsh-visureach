"""Adapters from the running source catalogue to frozen spatial research functions."""

from pathlib import Path
import json
from tempfile import NamedTemporaryFile

import cv2
from if16_research.common import frame_key
from if16_research.nominate import nominate
from p1.core import quality
from p217_runtime import Case, make_candidates, feedback, visual
from p223_runtime import figure1, figure2, node_bundle
from p14_scene_prototypes.features import sift_pair


class LocalBook(Case):
    def __init__(self, args):
        self.source_book = json.loads(Path(args["catalog"]).read_text(encoding="utf-8"))
        self.source = self.source_book["source"]
        self.case = self.source["sha256"]
        self.contract = self.source_book["coordinate_contract"]
        self.height = self.contract["analysis_height"]
        root = Path(args["analysis"])
        self.rows = []
        for row in self.source_book["frames"]:
            receipt = row["source_image"] | {"path": str(root / f'{row["source_frame"]}.png'), "presentation": "analysis_pixels"}
            self.rows.append(row | {"source_image": receipt})
        self.by = {row["frame_id"]: row for row in self.rows}
        self.pixels = {}
        self.pair_info = {}


class DemandBook(LocalBook):
    """Compare exact RGB rasters and publish only analysis PNGs cited by the result."""

    def __init__(self, args):
        super().__init__(args)
        self.raster_pool = args["raster_pool"]
        self.size = self.contract["analysis_width"], self.height
        self.pending = {}
        for row in self.rows:
            self.pending.setdefault(int(row["t"] // 30), []).append(row["source_frame"])
        self.rasters = {}
        self.used = set()

    def image(self, key):
        if key not in self.pixels:
            row = self.by[key]
            path = Path(row["source_image"]["path"])
            if path.is_file():
                # A required, previously published address remains subject to decoding errors.
                return super().image(key)
            from evidenweft_runtime.demand import read_rasters
            ordinal = row["source_frame"]
            if ordinal not in self.rasters:
                siblings = self.pending.pop(int(row["t"] // 30), [ordinal])
                arrays, _ = read_rasters(self.source["path"], self.size, siblings,
                                         Path(self.raster_pool) / "rasters", pix_fmt="rgb24")
                self.rasters.update(arrays)
            rgb = self.rasters.pop(ordinal)
            self.pixels[key] = rgb, cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        return self.pixels[key]

    def stamp(self, key, box=None):
        stamp = super().stamp(key, box)
        path = Path(stamp["image_ref"]["path"])
        if path not in self.used and not path.is_file():
            rgb, _ = self.image(key)
            ok, png = cv2.imencode(".png", cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
            if not ok:
                raise OSError("Could not encode requested analysis raster")
            path.parent.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=path.parent, prefix=".analysis-", delete=False) as file:
                pending = Path(file.name)
                try:
                    file.write(png.tobytes())
                    file.close()
                    pending.replace(path)
                finally:
                    pending.unlink(missing_ok=True)
        self.used.add(path)
        return stamp


def research(args):
    if args["action"] == "incremental_figure":
        return incremental_figure(args)
    operation = args["action"]
    book = DemandBook(args) if args.get("raster_pool") else LocalBook(args)
    if operation == "figure2":
        row = next((r for r in book.rows if r["pts"] == args["pts"]), None)
        if row is None:
            return {"status": "unavailable", "scope": "PTS has no frozen catalogue nomination; use direct original access."}
        spatial = node_bundle(book, {"candidate_id": row["frame_id"]}, row)
        relations = figure2(spatial)
        return {"status": "completed", "pts": row["pts"], "time_base": row["time_base"], "scope": relations["confidence"],
                "summary": {"regions": len(relations["nodes"]), "measured_pairs": relations["distinct_pairs"],
                            "degree_distribution": relations["degree_distribution"], "edge_types": sorted({x for e in relations["relations"] for x in e["types"]})},
                "figure2": relations, "figure1": figure1(spatial, relations), "coordinates": book.contract}
    if operation == "triggers":
        candidates, missing = make_candidates(book, bounds=(args["start"], args["end"]))
        viable = sum(not (c["base_abstention"] or c["strict_abstention"]) for c in candidates)
        return {"status": "completed", "scope": "P2-17 measured change prompts; unassessed endpoints are retained. No images were delivered.",
                "candidate_count": len(candidates), "supported_for_investigation": viable,
                "items": [{"trigger_id": c["id"], "kind": c["trigger_kind"], "dimension": c["dimension"],
                           "start": c["observation_a"]["t"], "end": c["observation_c"]["t"],
                           "abstention": c["base_abstention"] or c["strict_abstention"]} for c in candidates],
                "candidates": candidates, "outside_catalogue": missing}
    if operation == "feedback":
        trigger = args["trigger"]
        result = feedback(book, trigger, args["frames"], {})
        return {"status": "completed", "trigger_id": trigger["id"], "scope": "P2-17 source readback; comparability and local visual difference only.",
                "recheck": result, "actual_source_pts": [{k: a[k] for k in ("pts", "source_frame", "time_base", "seconds")} for a in args["frames"]]}
    if operation == "appearance":
        features = json.loads((Path(__file__).resolve().parent.parent / "vendor/P2_24/p14_scene_prototypes/protocol.json").read_text(encoding="utf-8"))["sift"]
        detector = cv2.SIFT_create(nfeatures=features["nfeatures"])
        _, anchor_gray = visual(args["anchor"]["path"], book.height)
        first = detector.detectAndCompute(anchor_gray, None)
        comparisons, hits = [], []
        for row in book.rows:
            if row["pts"] == args["anchor"]["pts"] or not args["start"] <= row["t"] <= args["end"]:
                continue
            _, gray = book.image(row["frame_id"])
            result = sift_pair(first, detector.detectAndCompute(gray, None), anchor_gray.shape, gray.shape,
                               features, f'{book.case}:{args["anchor"]["pts"]}:{row["pts"]}')
            stamp = {"pts": row["pts"], "seconds": row["t"], "frame_id": row["frame_id"], "time_base": row["time_base"]}
            comparisons.append(stamp | {"geometry": result})
            if result["verified"]:
                hits.append(stamp | {"verified_inliers": result["inlier_count"], "hull_coverage": min(result["query_hull_coverage"], result["reference_hull_coverage"])})
        return {"status": "completed", "scope": "Direct appearance evidence from the given anchor across the requested catalogue. No transitive merge; no match is unknown.",
                "examined": len(comparisons), "verified_matches": len(hits), "items": hits, "comparisons": comparisons,
                "anchor": {k: args["anchor"][k] for k in ("pts", "time_base", "seconds", "source_frame", "png_sha256")}, "coordinates": book.contract}
    raise ValueError(operation)


def incremental_figure(args):
    source = args["source"]
    height = max(8, round(320 * source["probe"]["height"] / source["probe"]["width"]))
    frames = []
    rasters = {}
    for row in sorted(args["frames"], key=lambda r: r["seconds"]):
        rgb, gray = visual(row["path"], height)
        frame = row | {"t": row["seconds"], "gray": gray, "rgb": cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)} | quality(gray)
        rasters[frame_key(source, frame)] = (rgb, gray)
        frames.append(frame)
    target = next(f for f in frames if f["pts"] == args["pts"])
    key = frame_key(source, target)
    nominations, _, _ = nominate(frames, source, disabled=args.get("disabled", []))
    observed = [r for candidates in nominations.values() for r in candidates if r["frame_id"] == key]
    roots = args["roi_roots"]
    regions = [{"dimension_id": r["dimension_id"], "role": r["role"], "region_xywh_analysis": r["applicable_region"],
                "evidence_root_ids": r["evidence_root_ids"]} for r in observed]
    factor = [320 / source["probe"]["width"], height / source["probe"]["height"]] * 2
    regions.extend({"dimension_id": "D1", "role": "requested_roi_visual_measurement",
                    "region_xywh_analysis": [v*s for v, s in zip(box, factor)], "evidence_root_ids": [root]}
                   for box, root in zip(args.get("regions_native", []), roots))

    class OriginalBook:
        def image(self, name):
            return rasters[name]

    spatial = node_bundle(OriginalBook(), {"candidate_id": key}, {"frame_id": key, "observations": regions, "nominations": observed})
    relations = figure2(spatial)
    f1 = figure1(spatial, relations)
    return {"status": "completed", "index_layer": "session_incremental", "pts": target["pts"], "seconds": target["seconds"],
            "time_base": target["time_base"], "frame_id": key, "evidence_id": args["evidence_id"],
            "source_originals": [{k: f[k] for k in ("pts", "time_base", "seconds", "source_frame", "png_sha256")} for f in frames],
            "summary": {"regions": len(relations["nodes"]), "measured_pairs": relations["distinct_pairs"],
                        "edge_types": sorted({kind for edge in relations["relations"] for kind in edge["types"]})},
            "scope": "Exact delivered original, optional chosen ROI and measured neighboring originals; projected region evidence only.",
            "nomination_observations": observed, "figure2": relations, "figure1": f1, "coordinates": {"analysis_width": 320, "analysis_height": height}}
