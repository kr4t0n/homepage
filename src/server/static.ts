/**
 * The built site, each file as it is or as the brotli or gzip copy
 * `precompress` wrote beside it, for a client that accepts one, with an
 * entity tag that conditional requests are answered against.
 */

import { serveStatic } from '@hono/node-server/serve-static'
import type { Context, MiddlewareHandler } from 'hono'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, statSync, type Stats } from 'node:fs'
import { open } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { MEDIA } from '../audio/track'
import { precondition, rangeHolds, type Validators } from './conditional'
import { SIBLINGS } from './precompress'

/** Changes with any rewrite of the file: ctime is set by the kernel, never copied. */
const version = (s: Stats) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`

/**
 * The SHA-256 of a file's bytes as a strong entity tag, read once per version
 * of the file. Undefined if the file is no longer that version.
 */
function contentTags() {
  const known = new Map<string, { version: string; tag: Promise<string | undefined> }>()
  const hash = async (path: string, want: string) => {
    const file = await open(path)
    try {
      if (version(await file.stat()) !== want) return undefined
      const sha = createHash('sha256')
      for await (const chunk of file.createReadStream({ autoClose: false })) sha.update(chunk)
      return version(await file.stat()) === want ? `"${sha.digest('base64url')}"` : undefined
    } finally {
      await file.close()
    }
  }
  return (path: string, stats: Stats) => {
    const want = version(stats)
    const hit = known.get(path)
    if (hit?.version === want) return hit.tag
    const tag = hash(path, want).catch(() => undefined)
    known.set(path, { version: want, tag })
    void tag.then((t) => {
      if (t === undefined && known.get(path)?.tag === tag) known.delete(path)
    })
    return tag
  }
}

/** What a 304 repeats of the answer it stands for (RFC 9110 §15.4.5). */
const KEPT_ON_304 = ['cache-control', 'content-location', 'date', 'etag', 'expires', 'vary']

export function staticFiles(root: string): MiddlewareHandler {
  // Stat'd in `onFound`, which serveStatic awaits before it creates the read
  // stream, so a tag is never of a newer version than the bytes it goes out with.
  const served = new WeakMap<Context, { path: string; stats: Stats }>()
  const onFound = (path: string, c: Context) => void served.set(c, { path, stats: statSync(path) })
  const asIs = serveStatic({ root, onFound })
  const encoded = serveStatic({ root, precompressed: true, onFound })
  const tagOf = contentTags()

  return async (c, next) => {
    // A range is always of the file itself, so its offsets mean the same
    // whatever the client accepts. Media is a volume mounted at runtime, so
    // a copy beside a file there may be older than the file.
    const media = c.req.path.startsWith(MEDIA)
    const range = c.req.header('range') !== undefined
    const res = await (media || range ? asIs : encoded)(c, next)
    const found = served.get(c)
    if (!res || !found) return res
    const { path, stats } = found
    // serveStatic marks only an encoded answer, but the plain one varies too.
    if (
      !media &&
      !res.headers.has('content-encoding') &&
      Object.values(SIBLINGS).some((suffix) => existsSync(path + suffix))
    ) {
      res.headers.append('Vary', 'Accept-Encoding')
    }

    const method = c.req.method
    if (method !== 'GET' && method !== 'HEAD') return res
    const etag = await tagOf(path, stats)
    if (etag === undefined) return res
    const validators: Validators = { etag, lastModified: res.headers.get('last-modified') ?? '' }

    const failed = precondition((name) => c.req.header(name), validators)
    if (failed !== undefined) {
      await res.body?.cancel()
      const headers = new Headers({ etag })
      for (const name of failed === 304 ? KEPT_ON_304 : []) {
        const value = res.headers.get(name)
        if (value !== null) headers.set(name, value)
      }
      return new Response(null, { status: failed, headers })
    }

    if (
      method === 'GET' &&
      range &&
      res.status !== 200 &&
      !rangeHolds(c.req.header('if-range'), validators)
    ) {
      // The stored part is of another version: send the whole file instead.
      await res.body?.cancel()
      const headers = new Headers(res.headers)
      headers.delete('content-range')
      headers.set('content-length', String(stats.size))
      headers.set('etag', etag)
      if (stats.size === 0) return new Response(null, { status: 200, headers })
      // Never past the length sent: a proxy that reuses the connection would take
      // what a growing file adds for the start of another client's answer.
      const bytes = createReadStream(path, { end: stats.size - 1 })
      const body = Readable.toWeb(bytes) as ReadableStream<Uint8Array>
      return new Response(body, { status: 200, headers })
    }

    res.headers.set('ETag', etag)
    return res
  }
}
