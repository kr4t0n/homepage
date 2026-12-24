/**
 * Conditional requests (RFC 9110 §13) against the validators of the file a
 * static answer carries, evaluated in §13.2.2's order. No I/O: `staticFiles`
 * supplies the validators and acts on the verdict.
 */

/** The answer's own validators, as its header fields carry them: no tag for a file being written. */
export type Validators = { etag: string | undefined; lastModified: string }

/** Every entity tag in a list field; an opaque tag may itself hold a comma. */
const tags = (field: string) => field.match(/(?:W\/)?"[^"]*"/g) ?? []

const opaque = (tag: string) => tag.replace(/^W\//, '')

/** `*` matches any current representation; tags compare weakly or strongly (§8.8.3.2). */
const listed = (field: string, etag: string | undefined, strong: boolean) =>
  field.trim() === '*' ||
  (etag !== undefined &&
    tags(field).some((tag) =>
      strong ? tag === etag && !etag.startsWith('W/') : opaque(tag) === opaque(etag),
    ))

/** An HTTP-date in ms, or undefined for one a recipient must ignore. */
const date = (field: string | undefined) => {
  if (field === undefined) return undefined
  const ms = Date.parse(field)
  return Number.isNaN(ms) ? undefined : ms
}

/**
 * 412 or 304 when a precondition fails, or undefined to answer as usual.
 * Only for GET and HEAD, the methods a static file answers.
 */
export function precondition(
  header: (name: string) => string | undefined,
  { etag, lastModified }: Validators,
): 304 | 412 | undefined {
  const modified = date(lastModified)
  const ifMatch = header('if-match')
  if (ifMatch !== undefined) {
    if (!listed(ifMatch, etag, true)) return 412
  } else {
    const since = date(header('if-unmodified-since'))
    if (since !== undefined && modified !== undefined && modified > since) return 412
  }
  // If-Modified-Since is never answered with a 304: a file's date can move
  // backwards (a rollback, a copy that keeps mtimes), and a 304 then pins the
  // client's old bytes under the new tag. A full answer is always correct.
  const ifNoneMatch = header('if-none-match')
  if (ifNoneMatch !== undefined) return listed(ifNoneMatch, etag, false) ? 304 : undefined
  return undefined
}

/**
 * Whether a Range may be honoured. A date must equal Last-Modified exactly and
 * a tag must match strongly; otherwise the whole file goes out, never part of
 * a file that changed since the client stored the rest. Without a tag not even
 * the date holds: it has whole seconds, and the file is changing within one.
 */
export function rangeHolds(
  ifRange: string | undefined,
  { etag, lastModified }: Validators,
): boolean {
  if (ifRange === undefined) return true
  if (etag === undefined) return false
  const field = ifRange.trim()
  if (!/^(?:W\/)?"/.test(field)) return field === lastModified
  return field === etag && !etag.startsWith('W/')
}
