import { hash } from 'node:crypto'
import fs, {
  appendFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync, gunzipSync } from 'node:zlib'
import { Hono } from 'hono'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { precompress } from './precompress'
import { FIXTURE, writeFixture } from './site.fixture'
import { staticFiles } from './static'

/**
 * Every SHA-256 the server starts, so a test can count the files it reads whole,
 * and what to do as it starts one, so a test can change a file while it is read.
 */
const hashing = vi.hoisted(() => ({ started: 0, meanwhile: () => {} }))
vi.mock('node:crypto', async (importOriginal) => {
  const crypto = await importOriginal<typeof import('node:crypto')>()
  return {
    ...crypto,
    createHash: (...args: Parameters<typeof crypto.createHash>) => {
      hashing.started++
      hashing.meanwhile()
      return crypto.createHash(...args)
    },
  }
})

let dir: string
let app: Hono

/** As serve.ts does, so a test can see what a 304 keeps of the answer. */
const CACHE = 'public, max-age=60'
const site = (root: string) =>
  new Hono()
    .use('*', async (c, next) => {
      c.header('cache-control', CACHE)
      await next()
    })
    .use('*', staticFiles(root))

beforeAll(async () => {
  dir = writeFixture()
  await precompress(dir)
  // The build never writes one here; a copy someone left on the volume must
  // still not be served.
  writeFileSync(join(dir, 'media/track.json.br'), brotliCompressSync(FIXTURE['media/track.json']))
  app = site(dir)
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

const sha = (bytes: Buffer) => `"${hash('sha256', bytes, 'base64url')}"`

const ENCODINGS = [
  ['identity', {}],
  ['br', { 'accept-encoding': 'br' }],
  ['gzip', { 'accept-encoding': 'gzip' }],
] as const

/** The answer's tag, after reading its body so the file is not left open. */
const tagged = async (path: string, headers: Record<string, string> = {}) => {
  const res = await get(path, headers)
  expect(res.status, path).toBe(200)
  const bytes = await body(res)
  const etag = res.headers.get('etag')
  expect(etag, path).toBe(sha(bytes))
  return { res, bytes, etag: etag as string }
}

describe('conditional requests', () => {
  it.each(Object.keys(ENCODED))(
    '%s: a repeat with the tag gets 304 and no body, in each encoding',
    async (path) => {
      const tags = new Set<string>()
      for (const [name, headers] of ENCODINGS) {
        const { res, etag } = await tagged(path, headers)
        expect(res.headers.get('content-encoding') ?? 'identity').toBe(name)
        tags.add(etag)
        for (const method of ['GET', 'HEAD']) {
          const again = await get(path, { ...headers, 'if-none-match': etag }, method)
          expect(again.status, `${name} ${method}`).toBe(304)
          expect(again.headers.get('etag')).toBe(etag)
          expect(again.headers.get('cache-control')).toBe(CACHE)
          expect(varies(again)).toBe(true)
          for (const field of ['content-encoding', 'content-length', 'last-modified']) {
            expect(again.headers.get(field), field).toBeNull()
          }
          expect((await body(again)).length).toBe(0)
        }
      }
      // A strong tag is never shared by two encodings (RFC 9110 §8.8.1).
      expect(tags.size).toBe(3)
    },
  )

  it("answers another encoding's tag with that encoding in full", async () => {
    const { etag } = await tagged('/room.glb', { 'accept-encoding': 'br' })
    const res = await get('/room.glb', { 'accept-encoding': 'gzip', 'if-none-match': etag })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-encoding')).toBe('gzip')
    expect((await decode(res)).equals(FIXTURE['room.glb'])).toBe(true)
  })

  it.each(['/media/track.json', '/shot.png', '/tiny.js'])(
    'tags %s, which has no copy, and answers its tag with 304',
    async (path) => {
      const { etag } = await tagged(path, { 'accept-encoding': 'br, gzip' })
      const again = await get(path, { 'accept-encoding': 'br, gzip', 'if-none-match': etag })
      expect(again.status).toBe(304)
      expect(varies(again)).toBe(false)
    },
  )

  it('answers If-Modified-Since alone in full, and by the tag beside If-None-Match', async () => {
    const { res, etag } = await tagged('/room.glb')
    const since = res.headers.get('last-modified') as string
    const alone = await get('/room.glb', { 'if-modified-since': since })
    expect(alone.status).toBe(200)
    expect((await body(alone)).equals(FIXTURE['room.glb'])).toBe(true)
    const tag = await get('/room.glb', { 'if-modified-since': since, 'if-none-match': etag })
    expect(tag.status).toBe(304)
    const both = await get('/room.glb', { 'if-modified-since': since, 'if-none-match': '"old"' })
    expect(both.status).toBe(200)
    expect((await body(both)).equals(FIXTURE['room.glb'])).toBe(true)
  })

  it('fails If-Match with 412 and sends nothing', async () => {
    const res = await get('/room.glb', { 'if-match': '"old"' })
    expect(res.status).toBe(412)
    expect((await body(res)).length).toBe(0)
  })

  it('answers a matching tag with 304 even on a range request', async () => {
    const { etag } = await tagged('/room.glb')
    const res = await get('/room.glb', { range: 'bytes=0-11', 'if-none-match': etag })
    expect(res.status).toBe(304)
  })

  it('honours a range when If-Range holds, and sends the whole file when it does not', async () => {
    const { res: plain, etag } = await tagged('/room.glb')
    const { etag: brTag } = await tagged('/room.glb', { 'accept-encoding': 'br' })
    const lastModified = plain.headers.get('last-modified') as string
    const size = FIXTURE['room.glb'].length
    for (const ifRange of [etag, lastModified]) {
      const res = await get('/room.glb', { range: 'bytes=0-11', 'if-range': ifRange })
      expect(res.status, ifRange).toBe(206)
      expect(res.headers.get('etag')).toBe(etag)
      expect((await body(res)).equals(FIXTURE['room.glb'].subarray(0, 12))).toBe(true)
    }
    const stale = ['"old"', brTag, `W/${etag}`, 'Thu, 01 Jan 1970 00:00:00 GMT']
    for (const ifRange of stale) {
      for (const range of ['bytes=0-11', `bytes=${size}-`]) {
        const res = await get('/room.glb', { range, 'if-range': ifRange, 'accept-encoding': 'br' })
        expect(res.status, `${ifRange} ${range}`).toBe(200)
        expect(res.headers.get('content-range')).toBeNull()
        expect(res.headers.get('content-encoding')).toBeNull()
        expect(res.headers.get('content-length')).toBe(String(size))
        expect(res.headers.get('etag')).toBe(etag)
        expect(varies(res)).toBe(true)
        expect((await body(res)).equals(FIXTURE['room.glb'])).toBe(true)
      }
    }
  })

  it('keeps a missing file a 404 whatever the client holds', async () => {
    const held: Record<string, string>[] = [{ 'if-none-match': '*' }, { 'if-match': '"old"' }]
    for (const headers of held) {
      expect((await get('/nope.glb', headers)).status).toBe(404)
    }
  })
})

describe('entity tags across changes', () => {
  let root: string
  let fresh: Hono
  const at = (path: string, headers: Record<string, string> = {}) =>
    fresh.request(path, { headers })
  const tagOf = async (path: string, headers: Record<string, string> = {}) => {
    const res = await at(path, headers)
    await body(res)
    return res.headers.get('etag') as string
  }
  /** Replaced by a new file, its mtime set as given, as `cp -p` or `rsync -a` keep it. */
  const replace = (file: string, data: Buffer, mtime?: Date) => {
    const path = join(root, file)
    writeFileSync(`${path}.new`, data)
    if (mtime) utimesSync(`${path}.new`, mtime, mtime)
    renameSync(`${path}.new`, path)
  }

  beforeEach(async () => {
    root = writeFixture()
    await precompress(root)
    fresh = site(root)
  })
  afterEach(() => {
    hashing.meanwhile = () => {}
    rmSync(root, { recursive: true, force: true })
  })

  it('answers a changed file with 200 and its new bytes, in each encoding', async () => {
    const before = await Promise.all(ENCODINGS.map(([, h]) => tagOf('/room.glb', h)))
    const changed = Buffer.concat([FIXTURE['room.glb'], Buffer.from('changed\n')])
    replace('room.glb', changed)
    await precompress(root)
    for (const [i, [name, headers]] of ENCODINGS.entries()) {
      const res = await at('/room.glb', { ...headers, 'if-none-match': before[i] })
      expect(res.status, name).toBe(200)
      expect(res.headers.get('etag')).not.toBe(before[i])
      expect((await decode(res)).equals(changed), name).toBe(true)
    }
  })

  it('sees a same-size change whose old mtime was put back', async () => {
    const path = join(root, 'media/track.json')
    const { mtime } = statSync(path)
    const etag = await tagOf('/media/track.json')
    const swapped = Buffer.from(FIXTURE['media/track.json'].toString().replace('mp3', 'ogg'))
    expect(swapped.length).toBe(FIXTURE['media/track.json'].length)
    // As `cp -p`, `rsync -a` or `tar -x` without `-m` copy: the source's mtime comes too.
    replace('media/track.json', swapped, mtime)
    // Read back through a double, so to the millisecond: 518 can come back as 517.999.
    expect(statSync(path).mtimeMs).toBeCloseTo(mtime.getTime(), 0)
    const res = await at('/media/track.json', { 'if-none-match': etag })
    expect(res.status).toBe(200)
    expect((await body(res)).equals(swapped)).toBe(true)
    // And rewritten in place, once the kernel's clock for ctime has moved on.
    const ctime = statSync(path).ctimeMs
    const etag2 = await tagOf('/media/track.json')
    await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(ctime + 20), { interval: 5 })
    writeFileSync(path, FIXTURE['media/track.json'])
    utimesSync(path, mtime, mtime)
    expect(statSync(path).ctimeMs).not.toBe(ctime)
    const back = await at('/media/track.json', { 'if-none-match': etag2 })
    expect(back.status).toBe(200)
    expect(back.headers.get('etag')).toBe(etag)
  })

  it('answers in full a file swapped for one dated earlier than the client holds', async () => {
    const path = join(root, 'media/track.json')
    const held = new Date('2026-11-30T10:00:00Z')
    utimesSync(path, held, held)
    const first = await at('/media/track.json')
    await body(first)
    const since = first.headers.get('last-modified') as string
    expect(since).toBe(held.toUTCString())
    const older = Buffer.from(FIXTURE['media/track.json'].toString().replace('mp3', 'ogg'))
    replace('media/track.json', older, new Date('2026-11-29T10:00:00Z'))
    const res = await at('/media/track.json', { 'if-modified-since': since })
    expect(res.status).toBe(200)
    expect((await body(res)).equals(older)).toBe(true)
    expect(res.headers.get('etag')).toBe(sha(older))
  })

  it('keeps the tag of the same bytes written again, as a new build writes them', async () => {
    const tags = await Promise.all(ENCODINGS.map(([, h]) => tagOf('/room.glb', h)))
    replace('room.glb', FIXTURE['room.glb'], new Date(Date.now() + 60_000))
    await precompress(root)
    for (const [i, [name, headers]] of ENCODINGS.entries()) {
      const res = await at('/room.glb', { ...headers, 'if-none-match': tags[i] })
      expect(res.status, name).toBe(304)
    }
  })

  it('reads a file whole once per version, however many ask at once', async () => {
    const started = hashing.started
    const answers = await Promise.all(Array.from({ length: 5 }, () => at('/room.glb')))
    await Promise.all(answers.map(body))
    expect(new Set(answers.map((r) => r.headers.get('etag'))).size).toBe(1)
    expect(hashing.started - started).toBe(1)
    for (let i = 0; i < 5; i++) await tagOf('/room.glb')
    expect(hashing.started - started).toBe(1)
    replace('room.glb', Buffer.from('glTF changed'))
    await tagOf('/room.glb')
    await tagOf('/room.glb')
    expect(hashing.started - started).toBe(2)
  })

  /** Runs `change` once a read stream has opened its file and before it reads any of it. */
  const onceOpened = (change: () => void) => {
    const open = fs.open
    let changed = false
    const spy = vi.spyOn(fs, 'open').mockImplementation(((path, flags, mode, done) =>
      open(path, flags, mode, (err, fd) => {
        spy.mockRestore()
        if (!changed) change()
        changed = true
        done(err, fd)
      })) as typeof fs.open)
  }

  it.each(ENCODINGS)('never sends old bytes under a newer tag: %s', async (_, headers) => {
    const before = await body(await at('/room.glb', headers))
    const changed = Buffer.concat([Buffer.from('changed\n'), FIXTURE['room.glb']])
    const swap = vi.fn(() => {
      for (const suffix of ['', '.br', '.gz']) replace(`room.glb${suffix}`, changed)
    })
    onceOpened(swap)
    const res = await at('/room.glb', headers)
    expect((await body(res)).equals(before)).toBe(true)
    expect(swap).toHaveBeenCalledOnce()
    expect([null, sha(before)]).toContain(res.headers.get('etag'))
  })

  it.each<[string, Record<string, string>]>([
    ['the whole file', {}],
    ['a range', { range: 'bytes=0-' }],
    ['the whole file for a stale range', { range: 'bytes=0-', 'if-range': '"old"' }],
  ])('stops at Content-Length when the file grows as it is sent: %s', async (_, headers) => {
    const sent = FIXTURE['media/track.mp3']
    await tagOf('/media/track.mp3')
    const extend = vi.fn(() => appendFileSync(join(root, 'media/track.mp3'), 'more'))
    onceOpened(extend)
    const res = await at('/media/track.mp3', headers)
    expect(res.headers.get('content-length')).toBe(String(sent.length))
    expect((await body(res)).equals(sent)).toBe(true)
    expect(extend).toHaveBeenCalledOnce()
  })

  it('never sends part of a file being written to a client that guards its range', async () => {
    const path = join(root, 'media/track.mp3')
    const sent = FIXTURE['media/track.mp3']
    const range = 'bytes=4-7'
    /** One answer to a file no request has seen yet, appended to while it is hashed. */
    const during = async (headers: (date: string) => Record<string, string>) => {
      replace('media/track.mp3', sent)
      const date = statSync(path).mtime.toUTCString()
      const res = await at('/media/track.mp3', { range, ...headers(date) })
      expect(res.headers.get('etag')).toBeNull()
      return { status: res.status, bytes: await body(res), res }
    }
    hashing.meanwhile = () => appendFileSync(path, 'more')

    for (const ifRange of [() => '"old"', () => sha(sent), (date: string) => date]) {
      const { status, bytes, res } = await during((date) => ({ 'if-range': ifRange(date) }))
      expect(status).toBe(200)
      expect(res.headers.get('content-range')).toBeNull()
      expect(res.headers.get('content-length')).toBe(String(sent.length))
      expect(bytes.equals(sent)).toBe(true)
    }
    const matched = await during(() => ({ 'if-match': sha(sent) }))
    expect(matched.status).toBe(412)
    expect(matched.bytes.length).toBe(0)
    const plain = await during(() => ({}))
    expect(plain.status).toBe(206)
    expect(plain.bytes.equals(sent.subarray(4, 8))).toBe(true)
  })

  it('answers a stale range of an empty file with the empty file', async () => {
    replace('media/track.mp3', Buffer.alloc(0))
    const res = await at('/media/track.mp3', { range: 'bytes=0-', 'if-range': '"old"' })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('0')
    expect((await body(res)).length).toBe(0)
  })
})
