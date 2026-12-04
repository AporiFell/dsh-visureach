"""IC-01 Python bridge connecting VisuReach Node tools to EvidenWeft and PrediLoom."""

import argparse
from collections import defaultdict
import importlib.util
import json
import os
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
PLUGIN_ROOT = HERE.parent
REPO_ROOT = PLUGIN_ROOT.parent


def _ensure_importable(pkg_name: str, explicit: str | None, env_var: str, sibling_dir: str) -> None:
    if importlib.util.find_spec(pkg_name) is not None:
        return
    candidates = []
    if explicit:
        candidates.append(Path(explicit))
    env_val = os.environ.get(env_var)
    if env_val:
        candidates.append(Path(env_val))
    candidates.append(REPO_ROOT.parent / sibling_dir)
    for cand in candidates:
        resolved = cand.resolve()
        if (resolved / pkg_name).is_dir():
            if str(resolved) not in sys.path:
                sys.path.insert(0, str(resolved))
            return
    raise ImportError(
        f"Required package {pkg_name!r} not found. Install it or configure {env_var} / sibling {sibling_dir}."
    )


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


def _build_ic01_catalog(prediloom_mod):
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
            frozenset({"D3", "clock", "R0", "R3", "R4", "validated_reference", "zero_auto_attach"}),
            unknown_attributes=frozenset({"physical_identity"}),
            methods=("evidence_routes", "relation_figure2"),
            weight_ref="evidence_routes_local",
        ),
        CapabilityProfile(
            "evidence_routes_evolution",
            frozenset({"D3", "clock", "R3", "R4", "E", "validated_reference", "zero_auto_attach"}),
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
            methods=("amr_scope", "amr_query", "amr_refine"),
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
            frozenset({"clock", "R0", "R4", "validated_reference", "zero_auto_attach"}),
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
    return CapabilityCatalog(IC01_ATTRIBUTES, profiles)


def _compute_live_weights(req: dict, prediloom_mod) -> tuple[dict, dict]:
    make_weight = prediloom_mod.make_weight
    manifest_path = req.get("manifest_path")
    catalog_path = req.get("catalog_path")
    routes_path = req.get("routes_path")
    if not manifest_path or not Path(manifest_path).is_file():
        return {}, {}

    manifest = _read_json(manifest_path)
    catalog_doc = _read_json(catalog_path) if catalog_path and Path(catalog_path).is_file() else {}
    routes_doc = _read_json(routes_path) if routes_path and Path(routes_path).is_file() else {}

    pool = list(manifest.get("pool", ()))
    n_pool = len(pool)
    disabled = set(manifest.get("disabled_dimensions", ()))
    dim_counts = dict(manifest.get("nomination_counts", {}))
    src_sha = manifest.get("video_sha256", "")
    cat_frames = catalog_doc.get("frames", []) if isinstance(catalog_doc, dict) else []
    cat_pts = {int(f["pts"]) for f in cat_frames}

    weights_by_ref: dict[str, dict] = defaultdict(dict)
    evidence_by_ref: dict[str, dict] = defaultdict(dict)

    # Per-dimension observed hit rates over sampled pool (n == 0 remains weight=None).
    for d in ("D1", "D2", "D3", "D4", "D5", "D6"):
        if d in disabled or n_pool == 0:
            w = make_weight(0, 0, 0, scope=src_sha, source="manifest_pool")
        else:
            hits = sum(1 for row in cat_frames if any(n.get("dimension_id") == d for n in row.get("nominations", row.get("observations", ()))))
            w = make_weight(hits, max(0, n_pool - hits), 0, scope=src_sha, source="manifest_pool", refs=[f"catalog:{d}"])
        for cid in ("catalog_search", "evidence_views", "context_resample"):
            weights_by_ref[cid][d] = w
            evidence_by_ref[cid][d] = {"n": w.n, "pass": w.passed, "source": w.source, "dimension": d}

    # Relation routes weights (R0, R3, R4, E).
    per_pts = routes_doc.get("per_pts", {}) if isinstance(routes_doc, dict) else {}
    all_routes = [r for rows in per_pts.values() for r in rows]
    seen_route_ids = {}
    for r in all_routes:
        seen_route_ids[r.get("id", id(r))] = r
    unique_routes = list(seen_route_ids.values())
    total_pairs = len(unique_routes)
    for chan in ("R0", "R3", "R4"):
        ch_count = sum(1 for r in unique_routes if r.get("channel") == chan)
        w = make_weight(ch_count, max(0, total_pairs - ch_count), 0, scope=src_sha, source="routes.json", refs=[f"routes:{chan}"]) if total_pairs else make_weight(0, 0, 0, scope=src_sha, source="routes.json")
        weights_by_ref["evidence_routes_local"][chan] = w
        weights_by_ref["evidence_views"][chan] = w
        evidence_by_ref["evidence_routes_local"][chan] = {"n": w.n, "pass": w.passed, "channel": chan}

    evol = list(routes_doc.get("evolution", ())) if isinstance(routes_doc, dict) else []
    w_e = make_weight(len(evol), 0, 0, scope=src_sha, source="routes.json", refs=["routes:evolution"]) if evol else make_weight(0, 0, 0, scope=src_sha, source="routes.json")
    weights_by_ref["evidence_routes_evolution"]["E"] = w_e
    weights_by_ref["evidence_views"]["E"] = w_e

    # Clock & full_source weights.
    w_clock = make_weight(n_pool, 0, 0, scope=src_sha, source="manifest_pool") if n_pool else make_weight(0, 0, 0, scope=src_sha, source="manifest_pool")
    for cid in weights_by_ref:
        weights_by_ref[cid]["clock"] = w_clock

    return dict(weights_by_ref), dict(evidence_by_ref)


def handle_operation(operation: str, req: dict) -> dict:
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
            enabled_rel = tuple(req.get("enabled_relations", ("R0", "R3", "R4", "E")))
            if enabled_rel:
                rel_receipt = compute_relations(
                    req["video"],
                    req["out"],
                    runtime_root=PLUGIN_ROOT,
                    enabled=enabled_rel,
                    scale=req.get("relation_scale", "scale"),
                )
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

        res = resample_with_context(
            req["video"],
            runtime_root=PLUGIN_ROOT,
            context_pts=req.get("context_pts"),
            bounds_pts=tuple(req["bounds_pts"]) if req.get("bounds_pts") else None,
            source_dimension=req.get("source_dimension"),
            target_dimension=req.get("target_dimension", "D3"),
            max_gap_s=req.get("max_gap_s"),
            previous_result=req.get("previous_result"),
        )
        # Convert integer dict keys to strings for strict JSON serialization.
        res["points"] = {str(k): v for k, v in res["points"].items()}
        if res.get("prior_full_clock_snapshot"):
            res["prior_full_clock_snapshot"] = {str(k): v for k, v in res["prior_full_clock_snapshot"].items()}
        return res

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

        catalog = _build_ic01_catalog(pl)
        form = pl.RequirementForm.from_dict(req.get("form", {}), valid_attributes=catalog.names)
        live_weights, live_evidence = _compute_live_weights(req, pl) if req.get("include_live_weights", True) else ({}, {})
        scope_id = str(req.get("scope_id", "session")).replace("/", "_")
        data_version = str(req.get("data_version", "")).replace("/", "_")
        view = pl.ProgressiveRequirementView(
            catalog,
            pl.ScopeBinding(scope_id=scope_id, data_version=data_version),
            external_weights=live_weights,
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
