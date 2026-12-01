import { rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from 'node:zlib'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { precompress } from './precompress'
import { FIXTURE, writeFixture } from './site.fixture'
import { staticFiles } from './static'

let dir: string
let app: Hono

beforeAll(async () => {
  dir = writeFixture()
  await precompress(dir)
  // The build never writes one here; a copy someone left on the volume must
  // still not be served.
  writeFileSync(join(dir, 'media/track.json.br'), brotliCompressSync(FIXTURE['media/track.json']))
  app = new Hono().use('*', staticFiles(dir))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
  app.request(path, { method, headers })

const body = async (res: Response) => Buffer.from(await res.arrayBuffer())

const decode = async (res: Response) => {
  const raw = await body(res)
  const encoding = res.headers.get('content-encoding')
  return encoding === 'br' ? brotliDecompressSync(raw) : encoding === 'gzip' ? gunzipSync(raw) : raw
}

const varies = (res: Response) => /\baccept-encoding\b/i.test(res.headers.get('vary') ?? '')

const ENCODED: Record<string, string> = {
  '/': 'index.html',
  '/assets/index-abc.js': 'assets/index-abc.js',
  '/assets/index-abc.css': 'assets/index-abc.css',
  '/room.glb': 'room.glb',
  '/draco/draco_decoder.wasm': 'draco/draco_decoder.wasm',
  '/icon.svg': 'icon.svg',
  '/data.json': 'data.json',
}

describe('staticFiles', () => {
  it.each(Object.entries(ENCODED))('%s: each encoding decodes to the file', async (path, file) => {
    const plain = await get(path)
    for (const [accept, encoding, suffix] of [
      ['br', 'br', '.br'],
      ['gzip', 'gzip', '.gz'],
      ['gzip, deflate, br, zstd', 'br', '.br'],
    ]) {
      const res = await get(path, { 'accept-encoding': accept })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-encoding'), accept).toBe(encoding)
      expect(res.headers.get('content-type')).toBe(plain.headers.get('content-type'))
      expect(res.headers.get('content-length')).toBe(
        String(statSync(join(dir, file + suffix)).size),
      )
      expect(res.headers.get('last-modified')).toBe(plain.headers.get('last-modified'))
      expect(varies(res)).toBe(true)
      expect((await decode(res)).equals(FIXTURE[file]), accept).toBe(true)
    }
  })

  it.each(['', 'identity', 'gzip;q=0', 'br;q=1', 'compress'])(
    'answers Accept-Encoding "%s" with the file as it is',
    async (accept) => {
      const res = await get('/room.glb', accept ? { 'accept-encoding': accept } : {})
      expect(res.status).toBe(200)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(res.headers.get('content-type')).toBe('model/gltf-binary')
      expect(res.headers.get('content-length')).toBe(String(FIXTURE['room.glb'].length))
      expect(varies(res)).toBe(true)
      expect((await body(res)).equals(FIXTURE['room.glb'])).toBe(true)
    },
  )

  it('serves a range from the file itself, even to a client that accepts br', async () => {
    const size = FIXTURE['room.glb'].length
    const requests: Record<string, string>[] = [
      { range: 'bytes=0-11' },
      { range: 'bytes=0-11', 'accept-encoding': 'br, gzip' },
    ]
    for (const headers of requests) {
      const res = await get('/room.glb', headers)
      expect(res.status).toBe(206)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(res.headers.get('content-range')).toBe(`bytes 0-11/${size}`)
      expect(varies(res)).toBe(true)
      const bytes = await body(res)
      expect(bytes.equals(FIXTURE['room.glb'].subarray(0, 12))).toBe(true)
      expect(bytes.subarray(0, 4).toString()).toBe('glTF')
    }
  })

  it('answers HEAD with the encoded length', async () => {
    const res = await get('/room.glb', { 'accept-encoding': 'br' }, 'HEAD')
    expect(res.headers.get('content-encoding')).toBe('br')
    expect(res.headers.get('content-length')).toBe(String(statSync(join(dir, 'room.glb.br')).size))
  })

  it.each(['/media/track.json', '/%6Dedia/track.json'])(
    'never encodes media, even with a copy beside it: %s',
    async (path) => {
      const res = await get(path, { 'accept-encoding': 'br, gzip' })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(varies(res)).toBe(false)
      expect((await body(res)).equals(FIXTURE['media/track.json'])).toBe(true)
    },
  )

  it('still answers a media range with 206', async () => {
    const res = await get('/media/track.mp3', { range: 'bytes=0-2', 'accept-encoding': 'br' })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-encoding')).toBeNull()
    expect((await body(res)).toString()).toBe('ID3')
  })

  it.each(['/shot.png', '/shot.jpg', '/assets/font.woff2', '/tiny.js'])(
    'sends %s as it is, with no Vary, when it has no copy',
    async (path) => {
      const res = await get(path, { 'accept-encoding': 'br, gzip' })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-encoding')).toBeNull()
      expect(varies(res)).toBe(false)
      expect((await body(res)).equals(FIXTURE[path.slice(1)])).toBe(true)
    },
  )

  it('passes a missing file on to the next handler', async () => {
    const res = await get('/nope.glb', { 'accept-encoding': 'br' })
    expect(res.status).toBe(404)
    expect(res.headers.get('content-encoding')).toBeNull()
  })
})
