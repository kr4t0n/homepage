/** A built site in miniature for the tests of `precompress` and `staticFiles`. */

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const text = (seed: string) => Buffer.from(`${seed}\n`.repeat(400))

/** One of each kind the build holds, plus the cases the rule excludes. */
export const FIXTURE: Record<string, Buffer> = {
  'index.html': text('<div id="root"></div>'),
  'assets/index-abc.js': text('export const a = 1'),
  'assets/index-abc.css': text('.glass{position:relative}'),
  'room.glb': Buffer.concat([Buffer.from('glTF'), text('{"asset":{"version":"2.0"}}')]),
  'draco/draco_decoder.wasm': Buffer.concat([Buffer.from('\0asm'), text('wasm')]),
  'icon.svg': text('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  'data.json': text('{"ok":true}'),
  'tiny.js': Buffer.from('1'),
  'shot.png': text('png'),
  'shot.jpg': text('jpg'),
  'assets/font.woff2': text('woff2'),
  'media/track.json': text('{"src":"track.mp3"}'),
  'media/track.mp3': text('ID3'),
}

export function writeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'precompress-'))
  for (const [file, data] of Object.entries(FIXTURE)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), data)
  }
  return dir
}
