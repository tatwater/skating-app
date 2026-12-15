import type { Id } from '@skating/convex/dataModel';

import { NOW, ZONE } from '../../crons/cronFixtures';
import { staffEmail } from '../staff/staffFixtures';
import type { RefLookupRead, RefPersonMatch, RefStaffMatch } from './refLookupModel';

/**
 * **The REF box's fixtures** (stories and tests only), on the cron pieces' pinned clock (Wed 14 Oct
 * 2026, 14:12:30 in New York): a person's email Resend took, one it turned down for an account that's
 * gone, a staff alert pointing at an Inbox flag, a code on both logs, nobody's code and a non-REF.
 * Kinds, times and counts only, as the read answers them: no name, address, subject or body.
 */

export { NOW, ZONE };

const HOUR = 3_600_000;
export const CODE = '4C1D-90AE';
export const PROFILE = 'k57profile0001' as Id<'profiles'>;

export function personMatch(over: Partial<RefPersonMatch> = {}): RefPersonMatch {
  return {
    log: 'person',
    id: 'k57sentemail0001' as Id<'sentEmails'>,
    kind: 'dataExport',
    sentAt: NOW - 2 * HOUR,
    outcome: 'accepted',
    resendId: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c',
    profileId: PROFILE,
    ...over,
  };
}

export function staffMatch(over: Partial<RefStaffMatch> = {}): RefStaffMatch {
  return {
    log: 'staff',
    ...staffEmail(3, { kind: 'safetyFlag', ref: 'flag:k57flag0001', sentTo: 'operator' }),
    ...over,
  };
}

export const FOUND_PERSON: RefLookupRead = { code: CODE, matches: [personMatch()] };
export const FOUND_GONE: RefLookupRead = {
  code: CODE,
  matches: [personMatch({ profileId: null, outcome: 'rejected', resendId: null })],
};
export const FOUND_STAFF: RefLookupRead = { code: CODE, matches: [staffMatch()] };
export const FOUND_BOTH: RefLookupRead = {
  code: CODE,
  matches: [personMatch({ kind: 'nearby_report_digest' }), staffMatch()],
};
export const NOT_FOUND: RefLookupRead = { code: '0000-0000', matches: [] };
export const NOT_A_REF: RefLookupRead = { code: null, matches: [] };
