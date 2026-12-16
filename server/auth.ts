import type { Firestore } from 'firebase-admin/firestore';
import { PATHS } from './config';
import { fail } from './errors';
import { asBool, asString } from './store';

export type MemberRole = 'receiver' | 'controller';

export interface AuthClaims {
  uid: string;
  role?: string;
  approved?: boolean;
}

export interface Member {
  uid: string;
  role: MemberRole;
  displayName: string;
}

/**
 * Every protected call passes through here. Claims are a fast check, but the
 * membership document is authoritative so an account can be disabled without
 * waiting for a token refresh.
 */
export async function requireMember(db: Firestore, claims: AuthClaims, allowed: MemberRole[]): Promise<Member> {
  if (!claims.uid) fail('UNAUTHENTICATED');
  const role = claims.role;
  if (role !== 'receiver' && role !== 'controller') fail('UNAPPROVED');
  if (!allowed.includes(role)) fail('UNAPPROVED');
  if (claims.approved !== true) fail('UNAPPROVED');

  const snapshot = await db.doc(`${PATHS.members}/${claims.uid}`).get();
  if (!snapshot.exists) fail('UNAPPROVED');
  const member = snapshot.data() ?? {};
  if (!asBool(member.enabled)) fail('UNAPPROVED');
  if (asString(member.role) !== role) fail('UNAPPROVED');

  return { uid: claims.uid, role, displayName: asString(member.displayName, 'Member') };
}

export async function requireReceiver(db: Firestore, claims: AuthClaims): Promise<Member> {
  return requireMember(db, claims, ['receiver']);
}

export async function requireController(db: Firestore, claims: AuthClaims): Promise<Member> {
  return requireMember(db, claims, ['controller']);
}
