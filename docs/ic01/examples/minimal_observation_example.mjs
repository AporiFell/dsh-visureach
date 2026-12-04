/**
 * Minimal Reproducible Observation Example for VisuReach IC-01.
 *
 * Usage:
 *   node docs/ic01/examples/minimal_observation_example.mjs [out-dir] [python-exe]
 *
 * Runs the full autonomous observation loop on a generated synthetic test video
 * without calling any paid LLM or touching private datasets.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply as applyIc01 } from '../../../video_observer_offline060/ic01_plugin.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '../../..')
const [outArg, pythonArg] = process.argv.slice(2)
const out = outArg ? resolve(outArg) : join(tmpdir(), 'visureach-ic01-minimal-example')

function detectPython() {
  if (pythonArg) return pythonArg
  try {
    return execFileSync('py', ['-3', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim()
  } catch {
    return 'python3'
  }
}

const pythonPath = detectPython()
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })

// 1. Build a deterministic synthetic video (20 frames @ 10 fps) with moving texture.
const framesDir = join(out, 'frames')
const videoPath = join(out, 'minimal_example.mp4')
await mkdir(framesDir, { recursive: true })
execFileSync(pythonPath, [
  '-B', '-X', 'utf8', '-c',
  `
import cv2, numpy as np
from pathlib import Path
p = Path(${JSON.stringify(framesDir)})
for i in range(20):
    img = np.zeros((180, 320, 3), dtype=np.uint8)
    img[:, :] = (24 + (i % 4), 28, 34)
    cv2.rectangle(img, (20 + i * 8, 50), (68 + i * 8, 98), (30, 175, 240), -1)
    cv2.putText(img, f"f{i}", (22, 155), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (230, 230, 230), 2)
    cv2.imwrite(str(p / f"f_{i:03d}.png"), img)
`,
], { stdio: 'inherit' })
execFileSync('ffmpeg', [
  '-y', '-v', 'error', '-framerate', '10', '-i', join(framesDir, 'f_%03d.png'),
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-video_track_timescale', '1000', videoPath,
], { stdio: 'inherit' })

// 2. Host IC-01 in static mode (identical 37-tool surface as MCP stdio).
const tools = new Map()
const attachments = []
const ctx = {
  effect: (fn) => fn(),
  tools: { register: (t) => tools.set(t.name, t) },
  get(key) {
    if (key === 'llm') return { resolveModelInfo: async () => ({ inputModalities: ['image'] }) }
    if (key === 'attachments') {
      return {
        saveImage: async ({ data, mediaType }) => {
          const sha = createHash('sha256').update(data).digest('hex')
          attachments.push({ sha, mediaType, bytes: data.length })
          return {
            attachmentId: `sha256:${sha}`,
            mediaType,
            width: data.readUInt32BE(16),
            height: data.readUInt32BE(20),
            bytes: data.length,
          }
        },
      }
    }
  },
}
applyIc01(ctx, {
  cacheDir: join(out, 'cache'),
  pythonPath,
  processLocks: false,
  disclosureMode: 'static',
  evidenweftPath: resolve(REPO, '../EvidenWeft'),
  prediloomPath: resolve(REPO, '../PrediLoom'),
})
const exec = { agent: { id: 'minimal-example', session: { requestHeader: () => ({ config: { provider: 'engineering', model: 'engineering' } }) } } }
const call = (name, args = {}) => tools.get(name).execute(args, exec)

// 3. Full autonomous loop: open -> goal -> catalog -> initial PNG -> requirement -> A->B resample -> verify.
const opened = await call('video_open', { path: videoPath })
await call('observation_goal', { goal: 'Verify square displacement and confirm original frame integrity.' })
const catalog = await call('catalog_search', { page_size: 4 })
const firstPts = Number(catalog.frames.match(/pts=(\d+)/)[1])
assert.equal(attachments.length, 0, 'Metadata tools must deliver zero automatic attachments')

const firstOriginal = await call('delivery_request', { pts: [firstPts], reason: 'Inspect initial frame at native resolution.' })
assert.equal(attachments.length, 1)

const req = await call('requirement_query', {
  questions: [{ terms: ['D2', 'R3'], operator: 'any', answer: 'yes' }],
  excluded: ['dacf'],
  weights_for: ['D2', 'D3'],
  mode: 'progressive',
})
const expanded = await call('requirement_expand', {
  handle: req.compatible[0].details,
  questions: [{ terms: ['D2', 'R3'], operator: 'any', answer: 'yes' }],
  excluded: ['dacf'],
  weights_for: ['D2', 'D3'],
  include_evidence: true,
})

const views = await call('evidence_views', { view: 'all' })
const resample = await call('context_resample', {
  source_dimension: 'D2',
  target_dimension: 'D3',
  max_gap_s: 0.25,
  previous_result: { step: 'A', pts: firstPts },
})
const amr = await call('amr_scope', { bounds_pts: [firstPts, firstPts + 1500], roi: [20, 40, 140, 80], level: 'nested', include_dacf_advisory: true })
assert.equal(attachments.length, 1, 'Views/requirements/resampling/AMR must add zero attachments')

const laterFrames = await call('source_resample', { start: 0.5, end: 1.5, count: 2, reason: 'Inspect mid/late original frames.' })
assert.equal(attachments.length, 3)

const evList = await call('evidence_list', {})
const evIds = evList.rows.split('\n').map((l) => l.split(' | ')[0].trim()).filter(Boolean)
const record = await call('observation_record', {
  action: 'create',
  kind: 'direct',
  content: 'Moving rectangle shifts rightward across native frames.',
  evidence_ids: evIds,
  claim_scope: 'visual',
  reason: 'Minimal reproducible example observation.',
})
const verified = await call('claim_verify', { revision_id: record.revision_id })
assert.equal(verified.source_integrity, 'verified')

const result = {
  passed: true,
  source_sha256: opened.video_sha256,
  time_base: opened.time_base,
  tools_registered: tools.size,
  requirement_compatible_count: req.compatible.length,
  expanded_capability: expanded.option.id,
  views_endpoint_routes: views.views.combined.endpoint_routes,
  resample_fallback_available: resample.fallback_available,
  amr_dacf_status: amr.dacf_advisory.status,
  explicit_attachments: attachments.length,
  claim_source_integrity: verified.source_integrity,
}
await writeFile(join(out, 'example_result.json'), JSON.stringify(result, null, 2))
console.log(JSON.stringify(result, null, 2))
