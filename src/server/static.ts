/**
 * The built site, each file as it is or as the brotli or gzip copy
 * `precompress` wrote beside it, for a client that accepts one.
 */

import { serveStatic } from '@hono/node-server/serve-static'
import type { Context, MiddlewareHandler } from 'hono'
import { existsSync } from 'node:fs'
import { MEDIA } from '../audio/track'
import { SIBLINGS } from './precompress'

export function staticFiles(root: string): MiddlewareHandler {
  const served = new WeakMap<Context, string>()
  const onFound = (path: string, c: Context) => void served.set(c, path)
  const asIs = serveStatic({ root, onFound })
  const encoded = serveStatic({ root, precompressed: true, onFound })

  return async (c, next) => {
    // A range is always of the file itself, so its offsets mean the same
    // whatever the client accepts. Media is a volume mounted at runtime, so
    // a copy beside a file there may be older than the file.
    const media = c.req.path.startsWith(MEDIA)
    const res = await (media || c.req.header('range') !== undefined ? asIs : encoded)(c, next)
    const path = served.get(c)
    // serveStatic marks only an encoded answer, but the plain one varies too.
    if (
      res &&
      path &&
      !media &&
      !res.headers.has('content-encoding') &&
      Object.values(SIBLINGS).some((suffix) => existsSync(path + suffix))
    ) {
      res.headers.append('Vary', 'Accept-Encoding')
    }
    return res
  }
}
