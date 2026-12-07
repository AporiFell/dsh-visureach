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
           subprocess.check_output(["ffmpeg", "-version"], text=True).splitlines()[0],
           subprocess.check_output(["ffprobe", "-version"], text=True).splitlines()[0], req.get("decoder")]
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
    "spatial",
    "amr",
    "dacf",
    "resample",
    "sparse_context",
    "native_original",
    "views",
    "validated_reference",
    "zero_auto_attach",
    "physical_identity",
    "local_change_detection",
    "spatial_context_support",
    "temporal_evolution_tracking",
    "hierarchical_refinement",
    "separated_reference_candidates",
    "ordered_retrieval_views",
    "pixel_level_verification",
)


def _build_ic01_catalog(prediloom_mod, *, disabled=(), enabled_relations=None):
    CapabilityProfile = prediloom_mod.CapabilityProfile
    CapabilityCatalog = prediloom_mod.CapabilityCatalog
    profiles = (
        CapabilityProfile(
            "catalog_search",
            frozenset({
                "D1", "D2", "D3", "D4", "D5", "D6", "clock", "full_source",
                "zero_auto_attach", "local_change_detection",
            }),
            methods=("catalog_search", "wave_query"),
            weight_ref="catalog_search",
        ),
        CapabilityProfile(
            "evidence_views",
            frozenset({
                "D1", "D2", "D3", "D4", "D5", "D6", "clock", "R0", "R3", "R4", "E", "spatial",
                "views", "zero_auto_attach", "ordered_retrieval_views", "local_change_detection",
            }),
            methods=("evidence_views",),
            weight_ref="evidence_views",
        ),
        CapabilityProfile(
            "evidence_routes_local",
            frozenset({
                "clock", "R0", "R3", "R4", "spatial", "validated_reference",
                "zero_auto_attach", "spatial_context_support", "local_change_detection",
            }),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("evidence_routes", "relation_figure2"),
            weight_ref="evidence_routes_local",
        ),
        CapabilityProfile(
            "evidence_routes_evolution",
            frozenset({
                "clock", "R3", "R4", "E", "validated_reference",
                "zero_auto_attach", "temporal_evolution_tracking",
            }),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("evidence_routes",),
            weight_ref="evidence_routes_evolution",
        ),
        CapabilityProfile(
            "context_resample",
            frozenset({
                "D1", "D2", "D3", "D4", "D5", "D6", "clock", "resample",
                "sparse_context", "zero_auto_attach", "local_change_detection",
            }),
            methods=("context_resample",),
            weight_ref="context_resample",
        ),
        CapabilityProfile(
            "reference_sample",
            frozenset({
                "D2", "D6", "clock", "resample", "zero_auto_attach",
                "local_change_detection", "separated_reference_candidates",
            }),
            methods=("reference_sample",),
            weight_ref="reference_sample",
        ),
        CapabilityProfile(
            "amr_scope",
            frozenset({
                "clock", "amr", "dacf", "zero_auto_attach",
                "hierarchical_refinement", "temporal_evolution_tracking",
            }),
            methods=("amr_query", "amr_refine", "amr_scope"),
            weight_ref="amr_scope",
        ),
        CapabilityProfile(
            "delivery_request",
            frozenset({"clock", "native_original", "pixel_level_verification"}),
            methods=("delivery_request",),
            weight_ref="delivery_request",
        ),
        CapabilityProfile(
            "source_resample",
            frozenset({"clock", "resample", "native_original", "pixel_level_verification"}),
            methods=("source_resample",),
            weight_ref="source_resample",
        ),
        CapabilityProfile(
            "visual_compare",
            frozenset({"clock", "zero_auto_attach", "spatial_context_support"}),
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
        suppressed.update({"R0", "R3", "R4", "E", "spatial"} - set(enabled_relations))
        if "R4" not in enabled_relations:
            suppressed.add("validated_reference")
    if suppressed:
        from dataclasses import replace
        profiles = tuple(replace(p, attributes=p.attributes - suppressed) for p in profiles)
    return CapabilityCatalog(IC01_ATTRIBUTES, profiles)


DIMENSIONS = tuple(f"D{i}" for i in range(1, 7))
COMPOUND_WEIGHTS = tuple(f"{a}_{op}_{b}" for a in DIMENSIONS for b in DIMENSIONS for op in ("AND", "OR"))
ATTRIBUTE_DESCRIPTIONS = dict(zip(IC01_ATTRIBUTES, (
    "局部残差（D1）：与相邻帧对齐中值相比的可见局部变化像素块，用于发现局部异常区域，不给出物理对象身份。",
    "邻帧配对差异（D2）：相邻真实源端点配准后的局部显著对比区域，适合定位发生局部变化的时间端点。",
    "稳定边附近变化（D3）：围绕可重复静态边定位局部残差与边上下文关系，适合核对静态参照物旁的局部变化。",
    "全帧平移测量（D4）：相邻源帧之间的二维相位平移量，用于感知画面整体平移或视点漂移，不直接等于物理运镜。",
    "不可配准或遮挡缺口（D5）：标记未通过配准的大幅变化或起止区间内可再测量的中间空白。",
    "均匀时间覆盖锚点（D6）：沿真实源时间轴均匀分布的端到端采样点，用于时间覆盖与参照补齐。",
    "真实源 PTS 与 time_base（clock）：所有检索、对齐、测量与原图交付共享同一准确源时钟。",
    "完整合法源时钟池（full_source）：不截断短/长间隔内的任何真实源帧，可按任意合法 PTS 访问原片。",
    "近跨度点对距离变化（R0）：经静态背景中值减除后的近邻点对靠近/分离距离变化。",
    "位移一致结构组（R3）：24px 网格上具有相容二维位移的局部特征点群，可检出同动或分离。",
    "全局参照稳健结构组（R4）：在相位/单应参照模型检查后仍保持或变化的结构组。",
    "跨帧离散关系演化（E）：经全部中间帧像素连续追踪确认的关系状态序列。",
    "Figure 1 空间侧车支持域（spatial）：Stage 12/18 像素支持掩码、边缘变化与投影点群及原图缩放绑定。",
    "自适应层次调查树（amr）：维护父子节点、执行时间二分与空间四分/嵌套实测及 SQLite 持久化的能力。",
    "累积差异缺口建议（dacf）：无图自动推荐需优先细化调查的累积残差时间窗口。",
    "跨条件与自由密度重采样（resample）：按当前上下文、稀疏步长或任意时间密度重新采样或评估。",
    "稀疏真实时钟邻域上下文（sparse_context）：在缩减后的非均匀真实 PTS 子集上重新执行二维邻域配准测量。",
    "原生无损原图读取（native_original）：直接以原生分辨率交付未经裁切篡改的真实原片 PNG。",
    "多视图只读索引投影（views）：零出图成本下按时间、维度、时间域、空间栅格、共享根、端点或 CR-05 排序读取索引。",
    "条件约束实测二维参照（validated_reference）：带局部像素与对照边界检查的二维参考支持。",
    "元数据操作零自动附图（zero_auto_attach）：所有检索、路由、测量与建议调用都不会隐式塞入图片。",
    "物理身份（physical_identity）：所有二维测量与追踪结果对物理物体唯一身份保持 unknown，需人工或原图复核。",
    "【信息需求】发现局部表面/位置视觉变化：查找在配准后出现局部对比或残差变化的片段与区域。",
    "【信息需求】核对局部区域与周边环境空间关系：获取局部支持掩码、邻近静态边、点群关系与全局参照补偿。",
    "【信息需求】追踪跨时点演化与状态转移：获取离散状态变化序列（如靠近、分离、维持参照）及其支撑帧。",
    "【信息需求】逐步收敛时间或空间调查范围：对不确定片段执行时间二分、空间四分及嵌套子区间实测与节点回查。",
    "【信息需求】构造变化峰值与前后静默对照样本：在低图成本下自动选出峰值变化帧及其前/后非变化参照帧组合。",
    "【信息需求】按时间域、共享根或端点组织线索顺序：按多维线索（CR-05 时间域/共享根/端点/演化序）优先排序候选项。",
    "【信息需求】直接读取原始清晰画面进行视觉核验：交付任意合法源 PTS 原图或明确局部放大裁切图。",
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
    if req.get("clock_path"):
        from evidenweft_runtime.resampling import demand_inventory
        return demand_inventory(
            req["video"], _source_binding(req, manifest), runtime_root=PLUGIN_ROOT,
            cache_dir=req["demand_cache_dir"], bounds_pts=req.get("native_bounds_pts"),
            dimensions=req["native_dimensions"], disabled_dimensions=manifest.get("disabled_dimensions", ()),
            cache_only=req.get("cache_only", False),
        )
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
    if show_frequency and req.get("clock_path"):
        if not requested:
            return {}, {}, {}, {"inventory_status": "uncomputed", "nomination_frequency": None,
                                "relation_inventory_counts": None}, None
        show_frequency = False
    frequencies = {}
    if show_frequency:
        sampled = len({r["pts"] for r in manifest["pool"]})
        frequencies = {d: {"nominated_unique_pts": len(carriers[d]), "sampled_unique_pts": sampled,
                           "fraction": len(carriers[d])/sampled if sampled else None}
                       for d in DIMENSIONS}
    routes = _route_counts(req, manifest) if show_frequency else {}
    if not requested:
        return {}, {}, {}, {"nomination_frequency": frequencies, "relation_inventory_counts": routes}, None
    chosen = req.get("weight_carrier")
    if req.get("clock_path"):
        if not chosen or not req.get("weight_catalogue_ready"):
            return {}, {}, {}, {"weight_status": "uncomputed", "measurement_tool": "requirement_query",
                                "measurement_arguments": {"measure_weights": True,
                                                          "weight_carrier": chosen or "D2"}}, None
        req = req | {"native_dimensions": sorted({part for key in requested for part in key.split("_") if part in DIMENSIONS}),
                     "native_bounds_pts": req.get("weight_bounds_pts"), "cache_only": not req.get("measure_weights")}
        carriers = {chosen: carriers[chosen]}
    inventory, reused = _inventory(req, manifest)
    if req.get("clock_path") and reused["windows_uncomputed"]:
        return {}, {}, {}, {"weight_status": "uncomputed", "missing_windows": reused["windows_uncomputed"]}, reused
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
    profiles = {"catalog_search": "catalogue"} if "catalogue" in summary else {}
    if chosen is not None:
        profiles["context_resample"] = chosen
    live = {profile: summary[carrier] for profile,carrier in profiles.items()}
    details = {profile: {attr: evidence | {"carrier": carrier}
               for attr,(_,evidence) in all_cells[carrier].items()} for profile,carrier in profiles.items()}
    return live, details, summary, report, reused


def _source_binding(req, manifest):
    if not req.get("clock_path"):
        return None
    packet = _read_json(req["clock_path"])
    stream = packet["stream"]
    if (stream["sha256"], stream["time_base"]) != (manifest["video_sha256"], manifest["time_base"]):
        raise ValueError("Source clock binding mismatch")
    return stream, packet["clock"]


def _bind_source(req):
    from evidenweft_runtime.demand import bind_source, write_json

    video = Path(req["video"]).resolve()
    out = Path(req["out"])
    stream, clock, pool = bind_source(video)
    if stream["sha256"] != req["expected_sha"]:
        raise ValueError("Source changed during binding")
    source = dict(stream, probe=stream, path=str(video), time_basis="source_pts_seconds",
                  sampled_frame_count=len(clock))
    write_json(out / "clock.json", {"stream": stream, "clock": clock})
    write_json(out / "catalog.json", {"source": source, "frames": [], "frame_count": 0})
    write_json(out / "wave.json", {"points": [], "cues": [], "unknown_intervals": []})
    write_json(out / "manifest.json", {
        "video_sha256": stream["sha256"], "video_path": str(video), "bytes": video.stat().st_size,
        "probe": stream, "time_base": stream["time_base"], "start": stream["start"], "end": stream["end"],
        "duration_seconds": stream["end"] - stream["start"], "source_frame_count": len(clock),
        "sampled_frame_count": len(clock), "catalog_frame_count": 0, "nomination_counts": {},
        "pool": pool, "catalog_path": str(out / "catalog.json"), "wave_path": str(out / "wave.json"),
        "runtime_key": req["runtime_key"], "disabled_dimensions": req["disabled_dimensions"],
        "enabled_relations": req["enabled_relations"], "sampling": {"kind": "all_real_pts", "fps": None},
        "analysis_status": "uncomputed",
    })
    return {"ok": True}


def _demand_compute(req):
    from evidenweft_runtime import compute_relations
    from evidenweft_runtime.demand import write_json
    from evidenweft_runtime.indexing import index_demand_source

    source = _read_json(req["manifest_path"])
    binding = _source_binding(req, source)
    out = Path(req["out"])
    out.mkdir(parents=True, exist_ok=True)
    storage = Path(req["demand_cache_dir"])
    shared_rasters = {}
    shared_grays = {}
    motion_cache = {}
    result = {}
    both_pipelines = bool((req.get("dimensions") or req.get("wave")) and req.get("relations"))
    if req.get("dimensions") or req.get("wave"):
        result["catalogue"] = index_demand_source(
            req["video"], out, runtime_root=PLUGIN_ROOT, source_binding=binding,
            dimensions=req["dimensions"], bounds_pts=req.get("bounds_pts"), cache_dir=storage,
            include_wave=req.get("wave", False),
            keep_analysis=req.get("analysis_rasters", False) and not req.get("lazy_analysis"),
            roi=req.get("roi"), ranking_scope=req.get("ranking_scope", "global_filtered"),
            shared_rasters=shared_rasters, shared_grays=shared_grays, motion_cache=motion_cache,
            dual_formats=both_pipelines,
            **({"feature_storage": req["feature_storage"]} if req.get("feature_storage") else {}),
        )
    else:
        write_json(out / "manifest.json", source)
    if req.get("relations"):
        result["relations"] = compute_relations(
            req["video"], out, runtime_root=PLUGIN_ROOT, enabled=req["relations"], source_binding=binding,
            bounds_pts=req.get("bounds_pts"), root_cache=storage / "relation",
            enabled_evolution_arms=tuple(d for d in source["enabled_relations"] if d in ("R3", "R4")),
            include_catalogue_addresses="E" in req["relations"] and req.get("bounds_pts") is None
            and set(req.get("dimensions", ())) == set(DIMENSIONS) - set(source["disabled_dimensions"]),
            shared_rasters=shared_rasters, shared_grays=shared_grays,
            roi=req.get("roi"), relation_spatial_mode=req.get("relation_spatial_mode", "global"),
        )
    write_json(out / "complete.json", result)
    return {"ok": True}


def handle_operation(operation: str, req: dict) -> dict:
    if operation == "runtime_identity":
        return _runtime_identity(req)

    if operation in ("bind_source", "demand_compute"):
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        return _bind_source(req) if operation == "bind_source" else _demand_compute(req)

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
            strategy=req.get("strategy"),
        )

    if operation == "reference_sample":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import sample_references, time_pool

        manifest, _, _ = _inputs(req)
        if manifest is None:
            raise ValueError("manifest_path is required for reference_sample")
        dim = req.get("dimension", "D2")
        if dim not in DIMENSIONS:
            raise ValueError(f"Unsupported dimension {dim!r}; expected one of {DIMENSIONS}")
        max_centers = int(req.get("max_centers", 2))
        if not 1 <= max_centers <= 8:
            raise ValueError("max_centers must be between 1 and 8")
        req = req | {"native_dimensions": [dim], "native_bounds_pts": req.get("bounds_pts")}
        inventory, reused = _inventory(req, manifest)
        points = {p: row for p, row in inventory["points"].items() if row}
        if req.get("clock_path"):
            d6 = _inputs(req)[2]["D6"]
        else:
            d6 = inventory["nominations"]["D6"]
        pools = {"D6": d6, "T": time_pool(inventory["clock"])}
        bounds = req.get("bounds_pts")
        if bounds is not None:
            if len(bounds) != 2 or int(bounds[0]) >= int(bounds[1]):
                raise ValueError("bounds_pts must be [lo_pts, hi_pts] with lo_pts < hi_pts")
            lo, hi = int(bounds[0]), int(bounds[1])
            points = {p: row for p, row in points.items() if lo <= p <= hi}
            pools = {k: [p for p in v if lo <= p <= hi] for k, v in pools.items()}
        known_pts = [int(p) for p in req.get("known_pts", ())]
        res = sample_references(points, pools, known_pts=known_pts, dimension=dim, max_centers=max_centers)
        return res | {
            "source_sha256": manifest["video_sha256"],
            "time_base": manifest["time_base"],
            "dimension": dim,
            "max_centers": max_centers,
            "known_pts": known_pts,
            "bounds_pts": bounds,
            "generation_basis": (
                f"CR-07 change-reference separation: ranks positive {dim} frames (separated by >= span/8, skipping known_pts) "
                f"as change centers, then selects nearest non-positive frames inside [span/16, span/4] before/after each center "
                "from D6 anchors, 5 Hz periodic time_pool, or full source clock."
            ),
            "parameters": {
                "dimension": dim,
                "max_centers": max_centers,
                "known_pts_count": len(known_pts),
                "min_center_separation_fraction": 0.125,
                "reference_window_fraction": [0.0625, 0.25],
                "pool_preference": ["D6", "T", "clock"],
            },
            "limits": (
                "Optional candidate-PTS selector (zero automatic images). Requires measured variation on the chosen dimension; "
                "empty references never mean no reference exists, and no claim of improved Agent comprehension is implied."
            ),
            "automatic_attachments": 0,
            "native_measurement_cache_hit": reused,
        }

    if operation == "resample":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import resample_with_context

        manifest, catalogue, carriers = _inputs(req)
        mode = req.get("mode", "C")
        if manifest and req.get("clock_path") and mode in ("A", "C"):
            stream, clock = _source_binding(req, manifest)
            inventory, reused = {"stream": stream, "clock": clock, "points": {r["pts"]: {} for r in clock}}, None
        elif manifest and mode == "A":
            stream = {"sha256": manifest["video_sha256"], "time_base": manifest["time_base"],
                      "width": manifest["probe"]["width"], "height": manifest["probe"]["height"]}
            clock = manifest["pool"]
            if manifest["sampled_frame_count"] != manifest["source_frame_count"]:
                from evidenweft_runtime import probe_source
                stream, clock = bound if bound else probe_source(req["video"])
                if stream["sha256"] != manifest["video_sha256"]:
                    raise ValueError("Source clock and catalogue binding changed")
            inventory = {"stream": stream, "points": {int(p["pts"]): {} for p in clock}}
            reused = None
        elif manifest:
            bounds = req.get("bounds_pts") or (req.get("previous_result") or {}).get("bounds_pts")
            inventory, reused = _inventory(req | {"native_dimensions": [req.get("target_dimension", "D3")],
                                                  "native_bounds_pts": bounds}, manifest)
        else:
            inventory, reused = None, None
        res = resample_with_context(
            req["video"], runtime_root=PLUGIN_ROOT, context_pts=req.get("context_pts"),
            bounds_pts=req.get("bounds_pts"), source_dimension=req.get("source_dimension"),
            target_dimension=req.get("target_dimension", "D3"), max_gap_s=req.get("max_gap_s"),
            previous_result=req.get("previous_result"), mode=mode, roi=req.get("roi"),
            inventory=inventory, nominations=carriers or None,
            disabled_dimensions=manifest.get("disabled_dimensions", ()) if manifest else (),
            demand_cache_dir=req.get("demand_cache_dir"),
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
        return res | ({"native_measurement_cache_hit": not reused["windows_computed"],
                       "native_computation": reused} if isinstance(reused, dict)
                      else {"native_measurement_cache_hit": reused})

    if operation == "amr_scope":
        _ensure_importable("evidenweft_runtime", req.get("evidenweftPath"), "EVIDENWEFT_PATH", "EvidenWeft")
        from evidenweft_runtime import low_level_scan, plan_dacf_gap, probe_source, refine_amr_scope

        manifest = _read_json(req["manifest_path"]) if req.get("manifest_path") else None
        bound = _source_binding(req, manifest) if manifest else None
        result = {
            "amr": refine_amr_scope(
                req["video"],
                req["bounds_pts"],
                roi=req.get("roi"),
                scope_id=req.get("scope_id", "amr-scope"),
                level=req.get("level", "time"), source_binding=bound,
            )
        }
        if req.get("include_dacf_advisory") and req.get("manifest_path") and Path(req["manifest_path"]).is_file():
            stream, clock = bound if bound else probe_source(req["video"])
            scan_doc = low_level_scan(req["video"], stream, clock)
            result["dacf_advisory"] = plan_dacf_gap(_read_json(req["manifest_path"]), scan_doc)
        return result

    if operation in ("requirement_query", "requirement_expand"):
        _ensure_importable("prediloom", req.get("prediloomPath"), "PREDILOOM_PATH", "PrediLoom")
        import prediloom as pl

        catalog = _build_ic01_catalog(pl, disabled=req.get("disabled_dimensions", ()),
                                      enabled_relations=req.get("enabled_relations"))
        form = pl.RequirementForm.from_dict(req.get("form", {}), valid_attributes=catalog.names, valid_weight_keys=COMPOUND_WEIGHTS)
        if operation == "requirement_expand" and req.get("clock_path"):
            req = req | {"measure_weights": False}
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
                payload["native_measurement_cache_hit"] = not reused["windows_computed"] if isinstance(reused, dict) else reused
                if isinstance(reused, dict):
                    payload["native_computation"] = reused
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
