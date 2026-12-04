import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') ?? {}

function applyJournalStep(step, map) {
  if (step.type === 'register_scope') {
    const parent = map.get(step.parent)
    if (!parent || !step.node || step.node.parent_id !== parent.id) return
    if (!map.has(step.node.id)) {
      map.set(step.node.id, structuredClone(step.node))
      parent.children.push(step.node.id)
    }
    return
  }
  const parent = map.get(step.parent)
  if (!parent || !Array.isArray(step.children)) return
  if (step.children.some((n) => n.parent_id !== parent.id || map.has(n.id))) {
    throw new Error('AMR journal has invalid lineage.')
  }
  for (const child of step.children) {
    if (child.refinement_record) child.refinement_record.version = step.version ?? child.refinement_record.version
    map.set(child.id, child)
    parent.children.push(child.id)
  }
  parent.calculation_refs = [...new Set([...(parent.calculation_refs ?? []), ...(step.refs ?? [])])]
  parent.scoped_calculations = [...(parent.scoped_calculations ?? []), ...(step.scoped_calculations ?? [])]
}

export function treeJournal(file, options = {}) {
  if (!DatabaseSync || options.disableSqlite) {
    return {
      persistent: false,
      fallback: DatabaseSync ? 'sqlite_disabled' : 'sqlite_unavailable',
      restore() {
        return 0
      },
      add() {
        return null
      },
    }
  }
  try {
    mkdirSync(dirname(file), { recursive: true })
    const use = (fn) => {
      const db = new DatabaseSync(file)
      try {
        db.exec(
          'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; '
          + 'CREATE TABLE IF NOT EXISTS records(scope TEXT, source TEXT, plan TEXT, version INTEGER, record TEXT, '
          + 'PRIMARY KEY(scope,source,plan,version));',
        )
        return fn(db)
      } finally {
        db.close()
      }
    }
    use(() => undefined)
    return {
      persistent: true,
      fallback: null,
      restore(scope, source, plan, map) {
        return use((db) => {
          let latest = 0
          const rows = db
            .prepare('SELECT version,record FROM records WHERE scope=? AND source=? AND plan=? ORDER BY version')
            .all(scope, source, plan)
          for (const r of rows) {
            if (r.version !== latest + 1) throw new Error('AMR journal has a revision gap.')
            const step = JSON.parse(r.record)
            applyJournalStep({ ...step, version: r.version }, map)
            latest = r.version
          }
          return latest
        })
      },
      add(scope, source, plan, record) {
        return use((db) => {
          db.exec('BEGIN IMMEDIATE')
          try {
            const row = db
              .prepare('SELECT coalesce(max(version),0) AS latest FROM records WHERE scope=? AND source=? AND plan=?')
              .get(scope, source, plan)
            const version = row.latest + 1
            db.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(scope, source, plan, version, JSON.stringify(record))
            db.exec('COMMIT')
            return version
          } catch (error) {
            db.exec('ROLLBACK')
            throw error
          }
        })
      },
    }
  } catch (error) {
    return {
      persistent: false,
      fallback: `sqlite_error:${error.message}`,
      restore() {
        return 0
      },
      add() {
        return null
      },
    }
  }
}
