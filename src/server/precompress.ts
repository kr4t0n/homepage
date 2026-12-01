/**
 * Build step: a brotli and a gzip copy beside every compressible file of the
 * built site, which `staticFiles` serves to clients that accept them.
 */

import { readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

/** The suffixes `@hono/node-server`'s serveStatic looks for, by the encoding each answers. */
export const SIBLINGS = { br: '.br', gzip: '.gz' } as const

/**
 * Types its `precompressed` lookup covers. Images, fonts and audio are
 * compressed formats already; `media/` is a volume mounted at runtime, whose
 * files can change without a build.
 */
const ENCODABLE = /\.(?:css|glb|html|js|json|svg|wasm)$/

/** `relPath` is relative to the build's root, as `precompress` lists it. */
export const isEncodable = (relPath: string): boolean =>
  ENCODABLE.test(relPath) && relPath.split(sep)[0] !== 'media'

export type Compressed = { file: string; bytes: number; br?: number; gzip?: number }

const encoders = {
  br: (data: Buffer) =>
    promisify(brotliCompress)(data, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
        [constants.BROTLI_PARAM_SIZE_HINT]: data.length,
      },
    }),
  gzip: (data: Buffer) => promisify(gzip)(data, { level: constants.Z_BEST_COMPRESSION }),
}

/**
 * Writes the copies for every encodable file under `dir` and returns their
 * sizes. A copy that would not be smaller is not written, so that file is
 * always served as it is. Each copy takes its original's mtime, so
 * `Last-Modified` is the same whichever encoding a client gets.
 */
export async function precompress(dir: string): Promise<Compressed[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)))
    .filter(isEncodable)
    .sort()
  return Promise.all(
    files.map(async (file) => {
      const path = join(dir, file)
      const [data, { atime, mtime }] = await Promise.all([readFile(path), stat(path)])
      const result: Compressed = { file, bytes: data.length }
      for (const encoding of ['br', 'gzip'] as const) {
        const out = await encoders[encoding](data)
        if (out.length >= data.length) continue
        const copy = path + SIBLINGS[encoding]
        await writeFile(copy, out)
        await utimes(copy, atime, mtime)
        result[encoding] = out.length
      }
      return result
    }),
  )
}
