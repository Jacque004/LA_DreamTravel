import type { Pool } from 'pg';
import { CompanyConflict, CompanyForbidden, type CompanyRepository, type MemberDraft } from './repository';
import { withMemberSession } from './session';
import type {
  CompanyRequest,
  CompanyRole,
  DecisionStatus,
  Member,
  RequestHistoryEntry,
  RequestStatus,
} from './types';

type MemberRow = {
  user_id: string;
  company_id: string;
  company_name: string;
  role: string;
  manager_id: string | null;
};

type HistoryRow = {
  id: string;
  from_status: string | null;
  to_status: string;
  actor_id: string;
  created_at: Date | string;
};

type RequestRow = {
  id: string;
  company_id: string;
  author_id: string;
  author_role: string;
  author_manager_id: string | null;
  label: string;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
};

const REQUEST_SQL = `
  select
    r.id::text as id,
    r.company_id::text as company_id,
    r.author_id::text as author_id,
    a.role as author_role,
    a.manager_id::text as author_manager_id,
    r.label,
    r.status,
    r.created_at,
    r.updated_at
  from public.booking_requests r
  join public.memberships a
    on a.company_id = r.company_id
   and a.user_id = r.author_id
`;

const MEMBER_SQL = `
  select
    m.user_id::text as user_id,
    m.company_id::text as company_id,
    c.name as company_name,
    m.role,
    m.manager_id::text as manager_id
  from public.memberships m
  join public.companies c on c.id = m.company_id
`;

export function createPostgresCompanyRepository(pool: Pool): CompanyRepository {
  return {
    async findMembership(userId) {
      const result = await pool.query<MemberRow>(
        `
        select
          m.user_id::text as user_id,
          m.company_id::text as company_id,
          c.name as company_name,
          m.role,
          m.manager_id::text as manager_id
        from public.memberships m
        join public.companies c on c.id = m.company_id
        where m.user_id = $1::uuid
        `,
        [userId],
      );
      const row = result.rows[0];
      return row ? mapMember(row) : null;
    },

    listVisible(member) {
      return withMemberSession(pool, member.userId, async (client) => {
        const result = await client.query<RequestRow>(`${REQUEST_SQL} order by r.id`);
        return result.rows.map(mapRequest);
      });
    },

    findVisible(member, id) {
      return withMemberSession(pool, member.userId, async (client) => {
        const result = await client.query<RequestRow>(`${REQUEST_SQL} where r.id = $1::bigint`, [id]);
        const row = result.rows[0];
        return row ? mapRequest(row) : null;
      });
    },

    listHistory(member, requestId) {
      return withMemberSession(pool, member.userId, async (client) => {
        const result = await client.query<HistoryRow>(
          `
          select
            h.id::text as id,
            h.from_status,
            h.to_status,
            h.actor_id::text as actor_id,
            h.created_at
          from public.booking_request_history h
          where h.request_id = $1::bigint
          order by h.id
          `,
          [requestId],
        );
        return result.rows.map(mapHistory);
      });
    },

    insertPending(member, label) {
      return withMemberSession(pool, member.userId, async (client) => {
        let inserted: { rows: Array<{ id: string }> };
        try {
          inserted = await client.query<{ id: string }>(
            `
            insert into public.booking_requests (company_id, author_id, label)
            values ($1::bigint, $2::uuid, $3)
            returning id::text as id
            `,
            [member.companyId, member.userId, label],
          );
        } catch (error) {
          if (pgCode(error) === '42501') {
            throw new CompanyForbidden();
          }
          throw error;
        }
        const id = inserted.rows[0]?.id;
        if (!id) {
          throw new CompanyForbidden();
        }
        const result = await client.query<RequestRow>(`${REQUEST_SQL} where r.id = $1::bigint`, [id]);
        const row = result.rows[0];
        if (!row) {
          throw new CompanyForbidden();
        }
        return mapRequest(row);
      });
    },

    updateStatus(member, id, status: DecisionStatus) {
      return withMemberSession(pool, member.userId, async (client) => {
        const updated = await client.query(
          `
          update public.booking_requests
          set status = $2
          where id = $1::bigint
            and status = 'pending'
          `,
          [id, status],
        );
        if ((updated.rowCount ?? 0) !== 1) {
          return null;
        }
        const result = await client.query<RequestRow>(`${REQUEST_SQL} where r.id = $1::bigint`, [id]);
        const row = result.rows[0];
        return row ? mapRequest(row) : null;
      });
    },

    listMembers(actor) {
      return withMemberSession(pool, actor.userId, async (client) => {
        const result = await client.query<MemberRow>(`${MEMBER_SQL} order by m.user_id`);
        return result.rows.map(mapMember);
      });
    },

    authoredRequestCounts(actor) {
      return withMemberSession(pool, actor.userId, async (client) => {
        const result = await client.query<{ author_id: string; total: number }>(
          `
          select r.author_id::text as author_id, count(*)::int as total
          from public.booking_requests r
          group by r.author_id
          `,
        );
        const counts = new Map<string, number>();
        for (const row of result.rows) {
          counts.set(row.author_id, row.total);
        }
        return counts;
      });
    },

    insertMember(actor, draft: MemberDraft) {
      return withMemberSession(pool, actor.userId, async (client) => {
        try {
          await client.query(
            `
            insert into public.memberships (user_id, company_id, role, manager_id)
            values ($1::uuid, $2::bigint, $3, $4::uuid)
            `,
            [draft.userId, actor.companyId, draft.role, draft.managerId],
          );
        } catch (error) {
          raiseMembershipError(error);
        }
        const result = await client.query<MemberRow>(`${MEMBER_SQL} where m.user_id = $1::uuid`, [
          draft.userId,
        ]);
        const row = result.rows[0];
        if (!row) {
          throw new CompanyForbidden();
        }
        return mapMember(row);
      });
    },

    updateMember(actor, userId, draft) {
      return withMemberSession(pool, actor.userId, async (client) => {
        try {
          const updated = await client.query(
            `
            update public.memberships
            set role = $2, manager_id = $3::uuid
            where user_id = $1::uuid
            `,
            [userId, draft.role, draft.managerId],
          );
          if ((updated.rowCount ?? 0) !== 1) {
            return null;
          }
        } catch (error) {
          raiseMembershipError(error);
        }
        const result = await client.query<MemberRow>(`${MEMBER_SQL} where m.user_id = $1::uuid`, [userId]);
        const row = result.rows[0];
        return row ? mapMember(row) : null;
      });
    },

    deleteMember(actor, userId) {
      return withMemberSession(pool, actor.userId, async (client) => {
        try {
          const owner = await client.query<{ session_user: string }>('select session_user');
          const role = owner.rows[0]?.session_user;
          if (!role) {
            throw new Error('Rôle de session absent');
          }
          await client.query('select set_config($1, $2, true)', ['role', role]);
          await client.query(
            `
            delete from public.booking_requests
            where author_id = $1::uuid
              and company_id = $2::bigint
            `,
            [userId, actor.companyId],
          );
          await client.query('select set_config($1, $2, true)', ['role', 'authenticated']);
          const deleted = await client.query(
            `delete from public.memberships where user_id = $1::uuid`,
            [userId],
          );
          return (deleted.rowCount ?? 0) === 1 ? 'deleted' : 'missing';
        } catch (error) {
          raiseMembershipError(error);
        }
      });
    },
  };
}

function mapMember(row: MemberRow): Member {
  return {
    userId: row.user_id,
    companyId: asId(row.company_id),
    companyName: row.company_name,
    role: asRole(row.role),
    managerId: row.manager_id,
  };
}

function mapHistory(row: HistoryRow): RequestHistoryEntry {
  return {
    id: asId(row.id),
    fromStatus: row.from_status === null ? null : asStatus(row.from_status),
    toStatus: asStatus(row.to_status),
    actorId: row.actor_id,
    createdAt: asTimestamp(row.created_at),
  };
}

function mapRequest(row: RequestRow): CompanyRequest {
  return {
    id: asId(row.id),
    companyId: asId(row.company_id),
    authorId: row.author_id,
    authorRole: asRole(row.author_role),
    authorManagerId: row.author_manager_id,
    label: row.label,
    status: asStatus(row.status),
    createdAt: asTimestamp(row.created_at),
    updatedAt: asTimestamp(row.updated_at),
  };
}

function asId(value: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id)) {
    throw new Error('Identifiant invalide');
  }
  return id;
}

function asRole(value: string): CompanyRole {
  if (value === 'admin' || value === 'manager' || value === 'collaborateur') {
    return value;
  }
  throw new Error('Rôle inconnu');
}

function asStatus(value: string): RequestStatus {
  if (value === 'pending' || value === 'approved' || value === 'refused') {
    return value;
  }
  throw new Error('Statut inconnu');
}

function asTimestamp(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function pgConstraint(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'constraint' in error && typeof error.constraint === 'string') {
    return error.constraint;
  }
  return null;
}

function pgCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return null;
}

function raiseMembershipError(error: unknown): never {
  const code = pgCode(error);
  if (code === '42501') {
    throw new CompanyForbidden();
  }
  if (code === 'P0001') {
    throw new CompanyConflict(pgMessage(error));
  }
  if (code === '23505') {
    throw new CompanyConflict('Ce compte appartient déjà à une entreprise');
  }
  if (code === '23503' && pgConstraint(error) === 'booking_requests_author_fkey') {
    throw new CompanyConflict('Impossible de retirer un membre qui a encore des demandes');
  }
  if (code === '23503' || code === '23514') {
    throw new CompanyConflict('Le manager doit être un manager de la même entreprise');
  }
  throw error instanceof Error ? error : new Error('Écriture du membre impossible');
}

function pgMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return 'Opération refusée';
}
