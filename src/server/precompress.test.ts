import { readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isEncodable, precompress } from './precompress'
import { FIXTURE, writeFixture } from './site.fixture'

const ENCODED = [
  'assets/index-abc.css',
  'assets/index-abc.js',
  'data.json',
  'draco/draco_decoder.wasm',
  'icon.svg',
  'index.html',
  'room.glb',
]

describe('precompress', () => {
  let dir: string
  beforeEach(() => {
    dir = writeFixture()
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes a brotli and a gzip copy of exactly the encodable files', async () => {
    const files = await precompress(dir)
    expect(files.filter((f) => f.br !== undefined).map((f) => f.file)).toEqual(ENCODED)
    expect(files.filter((f) => f.gzip !== undefined).map((f) => f.file)).toEqual(ENCODED)
    for (const file of Object.keys(FIXTURE).filter((f) => !ENCODED.includes(f))) {
      expect(() => statSync(join(dir, `${file}.br`)), file).toThrow()
      expect(() => statSync(join(dir, `${file}.gz`)), file).toThrow()
    }
  })

  it('writes copies that decode to the original bytes, modified when it was', async () => {
    const files = await precompress(dir)
    for (const file of ENCODED) {
      const original = readFileSync(join(dir, file))
      const br = readFileSync(join(dir, `${file}.br`))
      const gz = readFileSync(join(dir, `${file}.gz`))
      expect(brotliDecompressSync(br).equals(original), file).toBe(true)
      expect(gunzipSync(gz).equals(original), file).toBe(true)
      expect(files.find((f) => f.file === file)).toEqual({
        file,
        bytes: original.length,
        br: br.length,
        gzip: gz.length,
      })
      // As serveStatic sends it in Last-Modified.
      const modified = (name: string) => statSync(join(dir, name)).mtime.toUTCString()
      expect(modified(`${file}.br`)).toBe(modified(file))
      expect(modified(`${file}.gz`)).toBe(modified(file))
    }
  })

  it('skips a copy that would not be smaller', async () => {
    const files = await precompress(dir)
    expect(files.find((f) => f.file === 'tiny.js')).toEqual({ file: 'tiny.js', bytes: 1 })
  })
})

describe('isEncodable', () => {
  it('leaves out the media volume at the root only', () => {
    expect(isEncodable(join('media', 'track.json'))).toBe(false)
    expect(isEncodable(join('assets', 'media', 'a.js'))).toBe(true)
    expect(isEncodable('media.js')).toBe(true)
  })
})
