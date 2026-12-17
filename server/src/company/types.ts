export type CompanyRole = 'admin' | 'manager' | 'collaborateur';

export type RequestStatus = 'pending' | 'approved' | 'refused';

export type DecisionStatus = Exclude<RequestStatus, 'pending'>;

export type Member = {
  userId: string;
  companyId: number;
  companyName: string;
  role: CompanyRole;
  managerId: string | null;
};

export type CompanyRequest = {
  id: number;
  companyId: number;
  authorId: string;
  authorRole: CompanyRole;
  authorManagerId: string | null;
  label: string;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
};

export type RequestHistoryEntry = {
  id: number;
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus;
  actorId: string;
  createdAt: string;
};

export type PublicCompanyRequest = {
  id: number;
  companyId: number;
  authorId: string;
  label: string;
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
};

export type PublicRequestHistoryEntry = RequestHistoryEntry & {
  actorEmail: string | null;
};

export type PublicCompanyRequestDetail = PublicCompanyRequest & {
  history: PublicRequestHistoryEntry[];
};

export function toPublicRequest(request: CompanyRequest): PublicCompanyRequest {
  return {
    id: request.id,
    companyId: request.companyId,
    authorId: request.authorId,
    label: request.label,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  };
}
