"""IC-01 Python bridge connecting VisuReach Node tools to EvidenWeft and PrediLoom."""

import argparse
from hashlib import sha256
import importlib.util
import json
import os
import subprocess
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
PLUGIN_ROOT = HERE.parent


def _ensure_importable(pkg_name: str, explicit: str | None, env_var: str, sibling_dir: str) -> None:
    configured = explicit or os.environ.get(env_var)
    if configured:
        root = Path(configured).resolve()
        if not (root / pkg_name / "__init__.py").is_file():
            raise ImportError(f"{env_var} does not contain the configured {pkg_name} package: {root}")
        sys.path.insert(0, str(root))
    spec = importlib.util.find_spec(pkg_name)
    if spec is None:
        raise ImportError(f"Install {pkg_name} in the selected Python or configure {env_var}.")
    if configured and Path(spec.origin).resolve().parent != root / pkg_name:
        raise ImportError(f"Resolved {pkg_name} outside its explicitly configured directory")
    return Path(spec.origin).resolve().parent


def _fingerprint(folder, patterns=("*.py",)):
    h = sha256()
    for path in sorted({p for glob in patterns for p in folder.rglob(glob)}):
        h.update(str(path.relative_to(folder)).replace(os.sep, "/").encode())
        h.update(b"\0")
        h.update(sha256(path.read_bytes()).digest())
    return h.hexdigest()


def _runtime_identity(req):
    runtime = _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
    import cv2
    import numpy as np
    import PIL
    from importlib.metadata import PackageNotFoundError, version

    try:
        package_version = version("evidenweft-runtime")
    except PackageNotFoundError:
        package_version = None
    package_hash = _fingerprint(runtime)
    p1_package = Path(importlib.util.find_spec("p1").origin).resolve().parent
    plugin_hashes = [_fingerprint(PLUGIN_ROOT / "python"), _fingerprint(PLUGIN_ROOT / "vendor" / "P2_24")]
    key = [package_hash, _fingerprint(p1_package), *plugin_hashes,
           sys.version.split()[0], cv2.__version__, np.__version__, PIL.__version__,
           subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0], req.get("decoder")]
    return {"runtime_key": sha256(json.dumps(key, sort_keys=True).encode()).hexdigest(),
            "runtime_file": str(runtime / "__init__.py"), "package_hash": package_hash,
            "package_version": package_version, "python": sys.executable}


def _read_json(path: str | Path) -> dict | list:
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


IC01_ATTRIBUTES = (
    "D1",
    "D2",
    "D3",
    "D4",
    "D5",
    "D6",
    "clock",
    "full_source",
    "R0",
    "R3",
    "R4",
    "E",
    "amr",
    "dacf",
    "resample",
    "sparse_context",
    "native_original",
    "views",
    "validated_reference",
    "zero_auto_attach",
    "physical_identity",
)


def _build_ic01_catalog(prediloom_mod, *, disabled=(), enabled_relations=None):
    CapabilityProfile = prediloom_mod.CapabilityProfile
    CapabilityCatalog = prediloom_mod.CapabilityCatalog
    profiles = (
        CapabilityProfile(
            "catalog_search",
            frozenset({"D1", "D2", "D3", "D4", "D5", "D6", "clock", "full_source", "zero_auto_attach"}),
            methods=("catalog_search", "wave_query"),
            weight_ref="catalog_search",
        ),
        CapabilityProfile(
            "evidence_views",
            frozenset({"D1", "D2", "D3", "D4", "D5", "D6", "clock", "R0", "R3", "R4", "E", "views", "zero_auto_attach"}),
            methods=("evidence_views",),
            weight_ref="evidence_views",
        ),
        CapabilityProfile(
            "evidence_routes_local",
            frozenset({"clock", "R0", "R3", "R4", "validated_reference", "zero_auto_attach"}),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("evidence_routes", "relation_figure2"),
            weight_ref="evidence_routes_local",
        ),
        CapabilityProfile(
            "evidence_routes_evolution",
            frozenset({"clock", "R3", "R4", "E", "validated_reference", "zero_auto_attach"}),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("evidence_routes",),
            weight_ref="evidence_routes_evolution",
        ),
        CapabilityProfile(
            "context_resample",
            frozenset({"D1", "D2", "D3", "D4", "D5", "D6", "clock", "resample", "sparse_context", "zero_auto_attach"}),
            methods=("context_resample",),
            weight_ref="context_resample",
        ),
        CapabilityProfile(
            "amr_scope",
            frozenset({"clock", "amr", "dacf", "zero_auto_attach"}),
            methods=("amr_scope",),
            weight_ref="amr_scope",
        ),
        CapabilityProfile(
            "delivery_request",
            frozenset({"clock", "native_original"}),
            methods=("delivery_request",),
            weight_ref="delivery_request",
        ),
        CapabilityProfile(
            "source_resample",
            frozenset({"clock", "resample", "native_original"}),
            methods=("source_resample",),
            weight_ref="source_resample",
        ),
        CapabilityProfile(
            "visual_compare",
            frozenset({"clock", "zero_auto_attach"}),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("visual_compare", "compare_object_views"),
            weight_ref="visual_compare",
        ),
        CapabilityProfile(
            "observation_ledger",
            frozenset({"clock", "zero_auto_attach"}),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("observation_record", "claim_verify", "observation_review"),
            weight_ref="observation_ledger",
        ),
    )
    suppressed = set(disabled)
    if enabled_relations is not None:
        suppressed.update({"R0", "R3", "R4", "E"} - set(enabled_relations))
        if "R4" not in enabled_relations:
            suppressed.add("validated_reference")
    if suppressed:
        from dataclasses import replace
        profiles = tuple(replace(p, attributes=p.attributes - suppressed) for p in profiles)
    return CapabilityCatalog(IC01_ATTRIBUTES, profiles)


DIMENSIONS = tuple(f"D{i}" for i in range(1, 7))
COMPOUND_WEIGHTS = tuple(f"{a}_{op}_{b}" for a in DIMENSIONS for b in DIMENSIONS for op in ("AND", "OR"))
ATTRIBUTE_DESCRIPTIONS = dict(zip(IC01_ATTRIBUTES, (
    "局部残差：原始邻域配准后可见的局部变化，不给出对象身份。",
    "局部配对差异：比较可用的真实源端点注册后有差异。",
    "稳定边附近的局部残差：借助重复边定位局部变化。",
    "视图平移：图像全局二维平移测量，不等于物理运镜。",
    "证据缺口或注册冲突：可调查的间隔或测量限制。",
    "离散时间锚：相对于分析窗覆盖时间范围，不是变化判据。",
    "真实源 PTS 和 time_base。", "合法的完整源时钟范围。",
    "近跨度点对距离变化。", "位移相容的二维结构组。",
    "通过当前二维支持检查的参照。", "用中间像素支持的离散关系演化。",
    "按时间或空间界定局部检查。", "可选累积差异范围建议。",
    "在现有证据或合法原片范围内选择候选。", "按实际 PTS 间隔重新计算稀疏序列。",
    "显式交付原生尺寸原图。", "按时间、维度或根投影已有证据。",
    "受条件约束的实测二维参照依据。", "元数据操作自动交付零张原图。",
    "物理身份未由二维证据确定。",
), strict=True))


def _inputs(req):
    manifest_path = req.get("manifest_path")
    if not manifest_path:
        return None, None, {}
    manifest = _read_json(manifest_path)
    catalog = _read_json(req.get("catalog_path") or manifest["catalog_path"])
    if catalog["source"]["sha256"] != manifest["video_sha256"]:
        raise ValueError("Catalogue and manifest source mismatch")
    points = {d: set() for d in DIMENSIONS}
    for image in catalog["frames"]:
        for item in image["nominations"]:
            points[item["dimension_id"]].add(int(image["pts"]))
    points["catalogue"] = set().union(*points.values())
    return manifest, catalog, {d: sorted(v) for d,v in points.items()}


def _inventory(req, manifest):
    _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
    from evidenweft_runtime.resampling import native_inventory
    native, reused = native_inventory(
        req.get("video") or manifest["video_path"], runtime_root=PLUGIN_ROOT,
        disabled_dimensions=manifest.get("disabled_dimensions", ()),
        cache_dir=Path(req["manifest_path"]).parent,
        version=req.get("runtime_key") or manifest.get("runtime_key") or _runtime_identity(req)["runtime_key"],
        expected_sha=manifest["video_sha256"],
    )
    if native["stream"]["time_base"] != manifest["time_base"]:
        raise ValueError("Measurement and manifest clock mismatch")
    return native, reused


def _route_counts(req, manifest):
    path = req.get("routes_path")
    if not path or not Path(path).is_file():
        return {}
    routes = _read_json(path)
    if (routes["source_sha256"], routes["time_base"]) != (manifest["video_sha256"], manifest["time_base"]):
        raise ValueError("Relation routes and manifest source clock mismatch")
    unique = {r["id"]: r for rows in routes["per_pts"].values() for r in rows}
    result = {}
    for channel in ("R0", "R3", "R4"):
        rows = [r for r in unique.values() if r["channel"] == channel]
        result[channel] = {"unique_relation_records": len(rows), "distinct_comparison_roots": len({r["root"] for r in rows}),
                           "unique_endpoint_addresses": len({p for r in rows for p in r["pts"]})}
    paths = {r["id"]: r for r in routes["evolution"]}
    result["E"] = {"unique_discrete_paths": len(paths),
                   "distinct_supporting_comparison_roots": len({root for r in paths.values() for root in r["roots"]}),
                   "unique_endpoint_addresses": len({p for r in paths.values() for p in r["pts"]})}
    return result


def _compute_live_weights(req, form):
    manifest, _, carriers = _inputs(req)
    if manifest is None:
        return {}, {}, {}, {}, None
    requested = [attr for attr in form.weights_for if attr in (*DIMENSIONS, *COMPOUND_WEIGHTS)]
    show_frequency = req.get("include_inventory_frequency", False)
    frequencies = {}
    if show_frequency:
        sampled = len({r["pts"] for r in manifest["pool"]})
        frequencies = {d: {"nominated_unique_pts": len(carriers[d]), "sampled_unique_pts": sampled,
                           "fraction": len(carriers[d])/sampled if sampled else None}
                       for d in DIMENSIONS}
    routes = _route_counts(req, manifest) if show_frequency else {}
    if not requested:
        return {}, {}, {}, {"nomination_frequency": frequencies, "relation_inventory_counts": routes}, None
    inventory, reused = _inventory(req, manifest)
    from evidenweft_runtime.resampling import attribute_cells
    all_cells = attribute_cells(inventory, carriers, requested, bounds_pts=req.get("weight_bounds_pts"),
                                roi=req.get("weight_roi"), include_evidence=req.get("include_evidence", False))
    chosen = req.get("weight_carrier")
    if chosen is not None and chosen not in DIMENSIONS:
        raise ValueError("Weight carrier must be a concrete nomination dimension")
    summary = {k: {a: weight for a,(weight,detail) in v.items()} for k,v in all_cells.items()}
    if show_frequency:
        report = {"nomination_frequency": frequencies, "relation_inventory_counts": routes}
    else:
        report = {}
    profiles = {"catalog_search": "catalogue"}
    if chosen is not None:
        profiles["context_resample"] = chosen
    live = {profile: summary[carrier] for profile,carrier in profiles.items()}
    details = {profile: {attr: evidence | {"carrier": carrier}
               for attr,(_,evidence) in all_cells[carrier].items()} for profile,carrier in profiles.items()}
    return live, details, summary, report, reused


def handle_operation(operation: str, req: dict) -> dict:
    if operation == "runtime_identity":
        return _runtime_identity(req)

    if operation == "index_full":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import compute_relations, index_full_source

        manifest = index_full_source(
            req["video"],
            req["out"],
            runtime_root=PLUGIN_ROOT,
            disabled_dimensions=req.get("disabled_dimensions", ()),
            fps_mode=req.get("fps_mode", "all_real_pts"),
            sample_fps=float(req.get("sample_fps", 5.0)),
            frame_limit=int(req.get("frame_limit", 0)),
            keep_analysis=bool(req.get("keep_analysis", True)),
        )
        rel_receipt = None
        if req.get("compute_relations", True):
            enabled_rel = tuple(req.get("enabled_relations", ("R0", "R3", "R4", "E", "spatial")))
            if enabled_rel:
                rel_receipt = compute_relations(
                    req["video"],
                    req["out"],
                    runtime_root=PLUGIN_ROOT,
                    enabled=enabled_rel,
                    scale=req.get("relation_scale", "scale"),
                )
        manifest["runtime_key"] = req.get("runtime_key") or _runtime_identity(req)["runtime_key"]
        Path(req["out"], "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        return {"ok": True, "manifest": manifest, "relations_receipt": rel_receipt}

    if operation == "views":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import build_evidence_views

        cat = _read_json(req["catalog_path"])
        man = _read_json(req["manifest_path"])
        routes = _read_json(req["routes_path"]) if req.get("routes_path") and Path(req["routes_path"]).is_file() else {}
        return build_evidence_views(
            cat,
            man,
            routes,
            view=req.get("view", "all"),
            dimension=req.get("dimension"),
            start_pts=req.get("start_pts"),
            end_pts=req.get("end_pts"),
            root=req.get("root"),
        )

    if operation == "resample":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import resample_with_context

        manifest, catalogue, carriers = _inputs(req)
        mode = req.get("mode", "C")
        if manifest and mode == "A":
            stream = {"sha256": manifest["video_sha256"], "time_base": manifest["time_base"],
                      "width": manifest["probe"]["width"], "height": manifest["probe"]["height"]}
            clock = manifest["pool"]
            if manifest["sampled_frame_count"] != manifest["source_frame_count"]:
                from evidenweft_runtime import probe_source
                stream, clock = probe_source(req["video"])
                if stream["sha256"] != manifest["video_sha256"]:
                    raise ValueError("Source clock and catalogue binding changed")
            inventory = {"stream": stream, "points": {int(p["pts"]): {} for p in clock}}
            reused = None
        elif manifest:
            inventory, reused = _inventory(req, manifest)
        else:
            inventory, reused = None, None
        res = resample_with_context(
            req["video"], runtime_root=PLUGIN_ROOT, context_pts=req.get("context_pts"),
            bounds_pts=req.get("bounds_pts"), source_dimension=req.get("source_dimension"),
            target_dimension=req.get("target_dimension", "D3"), max_gap_s=req.get("max_gap_s"),
            previous_result=req.get("previous_result"), mode=mode, roi=req.get("roi"),
            inventory=inventory, nominations=carriers or None,
            disabled_dimensions=manifest.get("disabled_dimensions", ()) if manifest else (),
        )
        if manifest and mode == "A":
            d = req.get("target_dimension", "D3")
            selected = set(res["selected_pts"])
            res["points"] = {
                frame["pts"]: {"nominations": [n for n in frame["nominations"] if n["dimension_id"] == d]}
                for frame in catalogue["frames"] if frame["pts"] in selected
            }
        elif mode != "A":
            d = res["target_dimension"]
            res["points"] = {p: {k: v for k,v in row.items() if k != "properties"} | {
                "properties": {d: row["properties"][d]}} for p,row in res["points"].items()}
        return res | {"native_measurement_cache_hit": reused}

    if operation == "amr_scope":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import low_level_scan, plan_dacf_gap, probe_source, refine_amr_scope

        result = {
            "amr": refine_amr_scope(
                req["video"],
                req["bounds_pts"],
                roi=req.get("roi"),
                scope_id=req.get("scope_id", "amr-scope"),
                level=req.get("level", "time"),
            )
        }
        if req.get("include_dacf_advisory") and req.get("manifest_path") and Path(req["manifest_path"]).is_file():
            stream, clock = probe_source(req["video"])
            scan_doc = low_level_scan(req["video"], stream, clock)
            result["dacf_advisory"] = plan_dacf_gap(_read_json(req["manifest_path"]), scan_doc)
        return result

    if operation in ("requirement_query", "requirement_expand"):
        _ensure_importable("prediloom", req.get("prediloomPath"), "PREDILOOM_PATH", "PrediLoom")
        import prediloom as pl

        catalog = _build_ic01_catalog(pl, disabled=req.get("disabled_dimensions", ()),
                                      enabled_relations=req.get("enabled_relations"))
        form = pl.RequirementForm.from_dict(req.get("form", {}), valid_attributes=catalog.names, valid_weight_keys=COMPOUND_WEIGHTS)
        live_weights, live_evidence, matrix, inventory_stats, reused = (
            _compute_live_weights(req, form) if req.get("include_live_weights", True) else ({}, {}, {}, {}, None)
        )
        scope_id = str(req.get("scope_id", "session")).replace("/", "_")
        data_version = str(req.get("data_version", "")).replace("/", "_")
        view = pl.ProgressiveRequirementView(
            catalog,
            pl.ScopeBinding(scope_id=scope_id, data_version=data_version),
            external_weights=live_weights,
            valid_weight_keys=COMPOUND_WEIGHTS,
            evidence_resolver=live_evidence,
            locators={"plugin": "dsh-visureach-ic01", "attributes": list(catalog.names)},
        )
        if operation == "requirement_query":
            payload = view.query(
                form,
                mode=req.get("mode", "progressive"),
                sort_by_priority=bool(req.get("sort_by_priority", False)),
            )
            if req.get("suggest_questions"):
                qs = pl.suggest_requirement_questions(catalog, form, width=3, budget=int(req.get("question_budget", 2)))
                payload["suggested_questions"] = [[catalog.names[j] for j in q.terms] for q in qs]
            payload["available_attributes"] = list(catalog.names)
            payload["attribute_descriptions"] = {k: ATTRIBUTE_DESCRIPTIONS[k] for k in catalog.names}
            if matrix:
                payload["dynamic_attribute_matrix"] = matrix
                payload["native_measurement_cache_hit"] = reused
            if any(inventory_stats.values()):
                payload["inventory_statistics"] = inventory_stats
            payload["optional_note"] = "PrediLoom retrieval is advisory and optional; direct tool calls remain available without filling this form."
            return payload

        expanded = view.expand(
            req["handle"],
            form,
            include_evidence=bool(req.get("include_evidence", False)),
        )
        return expanded

    raise ValueError(f"Unsupported ic01_bridge operation: {operation!r}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation")
    parser.add_argument("request_json")
    args = parser.parse_args()
    req = json.loads(Path(args.request_json).read_text(encoding="utf-8-sig"))
    out = handle_operation(args.operation, req)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
