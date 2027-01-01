/** The command line, read strictly: a mistyped flag stops the run rather than being ignored. */
export type Args =
  | { ok: true; prod: boolean; corpus: string | undefined }
  | { ok: false; why: string };

export const NO_APPLY =
  "--apply isn't built: it waits for the mutation in plans/phases/B10-contract.md. This is a dry run only.";

export function readArgs(argv: readonly string[]): Args {
  let prod = false;
  let corpus: string | undefined;
  for (const arg of argv) {
    if (arg === '--apply') return { ok: false, why: NO_APPLY };
    if (arg === '--prod') prod = true;
    else if (arg.startsWith('--corpus=') && arg.length > '--corpus='.length)
      corpus = arg.slice('--corpus='.length);
    else return { ok: false, why: `unknown argument "${arg}"` };
  }
  if (prod && corpus !== undefined)
    return { ok: false, why: '--corpus reads a file, so --prod means nothing with it' };
  return { ok: true, prod, corpus };
}
