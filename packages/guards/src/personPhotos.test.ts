import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * **Every face the web app draws is handed the person's photo.** The kit's avatar falls back to
 * initials when it's given none, so a call that forgets the photo looks finished: the admin
 * dashboard showed initials for everyone, on a dozen screens, until someone asked why. The photo is
 * optional on every type along the way, so the compiler can't notice either.
 *
 * This reads the call sites as text. It proves a photo prop is passed, not that the value reaches it.
 */

const REPO = resolve(__dirname, '../../..');

/** The components that draw a face, and the prop each takes the photo as. */
const PHOTO_PROP: Readonly<Record<string, string>> = {
  Avatar: 'src',
  PersonLockup: 'src',
  PersonByline: 'src',
  ThreadMessage: 'faceSrc',
};

/** Faces with no photo to give, each with why. */
const WITHOUT_PHOTO: Readonly<Record<string, string>> = {
  'apps/web/src/components/admin/machinery/retention/AccountDeletions.tsx':
    'an account being deleted: its photo is erased the moment it asks',
  'apps/web/src/components/admin/inbox/handlers/Ticket/TicketEmail.tsx':
    'an email address, not an account',
  'apps/web/src/components/admin/body/tabs/imagery/ImageryTabView.tsx':
    'a staff override known by name alone',
};

/** The opening tag from `start`, to the `>` outside any braces or quotes. */
function openingTag(text: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < text.length; i++) {
    const c = text[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (depth === 0 && (c === '"' || c === "'")) quote = c;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

/**
 * Whether a tag passes the photo: as the prop, inside a conditional spread (`{ src: … }`, `{ src }`),
 * or within a whole props object spread in, which may carry it.
 */
function passesPhoto(tag: string, prop: string): boolean {
  return (
    new RegExp(`\\s${prop}=|\\{\\s*${prop}\\s*[:}]`).test(tag) || /\{\.\.\.[A-Za-z]\w*\}/.test(tag)
  );
}

/** The faces in a file drawn with no photo, as their tags. */
function facesWithoutPhoto(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<(Avatar|PersonLockup|PersonByline|ThreadMessage)(?=[\s/>])/g)) {
    const tag = openingTag(text, m.index);
    // The older avatar (`components/Avatar`) takes it as `imageUrl`.
    if (!passesPhoto(tag, PHOTO_PROP[m[1] as string] as string) && !passesPhoto(tag, 'imageUrl')) {
      out.push(tag);
    }
  }
  return out;
}

const FILES = execSync("git ls-files --cached --others --exclude-standard 'apps/web/src/*.tsx'", {
  cwd: REPO,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\n')
  .filter((f) => f !== '' && !/\.(test|stories)\.tsx$|[Ff]ixtures|Story\.tsx$/.test(f));

const readText = (file: string): string => {
  try {
    return readFileSync(resolve(REPO, file), 'utf8');
  } catch {
    // Listed but gone from the working tree (a deletion not yet committed).
    return '';
  }
};

describe('people’s photos', () => {
  it('reads a tag past the braces and arrows inside it', () => {
    expect(facesWithoutPhoto('<Avatar name={a > b ? x : y} src={p.photo} />')).toEqual([]);
    expect(facesWithoutPhoto('<Avatar name={f(() => 1)} size="sm" /> src={other}')).toEqual([
      '<Avatar name={f(() => 1)} size="sm" />',
    ]);
    expect(facesWithoutPhoto('<ThreadMessage name="Kim" src="x">')).toHaveLength(1);
    expect(facesWithoutPhoto('<ThreadMessage name="Kim" faceSrc={k}>')).toEqual([]);
    expect(facesWithoutPhoto('<AvatarGroup people={p} />')).toEqual([]);
    expect(facesWithoutPhoto('<Avatar name={n} {...(s ? { src: s } : {})} />')).toEqual([]);
    expect(facesWithoutPhoto('<Avatar name={n} {...(s != null && { src })} />')).toEqual([]);
    expect(facesWithoutPhoto('<Avatar name={n} {...(s ? { tone: s } : {})} />')).toHaveLength(1);
  });

  const missing = FILES.filter((f) => facesWithoutPhoto(readText(f)).length > 0);

  it('every face is handed one, save the few that have none to give', () => {
    expect(FILES.length).toBeGreaterThan(300);
    expect(missing.filter((f) => !(f in WITHOUT_PHOTO))).toEqual([]);
  });

  it('every exception still needs to be one', () => {
    expect(Object.keys(WITHOUT_PHOTO).filter((f) => !missing.includes(f))).toEqual([]);
  });
});
