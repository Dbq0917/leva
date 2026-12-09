import { beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_STEP_PRECISION_CACHE_SIZE,
  getDecimalPrecision,
  getStepPrecision,
  snapToStep,
  stepPrecisionCache,
} from './math'

describe('getDecimalPrecision', () => {
  it('reads decimal places from fixed and exponential numbers', () => {
    expect(getDecimalPrecision(0.1)).toBe(1)
    expect(getDecimalPrecision(0.25)).toBe(2)
    expect(getDecimalPrecision(0.001)).toBe(3)
    expect(getDecimalPrecision(1.1)).toBe(1)
    expect(getDecimalPrecision(-1.1)).toBe(1)
    expect(getDecimalPrecision(1e9)).toBe(0)
    expect(getDecimalPrecision(1e-7)).toBe(7)
    expect(getDecimalPrecision(1.23e-4)).toBe(6)
  })
})

describe('getStepPrecision cache', () => {
  beforeEach(() => {
    stepPrecisionCache.clear()
  })

  it('keeps at most 500 step entries with LRU eviction', () => {
    for (let index = 0; index <= MAX_STEP_PRECISION_CACHE_SIZE; index++) {
      getStepPrecision(index / 1000)
    }

    expect(stepPrecisionCache.size).toBe(MAX_STEP_PRECISION_CACHE_SIZE)
    expect(stepPrecisionCache.has(0)).toBe(false)
    expect(stepPrecisionCache.has(0.001)).toBe(true)
    expect(stepPrecisionCache.has(0.5)).toBe(true)
  })

  it('moves a reused step to the newest cache position', () => {
    getStepPrecision(0.1)
    for (let index = 1; index < MAX_STEP_PRECISION_CACHE_SIZE; index++) {
      getStepPrecision(index / 1000 + 0.01)
    }

    expect(stepPrecisionCache.size).toBe(MAX_STEP_PRECISION_CACHE_SIZE)
    expect(stepPrecisionCache.has(0.1)).toBe(true)

    getStepPrecision(0.1)
    getStepPrecision(9.999)

    expect(stepPrecisionCache.size).toBe(MAX_STEP_PRECISION_CACHE_SIZE)
    expect(stepPrecisionCache.has(0.1)).toBe(true)
    expect(stepPrecisionCache.has(0.011)).toBe(false)
  })
})

describe('snapToStep', () => {
  const gridCases = [
    { raw: 0.30000000000000004, step: 0.1, origin: 0, text: '0.3' },
    { raw: -0.30000000000000004, step: 0.1, origin: 0, text: '-0.3' },
    { raw: 1.4000000000000001, step: 0.1, origin: 1.1, text: '1.4' },
    { raw: -1.4000000000000001, step: 0.1, origin: -1.1, text: '-1.4' },
    { raw: 0.7500000000000001, step: 0.25, origin: 0, text: '0.75' },
    { raw: 1.3500000000000001, step: 0.25, origin: 1.1, text: '1.35' },
    { raw: -1.3500000000000001, step: 0.25, origin: -1.1, text: '-1.35' },
    { raw: 0.037000000000000005, step: 0.001, origin: 0, text: '0.037' },
    { raw: 0.0037000000000000004, step: 0.0001, origin: 0, text: '0.0037' },
    { raw: 0.0000030000000000000004, step: 0.000001, origin: 0, text: '0.000003' },
    { raw: 1000000000.3000002, step: 0.1, origin: 1e9, text: '1000000000.3' },
    { raw: -1000000000.3000002, step: 0.1, origin: -1e9, text: '-1000000000.3' },
    { raw: 1000000000.037, step: 0.001, origin: 1e9, text: '1000000000.037' },
    { raw: 2000000000, step: 1e9, origin: 1e9, text: '2000000000' },
  ]

  it.each(gridCases)('returns canonical $text for step $step from origin $origin', ({ raw, step, origin, text }) => {
    const result = snapToStep(raw, step, origin)

    expect(result).toBe(Number(text))
    expect(String(result)).toBe(text)
    expect(JSON.stringify(result)).toBe(text)
    expect(Object.is(result, -0)).toBe(false)
  })

  it('normalizes negative zero from a zero-origin grid', () => {
    expect(snapToStep(-0, 0.1, 0)).toBe(0)
    expect(Object.is(snapToStep(-0, 0.1, 0), -0)).toBe(false)
  })

  it('leaves invalid step values untouched', () => {
    expect(snapToStep(0.3, 0)).toBe(0.3)
    expect(snapToStep(Number.NaN, 0.1)).toBeNaN()
    expect(snapToStep(0.3, Number.POSITIVE_INFINITY)).toBe(0.3)
  })
})
