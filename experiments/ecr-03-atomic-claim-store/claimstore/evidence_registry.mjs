/**
 * Evidence registry adapter for the ECR-03 claim store.
 *
 * The claim store must reject references to images that were never delivered in
 * this session, and must not accept a time localisation that contradicts the
 * frozen source PTS of the cited frame. Both checks need the actual provenance
 * the product already writes, so this module reads the product's own delivery
 * journal read-only.
 *
 * It is an adapter, not an algorithm: no frame is decoded, no image is re-sampled,
 * no measurement is recomputed. It only maps evidence ids to the provenance rows
 * the product recorded when it delivered them.
 *
 * Fail-closed rule: when no journal can be found, `available` is false and the
 * claim tool refuses to accept evidence references instead of trusting them.
 */

import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

const PTS_RE = /^\d+$/

export class EvidenceRegistry {
  constructor({ journalRoot, sessionKey, sourceVideoSha256 = null, fs = null }) {
    this.journalRoot = journalRoot
    this.sessionKey = sessionKey == null ? null : String(sessionKey)
    this.sourceVideoSha256 = sourceVideoSha256
    this.fs = fs
    this.originals = new Map()
    this.derived = new Map()
    this.packs = new Map()
    this.loadedFrom = null
    this.loadError = null
    this.available = false
    this._signature = null
    this._videoSha256 = null
    this.eventCounts = {}
  }

  async #listDir(dir) {
    if (this.fs && this.fs.readdir) return this.fs.readdir(dir)
    return readdir(dir)
  }

  async #readFile(file) {
    if (this.fs && this.fs.readFile) return this.fs.readFile(file, 'utf8')
    return readFile(file, 'utf8')
  }

  async #statFile(file) {
    if (this.fs && this.fs.stat) return this.fs.stat(file)
    return stat(file)
  }

  /** Resolve and re-read the journal if it changed since the last call. */
  async refresh() {
    const file = await this.#resolveJournal()
    if (!file) {
      this.loadError = this.loadError || 'no delivery journal found for this session'
      return this.describe()
    }
    this.loadedFrom = file
    let info = null
    try {
      info = await this.#statFile(file)
    } catch (err) {
      this.loadError = `journal stat failed: ${err?.message || err}`
      return this.describe()
    }
    const signature = `${info.size}:${info.mtimeMs}`
    if (signature === this._signature) return this.describe()
    let text
    try {
      text = await this.#readFile(file)
    } catch (err) {
      this.loadError = `journal read failed: ${err?.message || err}`
      return this.describe()
    }
    this.#parse(text)
    this._signature = signature
    if (this.sourceVideoSha256 && this._videoSha256 && this._videoSha256 !== this.sourceVideoSha256) {
      this.loadError = `journal video sha256 ${this._videoSha256} does not match frozen source ${this.sourceVideoSha256}`
    }
    return this.describe()
  }

  async #resolveJournal() {
    const root = this.journalRoot
    if (!root) return null
    let names
    try {
      names = await this.#listDir(root)
    } catch (err) {
      this.loadError = `journal directory unreadable: ${err?.message || err}`
      return null
    }
    const journals = names.filter((n) => n.endsWith('.jsonl'))
    if (!journals.length) return null
    if (this.sessionKey) {
      const exact = journals.find((n) => n === `${this.sessionKey}.jsonl`)
      if (exact) return join(root, exact)
      const loose = journals.find((n) => n.includes(this.sessionKey))
      if (loose) return join(root, loose)
    }
    // One observation process holds one session, so a single journal is unambiguous.
    if (journals.length === 1) return join(root, journals[0])
    this.loadError = `ambiguous journal set (${journals.length} files) and no session match for ${this.sessionKey}`
    return null
  }

  #parse(text) {
    this.originals.clear()
    this.derived.clear()
    this.packs.clear()
    this.eventCounts = {}
    for (const line of text.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let event
      try {
        event = JSON.parse(trimmed)
      } catch {
        continue
      }
      const kind = event.event || 'unknown'
      this.eventCounts[kind] = (this.eventCounts[kind] || 0) + 1
      if (event.video_sha256) this._videoSha256 = event.video_sha256
      for (const frame of event.frames || []) {
        if (!frame?.evidence_id) continue
        this.originals.set(frame.evidence_id, {
          evidence_id: frame.evidence_id,
          pts: PTS_RE.test(String(frame.pts)) ? Number(frame.pts) : Number(frame.pts),
          seconds: frame.seconds,
          time_base: frame.time_base || '1/1000',
          png_sha256: frame.png_sha256 || null,
          source_frame: frame.source_frame ?? null,
          video_sha256: event.video_sha256 || null,
          delivered_by: kind,
          frame_id: frame.frame_id || null,
        })
      }
      if (event.event === 'derived_image' && event.derived_id) {
        this.derived.set(event.derived_id, {
          derived_id: event.derived_id,
          kind: 'derived_image',
          parent_evidence_id: event.parent_evidence_id || null,
          parent_png_sha256: event.parent_png_sha256 || null,
          pts: Number(event.pts),
          time_base: event.time_base || '1/1000',
          source_frame: event.source_frame ?? null,
          native_xywh: event.native_xywh || null,
          scale: event.scale ?? null,
          presentation: event.presentation || null,
        })
      }
      if (event.event === 'derived_view_pack' && event.pack_id) {
        const tiles = Array.isArray(event.tiles) ? event.tiles : []
        const parents = []
        for (const tile of tiles) {
          if (!tile?.derived_id) continue
          this.derived.set(tile.derived_id, {
            derived_id: tile.derived_id,
            kind: 'derived_view_pack_tile',
            parent_evidence_id: tile.parent_evidence_id || null,
            parent_png_sha256: null,
            pts: Number(tile.pts),
            time_base: tile.time_base || '1/1000',
            source_frame: tile.source_frame ?? null,
            native_xywh: tile.native_xywh || null,
            scale: tile.scale ?? event.scale ?? null,
            presentation: 'composite_panel_tile',
            pack_id: event.pack_id,
          })
          if (tile.parent_evidence_id) parents.push(tile.parent_evidence_id)
        }
        this.packs.set(event.pack_id, {
          pack_id: event.pack_id,
          parent_evidence_ids: [...new Set(parents)],
          tile_count: tiles.length,
        })
        this.derived.set(event.pack_id, {
          derived_id: event.pack_id,
          kind: 'derived_view_pack',
          parent_evidence_id: parents[0] || null,
          parents,
          pts: tiles.length ? Number(tiles[0].pts) : null,
          time_base: '1/1000',
          source_frame: null,
          native_xywh: null,
          scale: event.scale ?? null,
          presentation: event.mode || 'composite',
        })
      }
    }
    this.available = this.originals.size > 0 || this.derived.size > 0
    if (!this.available) this.loadError = this.loadError || 'journal parsed but contains no delivered evidence'
  }

  has(id) {
    return this.originals.has(String(id))
  }

  get(id) {
    return this.originals.get(String(id)) || null
  }

  hasDerived(id) {
    return this.derived.has(String(id))
  }

  originOf(id) {
    return this.derived.get(String(id)) || null
  }

  /** Resolve a mixed list of original/derived ids to their original parents. */
  resolveOriginalParents(ids) {
    const parents = new Set()
    for (const id of ids || []) {
      const key = String(id)
      const original = this.originals.get(key)
      if (original) {
        parents.add(key)
        continue
      }
      const derived = this.derived.get(key)
      if (!derived) continue
      if (derived.parent_evidence_id) parents.add(derived.parent_evidence_id)
      for (const parent of derived.parents || []) parents.add(parent)
    }
    return [...parents]
  }

  describe() {
    return {
      available: this.available,
      journal_loaded: Boolean(this.loadedFrom),
      journal_file: this.loadedFrom ? String(this.loadedFrom).split(/[\\/]/).pop() : null,
      originals: this.originals.size,
      derived: this.derived.size,
      view_packs: this.packs.size,
      video_sha256: this._videoSha256,
      event_counts: this.eventCounts,
      error: this.loadError,
    }
  }
}
