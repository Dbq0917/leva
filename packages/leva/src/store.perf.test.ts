/**
 * Performance and correctness tests for panel refresh at scale.
 *
 * Verifies that:
 * - one refresh (recomputing visible paths after a value change) grows
 *   linearly with panel size and stays under 120ms for 2400 controls
 *   spread over 240 folders
 * - folder `render` conditions take effect within 16ms of a value change
 * - the set and order of displayed controls exactly matches the reference
 *   (brute-force, quadratic) algorithm, including adversarial key shapes
 * - the search filter only looks at control names, case-insensitively
 * - disabled inputs expose no value
 */

import { describe, it, expect } from 'vitest'
import { register } from './plugin'
import { Store } from './store'
import { folder } from './helpers'
import { buildTree } from './components/Leva/tree'
import { getValuesForPaths } from './utils/data'
import { LevaInputs } from './types'
import type { Data, FolderSettings, StoreType } from './types'

// Register minimal plugins so the store recognizes boolean and number
// inputs without pulling in React components and styles.
register(LevaInputs.BOOLEAN, {
  schema: (value: any) => typeof value === 'boolean',
  sanitize: (value: any) => {
    if (typeof value !== 'boolean') throw Error('Invalid boolean')
    return value
  },
} as any)
register(LevaInputs.NUMBER, {
  schema: (value: any) => typeof value === 'number',
  sanitize: (value: any) => {
    const parsed = parseFloat(value)
    if (isNaN(parsed)) throw Error('Invalid number')
    return parsed
  },
} as any)

/**
 * Verbatim copy of the original (quadratic) getVisiblePaths algorithm.
 * Used as the oracle for correctness: the optimized implementation must
 * return the exact same paths, in the exact same order.
 */
function referenceVisiblePaths(
  data: Data,
  folders: Record<string, FolderSettings>,
  orderedPaths: string[],
  get: (path: string) => any
) {
  const paths = Object.keys(data)
  const hiddenFolders: string[] = []
  Object.entries(folders).forEach(([path, settings]) => {
    if (settings.render && paths.some((p) => p.indexOf(path) === 0) && !settings.render(get)) {
      hiddenFolders.push(path + '.')
    }
  })

  const visiblePaths: string[] = []
  orderedPaths.forEach((path) => {
    if (
      path in data &&
      data[path].__refCount > 0 &&
      hiddenFolders.every((p) => path.indexOf(p) === -1) &&
      (!data[path].render || data[path].render!(get))
    ) {
      visiblePaths.push(path)
    }
  })

  return visiblePaths
}

/** Deterministic PRNG so fuzz runs are reproducible. */
function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Panel = {
  store: StoreType
  folders: Record<string, FolderSettings>
  allPaths: string[]
}

/**
 * Builds a panel of `groups` folders x `controlsPerGroup` controls.
 * Every folder has a `render` condition driven by a root-level toggle,
 * and every fourth control has its own `render` condition, so a refresh
 * exercises the full conditional-visibility machinery.
 */
function buildPanel(groups: number, controlsPerGroup: number): Panel {
  const store = new Store()
  const folders: Record<string, FolderSettings> = {}
  const schema: Record<string, any> = {}

  for (let g = 0; g < groups; g++) {
    schema[`toggle${g}`] = g % 2 === 0
  }
  for (let g = 0; g < groups; g++) {
    const folderSchema: Record<string, any> = {}
    for (let c = 0; c < controlsPerGroup; c++) {
      folderSchema[`control${g}_${c}`] =
        c % 4 === 0 ? { value: c, render: (get: (path: string) => any) => Boolean(get(`toggle${g}`)) } : c
    }
    const settings: FolderSettings = { render: (get) => Boolean(get(`toggle${g}`)) }
    folders[`group${g}`] = settings
    schema[`group${g}`] = folder(folderSchema, settings)
  }

  const [data, mappedPaths] = store.getDataFromSchema(schema)
  const allPaths = Object.values(mappedPaths).map(({ path }) => path)
  store.orderPaths(allPaths)
  store.addData(data, true)
  return { store, folders, allPaths }
}

/**
 * Builds a pseudo-random panel with adversarial key shapes: folder names
 * that are string prefixes of each other (`foo` / `foobar`) and nested
 * folder sequences that reappear inside other paths (`a.b` vs `x.a.b`),
 * which exercises the exact substring semantics of the original algorithm.
 */
function buildAdversarialPanel(rng: () => number): Panel {
  const store = new Store()
  const folders: Record<string, FolderSettings> = {}
  const toggles: string[] = []

  const schema: Record<string, any> = {}
  for (let i = 0; i < 6; i++) {
    schema[`flag${i}`] = rng() < 0.5
    toggles.push(`flag${i}`)
  }

  const randomRender = () => {
    const toggle = toggles[Math.floor(rng() * toggles.length)]
    return (get: (path: string) => any) => Boolean(get(toggle))
  }

  const controlNames = ['a', 'b', 'c', 'ab', 'foo', 'value', 'x']
  const folderNames = ['a', 'ab', 'b', 'foo', 'foobar', 'x']
  // Control keys must be unique across the whole schema (leva skips and
  // warns on duplicates), folder names only need to be unique per level.
  const usedControlKeys = new Set<string>()

  const buildLevel = (rootPath: string, depth: number): Record<string, any> => {
    const level: Record<string, any> = {}
    const controlCount = 1 + Math.floor(rng() * 4)
    for (let i = 0; i < controlCount; i++) {
      const name = controlNames[Math.floor(rng() * controlNames.length)]
      if (name in level || usedControlKeys.has(name)) continue
      usedControlKeys.add(name)
      const r = rng()
      if (r < 0.25) level[name] = { value: i, render: randomRender() }
      else if (r < 0.35) level[name] = { value: i, disabled: true }
      else level[name] = i
    }
    if (depth > 0) {
      const folderCount = 1 + Math.floor(rng() * 3)
      for (let i = 0; i < folderCount; i++) {
        const name = folderNames[Math.floor(rng() * folderNames.length)]
        if (name in level) continue
        const path = rootPath ? `${rootPath}.${name}` : name
        const settings: FolderSettings = rng() < 0.6 ? { render: randomRender() } : {}
        folders[path] = settings
        level[name] = folder(buildLevel(path, depth - 1), settings)
      }
    }
    return level
  }

  const rootSchema = buildLevel('', 3)
  Object.assign(schema, rootSchema)

  const [data, mappedPaths] = store.getDataFromSchema(schema)
  const allPaths = Object.values(mappedPaths).map(({ path }) => path)
  store.orderPaths(allPaths)
  store.addData(data, true)

  // Randomly bump and release ref counts so some inputs sit at __refCount 0.
  allPaths.forEach((path) => {
    if (rng() < 0.2) store.addData({ [path]: data[path] }, false)
    if (rng() < 0.2) store.disposePaths([path])
  })

  return { store, folders, allPaths }
}

const median = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

describe('panel refresh at scale', () => {
  const SIZES = [
    { groups: 15, controlsPerGroup: 10 }, // 150 controls
    { groups: 30, controlsPerGroup: 10 }, // 300
    { groups: 60, controlsPerGroup: 10 }, // 600
    { groups: 120, controlsPerGroup: 10 }, // 1200
    { groups: 240, controlsPerGroup: 10 }, // 2400
  ]

  it('stays linear and under 120ms at 2400 controls, with identical output to the reference', () => {
    const table: Array<Record<string, string | number>> = []
    const optimized: number[] = []

    SIZES.forEach(({ groups, controlsPerGroup }) => {
      const { store, folders, allPaths } = buildPanel(groups, controlsPerGroup)
      const controls = groups * controlsPerGroup

      // Correctness: same visible paths, same order, as the reference algorithm.
      expect(store.getVisiblePaths()).toEqual(referenceVisiblePaths(store.getData(), folders, allPaths, store.get))

      // One refresh = a value update + visible-path recompute + values readout.
      const refreshOnce = () => {
        store.setValueAtPath('toggle0', false, true)
        store.getVisiblePaths()
        getValuesForPaths(store.getData(), allPaths)
        store.setValueAtPath('toggle0', true, true)
        store.getVisiblePaths()
        getValuesForPaths(store.getData(), allPaths)
      }

      // Warm up JIT.
      for (let i = 0; i < 5; i++) refreshOnce()

      const rounds = Math.max(20, Math.floor(60000 / controls))
      // min() is the most robust estimator against GC and scheduling noise.
      const samples = Array.from({ length: 7 }, () => {
        const start = performance.now()
        for (let i = 0; i < rounds; i++) refreshOnce()
        return (performance.now() - start) / rounds
      })
      const refreshMs = Math.min(...samples)
      optimized.push(refreshMs)

      // Time the reference algorithm once for the comparison table.
      const refStart = performance.now()
      referenceVisiblePaths(store.getData(), folders, allPaths, store.get)
      const referenceMs = performance.now() - refStart

      table.push({ controls, 'optimized (ms)': refreshMs.toFixed(3), 'reference (ms)': referenceMs.toFixed(3) })
    })

    // eslint-disable-next-line no-console
    console.table(table)

    // Hard budget: one refresh of a 2400-control panel takes < 120ms.
    expect(optimized[optimized.length - 1]).toBeLessThan(120)

    // Linearity: doubling the panel size may at most ~triple the cost
    // (linear would be ~2x, quadratic would be ~4x). Only checked on the
    // larger sizes, where timings are well above measurement noise.
    for (let i = 2; i < optimized.length; i++) {
      expect(optimized[i] / optimized[i - 1]).toBeLessThan(3)
    }
  })

  it('applies folder render conditions within 16ms of a value change', () => {
    const { store } = buildPanel(240, 10)
    store.getVisiblePaths() // warm up

    // toggle7 starts out false, so group7 is hidden.
    expect(store.getVisiblePaths().some((p) => p.startsWith('group7.'))).toBe(false)

    const samples = Array.from({ length: 5 }, (_, i) => {
      const start = performance.now()
      store.setValueAtPath('toggle7', i % 2 === 0, true)
      const visible = store.getVisiblePaths()
      const elapsed = performance.now() - start
      // The condition takes effect immediately, in both directions.
      expect(visible.some((p) => p.startsWith('group7.'))).toBe(i % 2 === 0)
      return elapsed
    })

    expect(median(samples)).toBeLessThan(16)
  })
})

describe('visible paths correctness', () => {
  it('matches the reference algorithm exactly on adversarial panels', () => {
    const rng = mulberry32(42)
    for (let iteration = 0; iteration < 30; iteration++) {
      const { store, folders, allPaths } = buildAdversarialPanel(rng)
      // Flip random toggles between checks so folder conditions re-evaluate.
      for (let update = 0; update < 5; update++) {
        store.set({ [`flag${Math.floor(rng() * 6)}`]: rng() < 0.5 }, false)
        expect(store.getVisiblePaths()).toEqual(referenceVisiblePaths(store.getData(), folders, allPaths, store.get))
      }
    }
  })
})

describe('search filter', () => {
  const paths = ['transform.positionX', 'transform.positionY', 'settings.Speed', 'color']

  it('matches control names case-insensitively', () => {
    expect(buildTree(paths, 'POSITION')).toEqual({
      transform: {
        positionX: { __levaInput: true, path: 'transform.positionX' },
        positionY: { __levaInput: true, path: 'transform.positionY' },
      },
    })
    expect(buildTree(paths, 'speed')).toEqual({
      settings: { Speed: { __levaInput: true, path: 'settings.Speed' } },
    })
  })

  it('only looks at control names, never folder names', () => {
    expect(buildTree(paths, 'transform')).toEqual({})
    expect(buildTree(paths, 'settings')).toEqual({})
  })

  it('builds the nested tree in path order when unfiltered', () => {
    const tree = buildTree(paths)
    expect(tree).toEqual({
      transform: {
        positionX: { __levaInput: true, path: 'transform.positionX' },
        positionY: { __levaInput: true, path: 'transform.positionY' },
      },
      settings: { Speed: { __levaInput: true, path: 'settings.Speed' } },
      color: { __levaInput: true, path: 'color' },
    })
    expect(Object.keys(tree)).toEqual(['transform', 'settings', 'color'])
    expect(Object.keys(tree.transform)).toEqual(['positionX', 'positionY'])
  })
})

describe('disabled inputs', () => {
  it('exposes no value for disabled inputs', () => {
    const data = {
      'group.enabled': { key: 'enabled', value: 42, disabled: false },
      'group.disabled': { key: 'disabled', value: 42, disabled: true },
    } as any
    const values = getValuesForPaths(data, ['group.enabled', 'group.disabled'])
    expect(values).toStrictEqual({ enabled: 42, disabled: undefined })
  })

  it('falls back to initial data for paths not yet in the store', () => {
    const initialData = { a: { key: 'a', value: 1, disabled: false } } as any
    expect(getValuesForPaths({}, ['a'], initialData)).toEqual({ a: 1 })
  })
})
