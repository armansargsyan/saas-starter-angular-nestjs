import { Inject, Injectable } from '@nestjs/common';
import { TEAM_ROLES, type TeamRole } from '@saas-starter/shared';
import { type Firestore, Timestamp } from 'firebase-admin/firestore';
import { FIRESTORE } from '../firebase/firebase.tokens';
import { newPersonalWorkspace } from '../workspaces/workspace-docs';
import * as data from './account-data';
import { TeamHasMembersError, TeamNotOwnedError } from './account-data';

export { TeamHasMembersError, TeamNotOwnedError };

/** A team the user is in, as account deletion needs it. */
export interface Membership {
  teamId: string;
  role: TeamRole;
  /** False when the team doc is gone (e.g. a deletion that stopped halfway). */
  teamExists: boolean;
  teamName: string;
  memberCount: number;
}

/**
 * The Firestore side of account deletion and profile edits. Every write is
 * idempotent, so a deletion that fails halfway can simply be retried.
 */
export abstract class AccountRepository {
  /** Every team membership of `uid`, including teams whose doc is gone. */
  abstract listMemberships(uid: string): Promise<Membership[]>;
  /**
   * Re-checks, in a transaction, that the owner is the team's only member
   * and locks it (`deletingAt`, see DELETION_LOCK_MS): nobody can join it
   * or be invited to it from now on. Re-locking is fine; a team that's
   * already gone is skipped.
   * @throws TeamHasMembersError
   * @throws TeamNotOwnedError
   */
  abstract lockOwnedTeam(
    teamId: string,
    ownerUid: string,
    now: Date,
  ): Promise<void>;
  /**
   * Locks the personal workspace the same way (`deletingAt`), so a checkout
   * started meanwhile is refused. Creates the doc if there's none yet, so
   * the lock holds before the first checkout too.
   */
  abstract lockPersonalWorkspace(uid: string, now: Date): Promise<void>;
  abstract stripeCustomerId(workspaceId: string): Promise<string | null>;
  /**
   * Deletes the (locked) team doc only, in a transaction that checks it once
   * more; from then on invites to it are invalid. Its data goes with
   * `deleteWorkspaceData`. A no-op when the doc is already gone.
   * @throws TeamHasMembersError
   * @throws TeamNotOwnedError
   */
  abstract deleteOwnedTeamDoc(teamId: string, ownerUid: string): Promise<void>;
  /**
   * Deletes the workspace's links with their analytics (retiring the codes,
   * so shared links can't be taken over), the workspace doc with its
   * subcollections, then its subscription mirrors.
   */
  abstract deleteWorkspaceData(workspaceId: string): Promise<void>;
  /**
   * Removes the membership (decrementing `memberCount`) and revokes the
   * pending invites `uid` sent for that team; no-op if not a member.
   */
  abstract leaveTeam(teamId: string, uid: string): Promise<void>;
  /** Mirrors profile fields onto `users/{uid}` (if it exists yet). */
  abstract updateProfile(
    uid: string,
    profile: { displayName?: string | null; photoURL?: string | null },
  ): Promise<void>;
  /** Deletes `users/{uid}`. */
  abstract deleteProfile(uid: string): Promise<void>;
}

const NOT_FOUND = 5;

@Injectable()
export class FirestoreAccountRepository extends AccountRepository {
  constructor(@Inject(FIRESTORE) private readonly db: Firestore) {
    super();
  }

  private workspace(id: string) {
    return this.db.collection('workspaces').doc(id);
  }

  async listMemberships(uid: string): Promise<Membership[]> {
    const memberships = await data.listMemberships(this.db, uid);
    return memberships.map((m) => ({
      teamId: m.teamId,
      role: toRole(m.role),
      teamExists: m.teamExists,
      teamName: m.teamName,
      memberCount: m.memberCount,
    }));
  }

  lockOwnedTeam(teamId: string, ownerUid: string, now: Date): Promise<void> {
    return data.lockOwnedTeam(this.db, teamId, ownerUid, now);
  }

  async lockPersonalWorkspace(uid: string, now: Date): Promise<void> {
    const ref = this.workspace(uid);
    const deletingAt = Timestamp.fromDate(now);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) tx.update(ref, { deletingAt });
      else tx.create(ref, { ...newPersonalWorkspace(uid), deletingAt });
    });
  }

  stripeCustomerId(workspaceId: string): Promise<string | null> {
    return data.stripeCustomerId(this.db, workspaceId);
  }

  deleteOwnedTeamDoc(teamId: string, ownerUid: string): Promise<void> {
    return data.deleteOwnedTeamDoc(this.db, teamId, ownerUid);
  }

  deleteWorkspaceData(workspaceId: string): Promise<void> {
    return data.deleteWorkspaceData(this.db, workspaceId);
  }

  leaveTeam(teamId: string, uid: string): Promise<void> {
    return data.leaveTeam(this.db, teamId, uid);
  }

  async updateProfile(
    uid: string,
    profile: { displayName?: string | null; photoURL?: string | null },
  ): Promise<void> {
    const fields = Object.fromEntries(
      Object.entries(profile).filter(([, value]) => value !== undefined),
    );
    try {
      await this.db.collection('users').doc(uid).update(fields);
    } catch (err) {
      // No profile yet: /me creates it from the (already updated) Auth record.
      if ((err as { code?: unknown }).code !== NOT_FOUND) throw err;
    }
  }

  deleteProfile(uid: string): Promise<void> {
    return data.deleteProfile(this.db, uid);
  }
}

function toRole(value: unknown): TeamRole {
  return (TEAM_ROLES as readonly unknown[]).includes(value)
    ? (value as TeamRole)
    : 'member';
}
