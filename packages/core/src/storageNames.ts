/**
 * **The plain names a bucket and a Fly app may have** (D474): one rule for the laptop and the
 * backend. Each name is spliced into an rclone path, a URL or a command line, so anything beyond
 * lowercase letters, digits and hyphens is refused: `skating-imagery/dev` would read as a folder
 * inside production's bucket, and `dev-bucket/../skating-imagery` as production's bucket itself.
 * The backend's `lib/deployment` re-exports these, and the aerial's stages refuse a set value that
 * fails them before anything is read or written (`scripts/aerial/src/preflight.ts`).
 */

/**
 * **A bucket name, strictly** (R2's rule): 3 to 63 lowercase letters, digits and hyphens, a letter or
 * digit at each end. A `/`, a `?`, a `..`, a space or a capital is refused, or `skating-imagery/dev`
 * would pass the names guard and sign into production's bucket.
 */
export function isBucketName(name: string): boolean {
  return BUCKET_NAME.test(name);
}

/**
 * {@link isBucketName}'s pattern, which the Machines' shells (`cut-log.sh`, `cut-aerial.sh`,
 * `assemble-aerial.sh`) spell out in bash; a guard holds each to this one.
 */
export const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

/** **A Fly app name, strictly**: 1 to 63 lowercase letters, digits and hyphens, no hyphen at an end. */
export function isFlyAppName(name: string): boolean {
  return FLY_APP_NAME.test(name);
}

/** {@link isFlyAppName}'s pattern, which `spawn.sh` spells out in bash (a guard holds the two). */
export const FLY_APP_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * **An rclone remote's name, as a bucket's path is built from it** (`<remote>:<bucket>/<key>`):
 * letters, digits, hyphens and underscores, 1 to 64 of them. No `:`, `/` or space, so the remote
 * can't carry a path of its own. A local stand-in for a bucket is an `alias` remote over a directory
 * with a plain bucket name under it, never an absolute path as the bucket (an S3 remote may read
 * `/skating-imagery/x` as the bucket `skating-imagery`, and nothing here can tell the remote's type).
 */
export function isRcloneRemoteName(name: string): boolean {
  return RCLONE_REMOTE_NAME.test(name);
}

/** {@link isRcloneRemoteName}'s pattern. */
export const RCLONE_REMOTE_NAME = /^[A-Za-z0-9_-]{1,64}$/;
