import { AccountError, type AccountDirectory } from './accounts';
import { CompanyConflict, CompanyForbidden, type CompanyRepository } from './repository';
import {
  canCreate,
  canSeeMember,
  decisionBlock,
  isVisible,
  managerTargetMessage,
  memberShapeMessage,
} from './rules';
import {
  toPublicRequest,
  type CompanyRequest,
  type CompanyRole,
  type DecisionStatus,
  type Member,
  type PublicCompanyRequestDetail,
  type PublicRequestHistoryEntry,
} from './types';

export async function listCompanyRequests(
  repository: CompanyRepository,
  member: Member,
): Promise<CompanyRequest[]> {
  const rows = await repository.listVisible(member);
  return rows.filter((row) => isVisible(member, row));
}

export async function readCompanyRequest(
  repository: CompanyRepository,
  member: Member,
  id: number,
): Promise<CompanyRequest | null> {
  const request = await repository.findVisible(member, id);
  if (!request || !isVisible(member, request)) {
    return null;
  }
  return request;
}

export async function readCompanyRequestDetail(
  repository: CompanyRepository,
  accounts: AccountDirectory | null,
  member: Member,
  id: number,
): Promise<PublicCompanyRequestDetail | null> {
  const request = await readCompanyRequest(repository, member, id);
  if (!request) {
    return null;
  }
  const history = await repository.listHistory(member, id);
  const emails = accounts
    ? await accounts.emails(history.map((entry) => entry.actorId))
    : new Map<string, string>();
  const publicHistory: PublicRequestHistoryEntry[] = history.map((entry) => ({
    ...entry,
    actorEmail: emails.get(entry.actorId) ?? null,
  }));
  return { ...toPublicRequest(request), history: publicHistory };
}

export async function createCompanyRequest(
  repository: CompanyRepository,
  member: Member,
  label: string,
): Promise<{ type: 'ok'; request: CompanyRequest } | { type: 'forbidden' }> {
  if (!canCreate(member)) {
    return { type: 'forbidden' };
  }
  try {
    const request = await repository.insertPending(member, label);
    return { type: 'ok', request };
  } catch (error) {
    if (error instanceof CompanyForbidden) {
      return { type: 'forbidden' };
    }
    throw error;
  }
}

export async function decideCompanyRequest(
  repository: CompanyRepository,
  member: Member,
  id: number,
  status: DecisionStatus,
): Promise<
  | { type: 'ok'; request: CompanyRequest }
  | { type: 'not_found' }
  | { type: 'forbidden' }
  | { type: 'conflict' }
> {
  const request = await readCompanyRequest(repository, member, id);
  if (!request) {
    return { type: 'not_found' };
  }
  if (request.status !== 'pending') {
    return { type: 'conflict' };
  }
  if (decisionBlock(member, request)) {
    return { type: 'forbidden' };
  }

  const updated = await repository.updateStatus(member, id, status);
  if (!updated || !isVisible(member, updated)) {
    const again = await readCompanyRequest(repository, member, id);
    if (!again) {
      return { type: 'not_found' };
    }
    if (again.status !== 'pending') {
      return { type: 'conflict' };
    }
    return { type: 'forbidden' };
  }
  return { type: 'ok', request: updated };
}

export type PublicCompanyMember = Member & { email: string | null; requestCount: number };

export async function listCompanyMembers(
  repository: CompanyRepository,
  accounts: AccountDirectory | null,
  member: Member,
): Promise<PublicCompanyMember[]> {
  const rows = (await repository.listMembers(member)).filter((row) => canSeeMember(member, row));
  const [emails, counts] = await Promise.all([
    accounts ? accounts.emails(rows.map((row) => row.userId)) : Promise.resolve(new Map<string, string>()),
    repository.authoredRequestCounts(member),
  ]);
  return rows.map((row) => ({
    ...row,
    email: emails.get(row.userId) ?? null,
    requestCount: counts.get(row.userId) ?? 0,
  }));
}

export async function createCompanyMember(
  repository: CompanyRepository,
  accounts: AccountDirectory | null,
  member: Member,
  input: { email: string; password: string; role: CompanyRole; managerId: string | null },
): Promise<MemberWriteResult> {
  if (member.role !== 'admin') {
    return { type: 'forbidden', message: 'Seul un administrateur gère les membres' };
  }
  const shape = memberShapeMessage(input.role, input.managerId);
  if (shape) {
    return { type: 'invalid', message: shape };
  }
  if (!accounts) {
    return { type: 'unavailable', message: "La création de comptes n'est pas configurée" };
  }

  const company = await repository.listMembers(member);
  const managerError = managerTargetMessage(member, input.managerId, company);
  if (managerError) {
    return { type: 'invalid', message: managerError };
  }

  try {
    const existing = await accounts.findByEmail(input.email);
    if (existing) {
      const already = await repository.findMembership(existing.userId);
      if (already) {
        return { type: 'conflict', message: 'Ce compte appartient déjà à une entreprise' };
      }
      await accounts.setPassword(existing.userId, input.password);
      const created = await repository.insertMember(member, {
        userId: existing.userId,
        role: input.role,
        managerId: input.managerId,
      });
      return { type: 'ok', member: { ...created, email: input.email, requestCount: 0 } };
    }

    const account = await accounts.create(input.email, input.password);
    try {
      const created = await repository.insertMember(member, {
        userId: account.userId,
        role: input.role,
        managerId: input.managerId,
      });
      return { type: 'ok', member: { ...created, email: input.email, requestCount: 0 } };
    } catch (error) {
      await accounts.remove(account.userId).catch(() => undefined);
      return mapMemberWrite(error);
    }
  } catch (error) {
    if (error instanceof AccountError) {
      return { type: 'invalid', message: error.message };
    }
    return mapMemberWrite(error);
  }
}

export async function updateCompanyMember(
  repository: CompanyRepository,
  member: Member,
  userId: string,
  input: { role: CompanyRole; managerId: string | null },
): Promise<MemberWriteResult> {
  if (member.role !== 'admin') {
    return { type: 'forbidden', message: 'Seul un administrateur gère les membres' };
  }
  const shape = memberShapeMessage(input.role, input.managerId);
  if (shape) {
    return { type: 'invalid', message: shape };
  }

  const company = await repository.listMembers(member);
  const target = company.find((row) => row.userId === userId);
  if (!target || !canSeeMember(member, target)) {
    return { type: 'not_found' };
  }
  const managerError = managerTargetMessage(member, input.managerId, company);
  if (managerError) {
    return { type: 'invalid', message: managerError };
  }
  const guarded = guardMemberChange(company, target, input.role, 'update');
  if (guarded) {
    return guarded;
  }

  try {
    const updated = await repository.updateMember(member, userId, {
      userId,
      role: input.role,
      managerId: input.managerId,
    });
    if (!updated) {
      return { type: 'not_found' };
    }
    return { type: 'ok', member: { ...updated, email: null, requestCount: 0 } };
  } catch (error) {
    return mapMemberWrite(error);
  }
}

export async function deleteCompanyMember(
  repository: CompanyRepository,
  member: Member,
  userId: string,
): Promise<{ type: 'ok' } | { type: 'forbidden'; message: string } | { type: 'not_found' } | { type: 'conflict'; message: string }> {
  if (member.role !== 'admin') {
    return { type: 'forbidden', message: 'Seul un administrateur gère les membres' };
  }
  if (userId === member.userId) {
    return { type: 'forbidden', message: 'Vous ne pouvez pas retirer votre propre accès' };
  }
  const company = await repository.listMembers(member);
  const target = company.find((row) => row.userId === userId);
  if (!target || !canSeeMember(member, target)) {
    return { type: 'not_found' };
  }
  const guarded = guardMemberChange(company, target, null, 'delete');
  if (guarded) {
    return guarded;
  }
  try {
    const result = await repository.deleteMember(member, userId);
    if (result === 'missing') {
      return { type: 'not_found' };
    }
    return { type: 'ok' };
  } catch (error) {
    const mapped = mapMemberWrite(error);
    if (mapped.type === 'forbidden' || mapped.type === 'conflict' || mapped.type === 'not_found') {
      return mapped;
    }
    if (mapped.type === 'ok') {
      return { type: 'conflict', message: 'Retrait impossible' };
    }
    return { type: 'conflict', message: mapped.message };
  }
}

type MemberWriteResult =
  | { type: 'ok'; member: PublicCompanyMember }
  | { type: 'forbidden'; message: string }
  | { type: 'invalid'; message: string }
  | { type: 'conflict'; message: string }
  | { type: 'not_found' }
  | { type: 'unavailable'; message: string };

function guardMemberChange(
  company: readonly Member[],
  target: Member,
  nextRole: CompanyRole | null,
  action: 'update' | 'delete',
): { type: 'conflict'; message: string } | null {
  const team = company.filter((row) => row.role === 'collaborateur' && row.managerId === target.userId);
  if (target.role === 'manager' && team.length > 0 && (action === 'delete' || nextRole !== 'manager')) {
    return {
      type: 'conflict',
      message:
        action === 'delete'
          ? 'Impossible de retirer un manager qui a encore des collaborateurs'
          : "Impossible de changer le rôle d'un manager qui a encore des collaborateurs",
    };
  }
  const admins = company.filter((row) => row.role === 'admin');
  if (target.role === 'admin' && admins.length === 1 && (action === 'delete' || nextRole !== 'admin')) {
    return {
      type: 'conflict',
      message:
        action === 'delete'
          ? 'Impossible de supprimer le dernier administrateur'
          : 'Impossible de rétrograder le dernier administrateur',
    };
  }
  return null;
}

function mapMemberWrite(error: unknown): MemberWriteResult {
  if (error instanceof CompanyForbidden) {
    return { type: 'forbidden', message: 'Seul un administrateur gère les membres' };
  }
  if (error instanceof CompanyConflict) {
    return { type: 'conflict', message: error.message };
  }
  if (error instanceof AccountError) {
    return { type: 'invalid', message: error.message };
  }
  throw error;
}
