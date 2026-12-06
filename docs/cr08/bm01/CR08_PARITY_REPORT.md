# VisuReach-BM01 · CR-08 Strict Parity Report (`M02` & `M08`)

- **Verification Tool**: [verify_cr08_parity.py](file:///d:/agy/visureach-bm01/scripts/verify_cr08_parity.py) (strict multiset comparison reporting BOTH `missing` and `extra` records, modeled on `docs/cr08/compare_runs.py` plus `reference_sample`, `relation_figure2`, `amr_scope`, and `amr_refine` equality checks)
- **Artifacts**: [D:\vbm01\cr08_benchmark\M02\parity.json](file:///D:/vbm01/cr08_benchmark/M02/parity.json), [D:\vbm01\cr08_benchmark\M08\parity.json](file:///D:/vbm01/cr08_benchmark/M08/parity.json)

---

## 1. Overall Verdict

| Dataset | Frames | Exact Clock (`pts`, `pts_time`) | Native PNG SHA-256 Match | Scoped Sets (`B` & `C` vs `A`: Missing / Extra) | CR-06 `A/B/C/D`, Weights, `figure2`, AMR & Ref Sample | Overall |
|---|---:|:---:|:---:|:---:|:---:|:---:|
| **`M02_micro_transient`** | `750` | **True** | **True** | **`0` missing / `0` extra** across all `B` (`9`) & `C` (`11`) receipts | **All Exact (`True`)** | **PASSED** |
| **`M08_long_monitor`** | `2,400` | **True** | **True** | **`0` missing / `0` extra** across all `B` (`9`) & `C` (`11`) receipts | **All Exact (`True`)** | **PASSED** |

---

## 2. Detailed Scoped Parity Counts (Arm `C` vs Frozen Baseline `A`)

All counts below represent `expected == actual` with `missing == 0` and `extra == 0`:

### `M02` (`750` frames, `0..29960` pts)
- **Single-point Figure & Spatial (`pts=[400, 400]`, `D1–D6 + R0/R1/R3/R4/spatial`)**: Nominations `6/6`, Relation Routes `5/5`, Raw Measurements `72/72`, Spatial Domains `45/45`.
- **`D2_first` (`[240, 600]`)**: Nominations `16/16`.
- **`D2_overlap` (`[480, 800]`)**: Nominations `15/15`.
- **`D2` + `D6` (`[240, 600]`)**: Nominations `16/16`; standalone `D6`: `0/0`.
- **`R3` (`[240, 600]`)**: Relation Routes `1/1`, Raw Measurements `49/49`.
- **`R4` (`[240, 600]`, reusing `R3` tracks)**: Relation Routes `1/1`, Raw Measurements `49/49`.
- **`spatial` (`[240, 600]`)**: Spatial Domains `360/360`.
- **`evolution` (`E`, `[640, 1480]`)**: Evolution Entries `0/0` (exact match).
- **`R0` Resumed (`[480, 800]`)**: Relation Routes `4/4`, Raw Measurements `14/14`.
- **`global_dimension` (`D2`, `[0, 29960]`)**: Nominations `1,389/1,389` (matching baseline `D2:1389`).

### `M08` (`2,400` frames, `0..239900` pts)
- **Single-point Figure & Spatial (`pts=[1000, 1000]`, `D1–D6 + R0/R1/R3/R4/spatial`)**: Nominations `8/8`, Relation Routes `96/96`, Raw Measurements `36/36`, Spatial Domains `110/110`.
- **`D2_first` (`[600, 1500]`)**: Nominations `20/20`.
- **`D2_overlap` (`[1200, 2000]`)**: Nominations `18/18`.
- **`D2` + `D6` (`[600, 1500]`)**: Nominations `20/20`; standalone `D6`: `0/0`.
- **`R3` (`[600, 1500]`)**: Relation Routes `38/38`, Raw Measurements `38/38`.
- **`R4` (`[600, 1500]`, reusing `R3` tracks)**: Relation Routes `37/37`, Raw Measurements `38/38`.
- **`spatial` (`[600, 1500]`)**: Spatial Domains `1,032/1,032`.
- **Cross-30s-Window `evolution` (`E`, `[28500, 32500]`)**: Evolution Entries **`4/4`** (`missing=0, extra=0`).
- **`R0` Resumed (`[1200, 2000]`)**: Relation Routes `88/88`, Raw Measurements `11/11`.
- **`global_dimension` (`D2`, `[0, 239900]`)**: Nominations **`4,784/4,784`**.
- **Full Arm `B` Receipts on `M08`**: Full-source `D1–D6` Nominations `19,248/19,248`, Relation Routes `46,354/46,354`, Raw Measurements `23,816/23,816`, Spatial Domains `241,554/241,554` (`0` missing, `0` extra).

---

## 3. Derived Resampling, Dynamic Weights & AMR Parity

Both `B` and `C` achieved **100% exact equality** with frozen `A` on both `M02` and `M08` across:
- `resample_A`, `resample_B`, `resample_C`, `resample_D` across all 8 fields (`carrier_pts`, `selected_pts`, `positive_pts`, `unknown_pts`, `failed_pts`, `retained_pts`, `new_pts`, `carrier_weight`).
- `requirement_query(measure_weights=true)` PrediLoom dynamic `D2` weight matrix (`D2 -> D2`).
- `reference_sample` (`sequence`, `change_centers`), `relation_figure2` (`figure1.I`, `figure2`), `amr_scope` (`candidate_pts`), and `amr_refine` (`stops`, child count).
