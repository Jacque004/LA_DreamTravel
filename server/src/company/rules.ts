import type { CompanyRequest, CompanyRole, Member } from './types';

export function canCreate(member: Member): boolean {
  return member.role === 'manager' || member.role === 'collaborateur';
}

export function isVisible(member: Member, request: CompanyRequest): boolean {
  if (request.companyId !== member.companyId) {
    return false;
  }
  if (member.role === 'admin' || request.authorId === member.userId) {
    return true;
  }
  return (
    member.role === 'manager' &&
    request.authorRole === 'collaborateur' &&
    request.authorManagerId === member.userId
  );
}

export function canSeeMember(actor: Member, other: Member): boolean {
  if (other.companyId !== actor.companyId) {
    return false;
  }
  if (actor.role === 'admin' || other.userId === actor.userId) {
    return true;
  }
  return actor.role === 'manager' && other.role === 'collaborateur' && other.managerId === actor.userId;
}

export function memberShapeMessage(role: CompanyRole, managerId: string | null): string | null {
  if (role === 'collaborateur' && !managerId) {
    return 'Un collaborateur a un manager';
  }
  if (role !== 'collaborateur' && managerId) {
    return 'Seul un collaborateur a un manager';
  }
  return null;
}

export function managerTargetMessage(
  actor: Member,
  managerId: string | null,
  company: readonly Member[],
): string | null {
  if (!managerId) {
    return null;
  }
  const manager = company.find((row) => row.userId === managerId);
  if (!manager || manager.companyId !== actor.companyId || manager.role !== 'manager') {
    return 'Le manager doit être un manager de la même entreprise';
  }
  return null;
}

/** Null quand le membre peut décider cette demande encore en attente. */
export function decisionBlock(member: Member, request: CompanyRequest): 'own' | 'role' | 'author' | null {
  if (request.authorId === member.userId || member.role === 'collaborateur') {
    return request.authorId === member.userId ? 'own' : 'role';
  }
  if (member.role === 'admin') {
    return request.authorRole === 'manager' ? null : 'author';
  }
  if (
    request.authorRole === 'collaborateur' &&
    request.authorManagerId === member.userId
  ) {
    return null;
  }
  return 'author';
}
