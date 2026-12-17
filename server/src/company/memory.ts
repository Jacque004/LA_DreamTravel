import { CompanyConflict, CompanyForbidden, type CompanyRepository, type MemberDraft } from './repository';
import { canSeeMember, isVisible } from './rules';
import type { CompanyRequest, DecisionStatus, Member, RequestHistoryEntry, RequestStatus } from './types';

export type MemoryCompany = {
  repository: CompanyRepository;
  members: Member[];
  requests: CompanyRequest[];
};

type MemoryHistory = RequestHistoryEntry & { requestId: number };

export function createMemoryCompany(): MemoryCompany {
  const members: Member[] = [];
  const requests: CompanyRequest[] = [];
  const history: MemoryHistory[] = [];

  const repository: CompanyRepository = {
    async findMembership(userId) {
      const member = members.find((row) => row.userId === userId);
      return member ? { ...member } : null;
    },

    async listVisible(member) {
      return requests
        .filter((row) => isVisible(member, row))
        .map((row) => ({ ...row }))
        .sort((left, right) => left.id - right.id);
    },

    async findVisible(member, id) {
      const request = requests.find((row) => row.id === id && isVisible(member, row));
      return request ? { ...request } : null;
    },

    async listHistory(member, requestId) {
      const request = requests.find((row) => row.id === requestId && isVisible(member, row));
      if (!request) {
        return [];
      }
      return history
        .filter((entry) => entry.requestId === requestId)
        .sort((left, right) => left.id - right.id)
        .map((entry) => ({
          id: entry.id,
          fromStatus: entry.fromStatus,
          toStatus: entry.toStatus,
          actorId: entry.actorId,
          createdAt: entry.createdAt,
        }));
    },

    async insertPending(member, label) {
      const now = new Date().toISOString();
      const request: CompanyRequest = {
        id: requests.reduce((max, row) => Math.max(max, row.id), 0) + 1,
        companyId: member.companyId,
        authorId: member.userId,
        authorRole: member.role,
        authorManagerId: member.managerId,
        label,
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };
      requests.push(request);
      remember(request.id, null, 'pending', member.userId, now);
      return { ...request };
    },

    async updateStatus(member, id, status: DecisionStatus) {
      const request = requests.find((row) => row.id === id && isVisible(member, row));
      if (!request || request.status !== 'pending') {
        return null;
      }
      const decidedAt = new Date().toISOString();
      remember(request.id, request.status, status, member.userId, decidedAt);
      request.status = status;
      request.updatedAt = decidedAt;
      return { ...request };
    },

    async listMembers(actor) {
      return members
        .filter((row) => canSeeMember(actor, row))
        .map((row) => ({ ...row }))
        .sort((left, right) => left.userId.localeCompare(right.userId));
    },

    async authoredRequestCounts(actor) {
      const counts = new Map<string, number>();
      for (const request of requests) {
        if (!isVisible(actor, request)) {
          continue;
        }
        counts.set(request.authorId, (counts.get(request.authorId) ?? 0) + 1);
      }
      return counts;
    },

    async insertMember(actor, draft: MemberDraft) {
      if (actor.role !== 'admin') {
        throw new CompanyForbidden();
      }
      if (members.some((row) => row.userId === draft.userId)) {
        throw new CompanyConflict('Ce compte appartient déjà à une entreprise');
      }
      const created: Member = {
        userId: draft.userId,
        companyId: actor.companyId,
        companyName: actor.companyName,
        role: draft.role,
        managerId: draft.managerId,
      };
      members.push(created);
      return { ...created };
    },

    async updateMember(actor, userId, draft) {
      const current = members.find((row) => row.userId === userId && canSeeMember(actor, row));
      if (!current) {
        return null;
      }
      current.role = draft.role;
      current.managerId = draft.managerId;
      return { ...current };
    },

    async deleteMember(actor, userId) {
      const index = members.findIndex((row) => row.userId === userId && canSeeMember(actor, row));
      if (index < 0) {
        return 'missing';
      }
      for (let cursor = requests.length - 1; cursor >= 0; cursor -= 1) {
        const request = requests[cursor];
        if (request.authorId === userId && request.companyId === actor.companyId) {
          const removedId = request.id;
          requests.splice(cursor, 1);
          for (let step = history.length - 1; step >= 0; step -= 1) {
            if (history[step]?.requestId === removedId) {
              history.splice(step, 1);
            }
          }
        }
      }
      members.splice(index, 1);
      return 'deleted';
    },
  };

  function remember(
    requestId: number,
    fromStatus: RequestStatus | null,
    toStatus: RequestStatus,
    actorId: string,
    createdAt: string,
  ): void {
    history.push({
      id: history.reduce((max, entry) => Math.max(max, entry.id), 0) + 1,
      requestId,
      fromStatus,
      toStatus,
      actorId,
      createdAt,
    });
  }

  return { repository, members, requests };
}
