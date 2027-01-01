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
  type LookFailure,
  MAX_CAMERA_ADDRESS_CHARS,
} from '@skating/core';

/** What we call ourselves, to everyone. Plain and true, and not `Mozilla/…`, which Lake Morey drops. */
export const CLIENT_NAME = 'GliLakeCams/1.0';
const MAX_REDIRECTS = 3;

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

class Refused extends Error {
  constructor(readonly why: LookFailure) {
    super(why);
  }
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
    }
  | { ok: false; why: LookFailure };

type Once = Extract<Got, { ok: true }> | { redirect: string; forGood: boolean };

const TLS_TROUBLE = /^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|ERR_TLS_)/;

/** Why a request failed, in our words: nothing a server or its error said is kept. */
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
        // First: a body cut short, by them or by us, ends in `error` and never in `end`.
        answer.on('error', reject);
        const fail = (why: LookFailure) => {
          reject(new Refused(why));
          request.destroy();
        };
        const status = answer.statusCode ?? 0;
        const { location } = answer.headers;
        if (status >= 300 && status < 400 && location !== undefined) {
          resolve({ redirect: location, forGood: status === 301 || status === 308 });
          request.destroy();
          return;
        }
        if (status !== 200) return fail('refused');
        const type = (answer.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase();
        const packed = (answer.headers['content-encoding'] ?? 'identity').toLowerCase();
        if (!ask.takes(type ?? '') || packed !== 'identity') return fail('not_a_picture');
        if (Number(answer.headers['content-length']) > ask.maxBytes) return fail('too_big');
        const validTo = (answer.socket as Partial<TLSSocket>).getPeerCertificate?.()?.valid_to;
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          const lastModified = timeOf(answer.headers['last-modified']);
          const certificateEndsAt = timeOf(validTo);
          resolve({
            ok: true,
            bytes: new Uint8Array(Buffer.concat(chunks)),
            ...(lastModified !== undefined ? { lastModified } : {}),
            ...(certificateEndsAt !== undefined ? { certificateEndsAt } : {}),
          });
        };
        answer.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > ask.maxBytes) return fail('too_big');
          if (ask.sink === undefined) chunks.push(chunk);
          else if (!ask.sink(chunk)) {
            finish();
            request.destroy();
          }
        });
        answer.on('end', finish);
      },
    );
    request.on('error', reject);
  });
}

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
        const moved = movedTo !== undefined && addressKey(movedTo) !== addressKey(address);
        return { ...got, ...(moved ? { movedTo } : {}) };
      }
      if (hops === MAX_REDIRECTS) return { ok: false, why: 'refused' };
      if (!URL.canParse(got.redirect, at)) return { ok: false, why: 'bad_address' };
      at = new URL(got.redirect, at).href;
      stillForGood &&= got.forGood;
      if (stillForGood) movedTo = at;
    }
  } catch (err) {
    return { ok: false, why: whyOf(err, signal.aborted) };
  }
}
