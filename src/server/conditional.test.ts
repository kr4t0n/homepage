import { describe, expect, it } from 'vitest'
import { precondition, rangeHolds, type Validators } from './conditional'

const V: Validators = { etag: '"abc"', lastModified: 'Tue, 01 Dec 2026 09:00:00 GMT' }
const EARLIER = 'Tue, 01 Dec 2026 08:59:59 GMT'
const LATER = 'Tue, 01 Dec 2026 09:00:01 GMT'

const ask = (headers: Record<string, string>, v = V) => precondition((name) => headers[name], v)

/** As for a file that changed while it was hashed. */
const UNTAGGED: Validators = { ...V, etag: undefined }

describe('precondition', () => {
  it('answers as usual with no conditional field', () => {
    expect(ask({})).toBeUndefined()
  })

  it.each(['"abc"', 'W/"abc"', '"x", "abc"', '"a,b", W/"abc"', '*', ' * '])(
    'If-None-Match %s matches, weakly',
    (field) => expect(ask({ 'if-none-match': field })).toBe(304),
  )

  it.each(['"abd"', '"x", "y"', '"abc', 'abc', '"a,"abc"', ''])(
    'If-None-Match %s does not match',
    (field) => expect(ask({ 'if-none-match': field })).toBeUndefined(),
  )

  it.each([V.lastModified, LATER, EARLIER, 'yesterday'])(
    'never answers If-Modified-Since %s alone with 304',
    (field) => expect(ask({ 'if-modified-since': field })).toBeUndefined(),
  )

  it('ignores If-Modified-Since beside If-None-Match, which wins either way', () => {
    expect(ask({ 'if-none-match': '"old"', 'if-modified-since': LATER })).toBeUndefined()
    expect(ask({ 'if-none-match': '"abc"', 'if-modified-since': EARLIER })).toBe(304)
  })

  it('If-Match compares strongly, and fails with 412 before anything else', () => {
    expect(ask({ 'if-match': '"abc"' })).toBeUndefined()
    expect(ask({ 'if-match': '*' })).toBeUndefined()
    expect(ask({ 'if-match': 'W/"abc"' })).toBe(412)
    expect(ask({ 'if-match': '"old"', 'if-none-match': '"abc"' })).toBe(412)
    // If-Match decides alone: a failing If-Unmodified-Since beside it is ignored.
    expect(ask({ 'if-match': '"abc"', 'if-unmodified-since': EARLIER })).toBeUndefined()
  })

  it('If-Unmodified-Since fails with 412 once the file is newer', () => {
    expect(ask({ 'if-unmodified-since': EARLIER })).toBe(412)
    expect(ask({ 'if-unmodified-since': V.lastModified })).toBeUndefined()
    expect(ask({ 'if-unmodified-since': 'never' })).toBeUndefined()
  })

  it('matches no tag against a file that has none', () => {
    expect(ask({ 'if-match': '"abc"' }, UNTAGGED)).toBe(412)
    expect(ask({ 'if-none-match': '"abc"' }, UNTAGGED)).toBeUndefined()
    expect(ask({ 'if-unmodified-since': EARLIER }, UNTAGGED)).toBe(412)
    expect(ask({}, UNTAGGED)).toBeUndefined()
  })
})

describe('rangeHolds', () => {
  it.each([
    [undefined, true],
    ['"abc"', true],
    [' "abc" ', true],
    ['W/"abc"', false],
    ['"old"', false],
    ['"abc", "old"', false],
    ['*', false],
    [V.lastModified, true],
    [LATER, false],
    [EARLIER, false],
    ['Tuesday, 01-Dec-26 09:00:00 GMT', false],
  ])('If-Range %s: %s', (field, holds) => {
    expect(rangeHolds(field, V)).toBe(holds)
  })

  it('never holds for a weak tag of our own', () => {
    expect(rangeHolds('W/"abc"', { ...V, etag: 'W/"abc"' })).toBe(false)
  })

  it('holds without a tag only when nothing is asked', () => {
    expect(rangeHolds(undefined, UNTAGGED)).toBe(true)
    for (const field of ['"abc"', V.lastModified]) expect(rangeHolds(field, UNTAGGED)).toBe(false)
  })
})
