/** The command line, read strictly: a mistyped flag stops the run rather than being ignored. */
export type Args =
  | { ok: true; apply: boolean; prod: boolean; corpus: string | undefined }
  | { ok: false; why: string };

export function readArgs(argv: readonly string[]): Args {
  let apply = false;
  let prod = false;
  let corpus: string | undefined;
  for (const arg of argv) {
    if (arg === '--apply') apply = true;
    else if (arg === '--prod') prod = true;
    else if (arg.startsWith('--corpus=') && arg.length > '--corpus='.length)
      corpus = arg.slice('--corpus='.length);
    else return { ok: false, why: `unknown argument "${arg}"` };
  }
  if (corpus !== undefined && (prod || apply))
    return { ok: false, why: '--corpus reads a file, so --prod and --apply mean nothing with it' };
  return { ok: true, apply, prod, corpus };
}
