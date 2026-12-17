import type { CompanyRequest, CompanyRole, DecisionStatus, Member, RequestHistoryEntry } from './types';

export class CompanyForbidden extends Error {
  constructor() {
    super('Interdit');
    this.name = 'CompanyForbidden';
  }
}

export class CompanyConflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CompanyConflict';
  }
}

export type MemberDraft = {
  userId: string;
  role: CompanyRole;
  managerId: string | null;
};

export type CompanyRepository = {
  findMembership(userId: string): Promise<Member | null>;
  listVisible(member: Member): Promise<CompanyRequest[]>;
  findVisible(member: Member, id: number): Promise<CompanyRequest | null>;
  listHistory(member: Member, requestId: number): Promise<RequestHistoryEntry[]>;
  insertPending(member: Member, label: string): Promise<CompanyRequest>;
  updateStatus(member: Member, id: number, status: DecisionStatus): Promise<CompanyRequest | null>;
  listMembers(actor: Member): Promise<Member[]>;
  authoredRequestCounts(actor: Member): Promise<Map<string, number>>;
  insertMember(actor: Member, draft: MemberDraft): Promise<Member>;
  updateMember(actor: Member, userId: string, draft: MemberDraft): Promise<Member | null>;
  deleteMember(actor: Member, userId: string): Promise<'deleted' | 'missing'>;
};
