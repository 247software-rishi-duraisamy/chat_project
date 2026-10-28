import type { MemberRole } from './chat.js';

export const GROUP_NAME_MAX_LENGTH = 100;
/** The most members of one group, the owner included. */
export const GROUP_MAX_MEMBERS = 256;

export interface CreateGroupRequest {
  name: string;
  /** The other members. The creator is always a member, as the owner. */
  memberIds: string[];
}

export interface RenameGroupRequest {
  name: string;
}

export interface AddMembersRequest {
  userIds: string[];
}

/** The owner role cannot be given. It moves only when the owner leaves. */
export interface SetRoleRequest {
  role: 'admin' | 'member';
}

/** Owners and admins can rename a group and add members. */
export const canEditGroup = (actor: MemberRole): boolean => actor === 'owner' || actor === 'admin';

/** Only the owner gives or takes the admin role. */
export const canChangeRoles = (actor: MemberRole): boolean => actor === 'owner';

/** The owner can remove anyone else. An admin can remove normal members only. Leaving is always allowed. */
export function canRemoveMember(actor: MemberRole, target: MemberRole): boolean {
  if (actor === 'owner') return target !== 'owner';
  if (actor === 'admin') return target === 'member';
  return false;
}
