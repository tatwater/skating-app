'use node';

/**
 * **One request to an owner's server, and every limit on it.** Staff type these addresses and other
 * people's servers answer them, so neither is trusted: only http and https, only public addresses, a
 * few redirects each held to the same rule, and a cap on time and bytes. The address is checked on the
 * connection itself (`lookup`), so a name can't answer one thing when asked and another when called.
 */

import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIPv6, type LookupFunction } from 'node:net';
import type { TLSSocket } from 'node:tls';
import {
  addressKey,
  isWebAddress,
  keyWithoutTime,
  type LookFailure,
  MAX_ANSWER_HINT_CHARS,
  MAX_CAMERA_ADDRESS_CHARS,
} from '@skating/core';

/** What we call ourselves, to everyone. Plain and true, and not `Mozilla/…`, which Lake Morey drops. */
export const CLIENT_NAME = 'GliLakeCams/1.0';
const MAX_REDIRECTS = 3;
/** What's read, and waited for, of an answer that isn't a picture. */
const HINT_READS_BYTES = 8_192;
const HINT_WAITS_MS = 3_000;

const PRIVATE_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  PRIVATE_V4.addSubnet(net, bits, 'ipv4');
}
/** All of IPv6 that is handed out, less what wraps an IPv4 address or is set aside. */
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet('2000::', 3, 'ipv6');
const RESERVED_V6 = new BlockList();
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  RESERVED_V6.addSubnet(net, bits, 'ipv6');
}

/** Whether an IP address is one anybody on the internet could reach. */
export function isPublicIp(ip: string): boolean {
  return isIPv6(ip)
    ? PUBLIC_V6.check(ip, 'ipv6') && !RESERVED_V6.check(ip, 'ipv6')
    : !PRIVATE_V4.check(ip, 'ipv4');
}

/** What a server sent, for staff to tell a fault from a "no" by. Its words are a stranger's. */
export interface Answer {
  status: number;
  /** The content type it gave. */
  type?: string;
  /** What it calls itself (`Server`). */
  server?: string;
  /** How much it sent, by its own word where it gave one. */
  bytes?: number;
  /** What came in place of a picture: a page's title or first words, cut short, as plain text. */
  hint?: string;
}

class Refused extends Error {
  constructor(
    readonly why: LookFailure,
    readonly answer?: Answer,
  ) {
    super(why);
  }
}

/** An answer that broke off. */
class BrokeOff extends Error {
  constructor(
    readonly error: unknown,
    readonly answer: Answer,
  ) {
    super('broke off');
  }
}

/** Statuses that tell us no, or to ask less often. */
const TOLD_NO = [401, 403, 429, 451];
/** Headers two hosts put on a page that asks for proof of being a person: SiteGround's and Cloudflare's. */
const PROOF_HEADERS = ['sg-captcha', 'cf-mitigated'];
/** What such pages say. Only for naming what we got: whatever a page says, it's not a picture. */
const PROOF_WORDS =
  /captcha|(robot|human|bot) (check|challenge|verification|protection)|not a robot|(are you|are|you['’]re|you are) (a )?(human|robot)|checking your browser|one moment, please|being verified|access denied/i;

/** Text as it may be shown in one short line. */
const oneLine = (text: string, most = MAX_ANSWER_HINT_CHARS) =>
  text
    .replace(/[^\p{L}\p{N}\p{P}\p{S}]+/gu, ' ')
    .trim()
    .slice(0, most)
    // Half of an emoji the cut split: Convex takes no such string.
    .replace(/[\uD800-\uDBFF]$/, '');

/** A page's title, or its first words. */
function pageWords(page: string): string {
  const title = /<title[^>]*>([^<]*)/i.exec(page)?.[1] ?? '';
  const words = page
    .replace(/<(script|style)\b[\s\S]*?(<\/\1>|$)/gi, ' ')
    .replace(/<[^>]*>?/g, ' ');
  return oneLine(title) || oneLine(words);
}

/** DNS, refusing a name when any of its addresses isn't public. */
export function publicLookup(resolve: typeof dnsLookup = dnsLookup): LookupFunction {
  return (host, options, done) => {
    resolve(host, { ...options, all: true }, (err, found) => {
      if (err) return done(err, []);
      const first = found[0];
      if (first === undefined || found.some((a) => !isPublicIp(a.address))) {
        return done(new Refused('bad_address'), []);
      }
      return options.all ? done(null, found) : done(null, first.address, first.family);
    });
  };
}

export interface Ask {
  /** Most bytes read before it's given up on. */
  maxBytes: number;
  /** For the whole of it, redirects too. */
  timeoutMs: number;
  /** Whether this content type (lowercase, without its parameters, empty when unsaid) is wanted. */
  takes: (type: string) => boolean;
  /** Whether a file under any other type is wanted all the same, by its first bytes. */
  sniffs?: (start: Uint8Array) => boolean;
  /** Takes the body as it comes, in place of keeping it. `false`: that's enough, stop. */
  sink?: (chunk: Buffer) => boolean;
  /** A local stand-in's base URL (`LAKE_CAMS_BASE_URL`), for a proof on a throwaway backend. */
  standIn?: string | null;
  /** For tests. */
  lookup?: LookupFunction;
}

export type Got =
  | {
      ok: true;
      /** Empty when a `sink` took it. */
      bytes: Uint8Array;
      /** The server's own time for the file, in ms. */
      lastModified?: number;
      /** Where the address now leads for good. */
      movedTo?: string;
      certificateEndsAt?: number;
      answer?: Answer;
    }
  | { ok: false; why: LookFailure; answer?: Answer };

type Once = Extract<Got, { ok: true }> | { redirect: string; forGood: boolean };

const TLS_TROUBLE = /^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ERR_TLS_)/;

/** Why a request failed, in our words. */
export function whyOf(err: unknown, timedOut: boolean): LookFailure {
  if (err instanceof Refused) return err.why;
  if (timedOut) return 'timed_out';
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && TLS_TROUBLE.test(code) ? 'certificate' : 'no_answer';
}

const timeOf = (text: string | undefined): number | undefined => {
  const at = Date.parse(text ?? '');
  return Number.isFinite(at) ? at : undefined;
};

function askOnce(address: string, ask: Ask, signal: AbortSignal): Promise<Once> {
  const url = new URL(address);
  const standIn = ask.standIn ?? null;
  const target =
    standIn === null ? url : new URL(`${standIn}/${url.host}${url.pathname}${url.search}`);
  return new Promise((resolve, reject) => {
    /** Once it's known to be no picture, how it ends changes nothing: a "no" that breaks off is a "no". */
    let sayAnyway: (() => void) | undefined;
    const request = (target.protocol === 'https:' ? https : http).get(
      target,
      {
        agent: false,
        signal,
        // `identity`: a small answer that unpacks into a huge one is never asked for.
        headers: { 'User-Agent': CLIENT_NAME, Accept: '*/*', 'Accept-Encoding': 'identity' },
        ...(standIn === null ? { lookup: ask.lookup ?? publicLookup() } : {}),
      },
      (answer) => {
        const status = answer.statusCode ?? 0;
        const type =
          (answer.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
        const declared = Number(answer.headers['content-length'] ?? Number.NaN);
        const chunks: Buffer[] = [];
        let size = 0;
        const said = (hint = ''): Answer => ({
          status,
          ...(type !== '' ? { type: oneLine(type, 60) } : {}),
          ...(answer.headers.server ? { server: oneLine(String(answer.headers.server), 60) } : {}),
          bytes: Number.isFinite(declared) ? declared : size,
          ...(hint !== '' ? { hint } : {}),
        });
        // First: a body cut short, by them or by us, ends in `error` and never in `end`.
        answer.on('error', (error) => {
          if (sayAnyway !== undefined) sayAnyway();
          else reject(new BrokeOff(error, { ...said(), bytes: size }));
        });
        const fail = (why: LookFailure, hint?: string) => {
          reject(new Refused(why, said(hint)));
          request.destroy();
        };
        const { location } = answer.headers;
        if (status >= 300 && status < 400 && location !== undefined) {
          resolve({ redirect: location, forGood: status === 301 || status === 308 });
          request.destroy();
          return;
        }
        const packed = (answer.headers['content-encoding'] ?? 'identity').toLowerCase();
        const proof = PROOF_HEADERS.find((name) => answer.headers[name] !== undefined);
        /** It isn't what we asked for: read a little of it, to say what it is. */
        const sayWhat = (why: LookFailure) => {
          const readable =
            packed === 'identity' && /^(text\/|application\/(json|xhtml|xml))/.test(type);
          const say = () => {
            clearTimeout(enough);
            const page = Buffer.concat(chunks).subarray(0, HINT_READS_BYTES).toString('utf8');
            const words = readable ? pageWords(page) : '';
            const hint = words || (packed === 'identity' ? '' : `Packed as ${oneLine(packed, 20)}`);
            const wantsProof = proof !== undefined || PROOF_WORDS.test(words);
            fail(wantsProof || TOLD_NO.includes(status) ? 'turned_away' : why, hint);
          };
          sayAnyway = say;
          const enough = setTimeout(say, HINT_WAITS_MS);
          if (!readable) return say();
          answer.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
            size += chunk.length;
            if (size >= HINT_READS_BYTES) say();
          });
          answer.on('end', say);
        };
        if (status !== 200 || proof !== undefined) return sayWhat('refused');
        if (packed !== 'identity') return sayWhat('not_a_picture');
        const validTo = (answer.socket as Partial<TLSSocket>).getPeerCertificate?.()?.valid_to;
        const finish = () => {
          const lastModified = timeOf(answer.headers['last-modified']);
          const certificateEndsAt = timeOf(validTo);
          resolve({
            ok: true,
            bytes: new Uint8Array(Buffer.concat(chunks)),
            ...(lastModified !== undefined ? { lastModified } : {}),
            ...(certificateEndsAt !== undefined ? { certificateEndsAt } : {}),
            answer: { ...said(), bytes: size },
          });
        };
        const read = (chunk: Buffer) => {
          size += chunk.length;
          if (size > ask.maxBytes) return fail('too_big');
          if (ask.sink === undefined) chunks.push(chunk);
          else if (!ask.sink(chunk)) {
            finish();
            request.destroy();
          }
        };
        const readAll = () => {
          if (declared > ask.maxBytes) return fail('too_big');
          answer.on('data', read);
          answer.on('end', finish);
        };
        if (ask.takes(type)) return readAll();
        if (ask.sniffs === undefined) return sayWhat('not_a_picture');
        // A picture under the wrong type is still a picture: its own first bytes say.
        answer.once('readable', () => {
          const start: Buffer | null = answer.read();
          if (start !== null) answer.unshift(start);
          if (start !== null && ask.sniffs?.(start)) readAll();
          else sayWhat('not_a_picture');
        });
      },
    );
    request.on('error', (error) => (sayAnyway !== undefined ? sayAnyway() : reject(error)));
  });
}

/** A picture sent on to itself with a new time after it hasn't moved. */
const keyOf = (url: string) => keyWithoutTime(addressKey(url) ?? '');

/** Ask once, following a few redirects. Never throws. */
export async function askFor(address: string, ask: Ask): Promise<Got> {
  const signal = AbortSignal.timeout(ask.timeoutMs);
  let at = address;
  let movedTo: string | undefined;
  let stillForGood = true;
  try {
    for (let hops = 0; ; hops++) {
      // A longer one is never stored as where it moved, either.
      if (!isWebAddress(at) || at.length > MAX_CAMERA_ADDRESS_CHARS)
        return { ok: false, why: 'bad_address' };
      const got = await askOnce(at, ask, signal);
      if (!('redirect' in got)) {
        const moved = movedTo !== undefined && keyOf(movedTo) !== keyOf(address);
        return { ...got, ...(moved ? { movedTo } : {}) };
      }
      if (hops === MAX_REDIRECTS) {
        return { ok: false, why: 'refused', answer: { status: 302, hint: 'Too many redirects' } };
      }
      if (!URL.canParse(got.redirect, at)) return { ok: false, why: 'bad_address' };
      at = new URL(got.redirect, at).href;
      stillForGood &&= got.forGood;
      if (stillForGood) movedTo = at;
    }
  } catch (err) {
    const answer =
      err instanceof Refused || err instanceof BrokeOff
        ? (err as { answer?: Answer }).answer
        : undefined;
    const why = whyOf(err instanceof BrokeOff ? err.error : err, signal.aborted);
    // It had begun to send it.
    const cut = why === 'no_answer' && err instanceof BrokeOff && (answer?.bytes ?? 0) > 0;
    return { ok: false, why: cut ? 'cut_off' : why, ...(answer ? { answer } : {}) };
  }
}
