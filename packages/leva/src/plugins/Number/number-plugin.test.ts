import { describe, expect, it, vi } from 'vitest'
import { dequal } from 'dequal/lite'
import { shallow } from 'zustand/shallow'
import { register } from '../../plugin'
import { updateInput } from '../../utils/input'
import { Store } from '../../store'
import { normalize as normalizeInterval, sanitize as sanitizeInterval } from '../Interval/interval-plugin'
import { format, normalize, sanitize, sanitizeStep, schema } from './number-plugin'

register(
  'NUMBER' as any,
  {
    schema,
    normalize,
    sanitize,
    format,
  } as any
)

const gridValue = (initialValue: number, step: number, index: number) => initialValue + index * step

describe('Number step normalization', () => {
  it('uses one canonical algorithm for the Number slider', () => {
    const settings = normalize({ value: 0, min: 0, max: 1, step: 0.1 } as any).settings
    const raw = gridValue(0, 0.1, 3)
    const result = sanitizeStep(raw, settings)

    expect(raw).toBe(0.30000000000000004)
    expect(result).toBe(0.3)
    expect(String(result)).toBe('0.3')
    expect(JSON.stringify(result)).toBe('0.3')
  })

  it('supports fractional steps, shifted origins, negatives and large values', () => {
    const cases = [
      { origin: 0, step: 0.25, index: 3, text: '0.75' },
      { origin: 0, step: 0.001, index: 37, text: '0.037' },
      { origin: 1.1, step: 0.1, index: 3, text: '1.4' },
      { origin: -1.1, step: 0.1, index: 3, text: '-0.8' },
      { origin: -1.1, step: 0.25, index: -1, text: '-1.35' },
      { origin: 1e9, step: 0.1, index: 3, text: '1000000000.3' },
      { origin: 1e9, step: 1e9, index: 1, text: '2000000000' },
    ]

    for (const testCase of cases) {
      const settings = normalize({
        value: testCase.origin,
        min: Number.NEGATIVE_INFINITY,
        max: Number.POSITIVE_INFINITY,
        step: testCase.step,
      } as any).settings
      const result = sanitizeStep(gridValue(testCase.origin, testCase.step, testCase.index), settings)

      expect(String(result)).toBe(testCase.text)
      expect(Object.is(result, -0)).toBe(false)
    }
  })

  it('keeps enough display precision for millesimal steps', () => {
    const settings = normalize({ value: 0, min: 0, max: 1, step: 0.001 } as any).settings
    const value = sanitizeStep(gridValue(0, 0.001, 37), settings)

    expect(settings.step).toBe(0.001)
    expect(settings.pad).toBe(3)
    expect(value).toBe(0.037)
    expect(format(value, settings)).toBe('0.037')
  })

  it('preserves configured and parsed suffixes', () => {
    const configured = normalize({ value: 5, min: 0, max: 10, step: 1, suffix: 'px' } as any)
    expect(configured.settings.suffix).toBe('px')
    expect(configured.value).toBe(5)
    expect(format(5, configured.settings)).toBe('5px')

    const parsed = normalize({ value: '10px' } as any)
    expect(parsed.settings.suffix).toBe('px')
    expect(parsed.value).toBe('10px')
    expect(format(10, parsed.settings)).toBe('10px')
  })

  it('falls back to a configured suffix when a numeric string has an empty parsed suffix', () => {
    const normalized = normalize({ value: '10', min: 0, max: 100, step: 1, suffix: 'px' } as any)

    expect(normalized.value).toBe(10)
    expect(normalized.settings.suffix).toBe('px')
    expect(format(normalized.value, normalized.settings)).toBe('10px')
    expect(sanitize('10', normalized.settings)).toBe('10px')
  })

  it('does not snap manually entered off-grid values in sanitize', () => {
    const settings = normalize({ value: 0, min: 0, max: 10, step: 0.25 } as any).settings

    expect(sanitize('3.7', settings)).toBe(3.7)
    expect(sanitize(3.7, settings)).toBe(3.7)
  })

  it('compares a dragged grid value with the same manually entered value as unchanged', () => {
    const settings = normalize({ value: 0, min: 0, max: 1, step: 0.1 } as any).settings
    const manualValue = sanitize('0.3', settings)
    const draggedValue = sanitizeStep(gridValue(0, 0.1, 3), settings)

    expect(manualValue).toBe(0.3)
    expect(draggedValue).toBe(manualValue)
    expect(dequal(draggedValue, manualValue)).toBe(true)
  })

  it('uses the same sanitizeStep algorithm for both Interval endpoints', () => {
    const interval = normalizeInterval({ value: [0, 0], min: -5, max: 5 } as any)

    expect(interval.settings.min.step).toBe(0.1)
    expect(interval.settings.max.step).toBe(0.1)

    const minEndpoint = sanitizeStep(-0.30000000000000004, interval.settings.min)
    const maxEndpoint = sanitizeStep(0.30000000000000004, interval.settings.max)

    expect(minEndpoint).toBe(-0.3)
    expect(String(minEndpoint)).toBe('-0.3')
    expect(maxEndpoint).toBe(0.3)
    expect(String(maxEndpoint)).toBe('0.3')

    const intervalValue = normalizeInterval({ value: [0.3, 0.7], min: -5, max: 5 } as any)
    const draggedMin = sanitizeStep(0.30000000000000004, intervalValue.settings.min)
    const sanitizedInterval = sanitizeInterval({ min: draggedMin } as any, intervalValue.settings, intervalValue.value)

    expect(dequal(sanitizedInterval, intervalValue.value)).toBe(true)
  })

  it('keeps the previous stored value when a canonical drag equals the manual value', () => {
    const settings = normalize({ value: 0, min: 0, max: 1, step: 0.1 } as any).settings
    const manualValue = sanitize('0.3', settings)
    const draggedValue = sanitizeStep(0.30000000000000004, settings)
    const input = {
      type: 'NUMBER',
      value: manualValue,
      settings,
    } as any

    updateInput(input, draggedValue, 'foo', {} as any, true)

    expect(input.value).toBe(manualValue)
  })

  it('goes through the real store and selector equality for an unchanged canonical drag', () => {
    const store = new Store() as any
    const settings = normalize({ value: 0, min: 0, max: 1, step: 0.1 } as any).settings
    const path = 'number.value'

    store.addData(
      {
        [path]: {
          type: 'NUMBER',
          value: 0.3,
          settings,
          __refCount: 1,
        },
      },
      true
    )

    const listener = vi.fn()
    const unsubscribe = store.useStore.subscribe(
      (state: any) => {
        const input = state.data[path]
        return input ? { value: input.value, settings: input.settings } : null
      },
      listener,
      { equalityFn: shallow }
    )

    store.setValueAtPath(path, sanitizeStep(0.30000000000000004, settings), true)

    expect(store.get(path)).toBe(0.3)
    expect(store.getData()[path].value).toBe(0.3)
    expect(listener).not.toHaveBeenCalled()

    unsubscribe()
  })

  it('keeps an off-grid manual value through the real store', () => {
    const store = new Store() as any
    const settings = normalize({ value: 0, min: 0, max: 10, step: 0.25 } as any).settings
    const path = 'number.offGrid'

    store.addData(
      {
        [path]: {
          type: 'NUMBER',
          value: 0,
          settings,
          __refCount: 1,
        },
      },
      true
    )

    store.setValueAtPath(path, '3.7', true)

    expect(store.get(path)).toBe(3.7)
  })
})
