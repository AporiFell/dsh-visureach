# VisuReach-BM01 · CR-08 Performance Comparison Report (`M02` & `M08`)

- **Harness**: [bm01_cr08_sequence.mjs](file:///d:/agy/visureach-bm01/scripts/bm01_cr08_sequence.mjs) orchestrated sequentially on idle CPU by [run_cr08_bm01_benchmark.py](file:///d:/agy/visureach-bm01/scripts/run_cr08_bm01_benchmark.py) with Win32 Job Object kernel accounting (`CPU`, `PeakJobMemoryUsed`, `TotalProcesses`, `IoInfo`) and FFmpeg/FFprobe subprocess tracking.
- **Full Raw Dataset**: [D:\vbm01\cr08_benchmark\benchmark_and_parity.json](file:///D:/vbm01/cr08_benchmark/benchmark_and_parity.json)
- **Methodological Rule**: Differences between upfront precompute (`A`) and deferred/scoped execution (`B`/`C`) reflect **workloads actually executed vs deferred**, never claimed as an algorithmic speedup for identical work. When a caller explicitly invokes `video_open(analysis:"full")` at the end, `C` performs the full computation cleanly.

---

## 1. End-to-End Resource & Milestone Summary (`A` vs `B` vs `C`)

| Metric | `M02` (750f, 30s) · **A** | `M02` · **B** (`capability`) | `M02` · **C** (`scope`) | `M08` (2400f, 240s) · **A** | `M08` · **B** (`capability`) | `M08` · **C** (`scope`) |
|---|---:|---:|---:|---:|---:|---:|
| **`video_open` (ms)** | `91,815.35` | `1,526.11` | `1,640.61` | `324,868.92` | `1,883.08` | `1,901.21` |
| **First Original Frame Cumulative (ms)** | **`92,796.04`** | `1,725.76` | **`1,840.20`** | **`326,112.94`** | `2,052.18` | **`2,071.75`** |
| **Matched Sequence Before `explicit_full` (ms)** | `126,459.85` | `563,168.37` | `197,007.27` | `419,338.43` | `1,748,791.59` | **`156,556.93`** |
| **Final `explicit_full` Call (ms)** | `721.00` (cached) | `90,059.17` | `90,079.02` | `2,983.64` (cached) | `352,057.61` | `323,262.00` |
| **Full Sequence Total Incl. `explicit_full` (ms)** | `127,180.85` | `653,227.54` | `287,086.29` | `422,322.08` | `2,100,849.20` | `479,818.92` |
| **Job Total CPU Time (`User + Kernel`, s)** | `184.52` | `433.97` | `287.20` | `604.84` | `1,506.88` | `603.52` |
| **Peak Job Memory (`PeakJobMemoryUsed`, MiB)** | `1,714.77` | `2,029.68` | `1,818.84` | `4,180.80` | `3,645.85` | **`3,640.97`** |
| **OS Total Spawned Processes** | `100` | `149` | `148` | `98` | `168` | `154` |
| **FFmpeg `analysis_raster` Subprocesses** | `3` | `12` | `5` | `3` | `33` | `13` |
| **Cache Size on Disk at Sequence End (MiB)** | `101.40` | `1,519.54` | `366.65` | `634.87` | **`5,491.12`** | `1,167.68` |
| **Cache Files (`raw_raster_files`)** | `1,550` (`0`) | `41,172` (`7,500`) | `9,131` (`1,500`) | `4,856` (`0`) | `119,738` (`21,900`) | `12,728` (`3,000`) |
| **OS Write Transfer (`io_write_bytes`, GiB)** | `0.46` | `4.14` | `1.08` | `1.78` | `13.19` | `2.88` |

---

## 2. Stage-by-Stage Request Sequence Breakdown (ms)

| Sequence Stage | `M02/A` | `M02/B` | `M02/C` | `M08/A` | `M08/C` | Notes on Reuse & Workload |
|---|---:|---:|---:|---:|---:|---|
| `open` (`video_open`) | 91,805.57 | 1,518.32 | 1,632.13 | 324,860.01 | 1,893.79 | A precomputes all dims+relations+spatial; B/C bind clock only |
| `first_original` (`delivery_request` ×2) | 970.75 | 188.08 | 188.41 | 1,235.29 | 159.77 | First-frame wait drops **50.4x** (`M02`) and **157.4x** (`M08`) |
| `D2_first` (`range1`) | 2.29 | 11,219.83 | 10,710.75 | 1.81 | **3,959.51** | `M08/C` decodes only the first 30s window (`300/2400` frames) |
| `D2_overlap` (`range2`) | 2.86 | 21.82 | 489.27 | 1.50 | 513.16 | Reuses `D2` window cache (`dimension_windows_reused=1`) |
| `R3` (`local_relation`) | 23.02 | 94,077.63 | **2,573.37** | 86.88 | **2,096.51** | `B` runs R3 over all frames; `C` bounds strictly to `range1` |
| `R4` (`local_relation`, post-R3) | 15.88 | 100,257.11 | **1,169.08** | 53.24 | **1,025.31** | **Track reuse (`tracks_reused>0`)**: `C` is **85.8x** faster than `B` on `M02` |
| `spatial` (`local_measurement`) | 17.44 | 33,905.41 | 32,418.67 | 28.47 | 15,449.51 | Bounded spatial pairs (`C` skips all outside `range1`) |
| `figure` (`relation_figure2`) | 608.04 | 189,362.97 | 46,732.14 | 910.24 | 21,608.72 | `B` recomputes all D1–D6 + R0..spatial across entire video |
| `amr_scope` + overlap + `amr_refine` | 7,265.80 | 5,053.40 | 5,114.77 | 7,100.00 | 4,792.79 | Consistent across modes |
| `evolution` (`E`, cross-30s on `M08`) | 15.54 | 76,718.31 | 69,003.46 | 14.94 | 61,403.85 | `M08` spans `[28500, 32500]` ms across the `t=30.0s` window seam |
| `resample_A..D` + `reference` | 23,893.29 | 40,136.01 | 23,569.75 | 76,883.75 | 11,739.36 | `A`'s `resample_B` re-decoded full video (`73.3s` on `M08`) |
| `pl_measure` + `expand` + `cached` | 598.03 | 1,405.66 | 1,307.06 | 975.74 | 1,299.03 | PrediLoom empirical D2 matrix on scoped bounds |
| `global_dimension` (`D2` all frames) | 1,183.55 | 438.35 | 1,102.03 | 7,135.17 | 29,576.25 | `M02/C` hits already-decoded 30s window; `M08/C` decodes remaining 7 windows |
| `resumed` -> `resumed_cached` (`R0`) | — | 7,999.52 | **524.00** | — | **568.18** | Aborted cleanly (`120ms`); `C` reuses scoped window cache |
| `explicit_full` (`analysis:"full"`) | 714.88 | 90,053.04 | 90,071.55 | 2,976.92 | 323,255.72 | Full computation preserved verbatim as opt-in mode |

---

## 3. Architectural Conclusions From Windows Benchmark

1. **Why Arm `B` (`demandScope="capability"`) Cannot Scale**: Without scope bounds or cross-capability track reuse, running mixed capabilities on `M08` (`2,400` frames) triggered **`33`** FFmpeg `analysis_raster` runs, **`21,900`** raw raster files (**`5,491.12 MiB`** cache), and **`2,100.85 s`** (`35 min`) total time — **`4.38x`** slower and **`4.70x`** larger on disk than `M08/C`.
2. **Scope + Shared-Root Scaling (`C` vs `A`)**:
   - On long video **`M08` (`240s`)**, completing the entire matched 29-step request sequence (up through `resumed_cached`) took **`156.56 s`** in `C` vs **`419.34 s`** in upfront `A` (**`2.68x`** lower wall time) and **`540 MiB`** lower peak job memory (`3,728,352` vs `4,281,136 KiB`).
   - On short **`M02` (`30s`, single analysis window)**, when the stress sequence intentionally invokes every heavy capability (`D2`, `R3`, `R4`, `spatial`, `figure2`, `E`, `D6`, `D3`, `R0`), `C` reaches the first original image in **`1.84 s`** vs `92.80 s`, though calling every global/spatial operation plus an end-of-sequence `explicit_full` accumulates per-call bridge/cache overhead (`287.09 s` total vs `127.18 s` single-pass `A`). Real-world savings therefore depend directly on which capabilities and time ranges real agents actually request — quantified via offline Round 1 replay in [CR08_REQUEST_REPLAY_REPORT.md](file:///d:/agy/visureach-bm01/CR08_REQUEST_REPLAY_REPORT.md).
