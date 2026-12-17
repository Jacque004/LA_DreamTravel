import request from 'supertest';
import { createApp } from '../src/app';
import type { AccountDirectory } from '../src/company/accounts';
import { createMemoryCompany } from '../src/company/memory';
import type { CompanyRequest, Member } from '../src/company/types';

const NORD = 1;
const SUD = 2;

const ADMIN_A = '10000000-0000-4000-8000-000000000001';
const MANAGER_A = '10000000-0000-4000-8000-000000000002';
const COLLAB_A = '10000000-0000-4000-8000-000000000003';
const MANAGER_A2 = '10000000-0000-4000-8000-000000000004';
const COLLAB_A2 = '10000000-0000-4000-8000-000000000005';
const MANAGER_B = '20000000-0000-4000-8000-000000000002';
const COLLAB_B = '20000000-0000-4000-8000-000000000003';
const GHOST = '30000000-0000-4000-8000-000000000001';

const TOKENS: Record<string, string> = {
  'admin-a': ADMIN_A,
  'manager-a': MANAGER_A,
  'collab-a': COLLAB_A,
  'manager-a2': MANAGER_A2,
  'collab-b': COLLAB_B,
  ghost: GHOST,
};

function member(
  userId: string,
  companyId: number,
  companyName: string,
  role: Member['role'],
  managerId: string | null,
): Member {
  return { userId, companyId, companyName, role, managerId };
}

function stored(
  id: number,
  companyId: number,
  authorId: string,
  authorRole: Member['role'],
  authorManagerId: string | null,
  label: string,
): CompanyRequest {
  return {
    id,
    companyId,
    authorId,
    authorRole,
    authorManagerId,
    label,
    status: 'pending',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
  };
}

function buildApp() {
  const company = createMemoryCompany();
  company.members.push(
    member(ADMIN_A, NORD, 'Nord Voyages', 'admin', null),
    member(MANAGER_A, NORD, 'Nord Voyages', 'manager', null),
    member(COLLAB_A, NORD, 'Nord Voyages', 'collaborateur', MANAGER_A),
    member(MANAGER_A2, NORD, 'Nord Voyages', 'manager', null),
    member(COLLAB_A2, NORD, 'Nord Voyages', 'collaborateur', MANAGER_A2),
    member(MANAGER_B, SUD, 'Sud Évasions', 'manager', null),
    member(COLLAB_B, SUD, 'Sud Évasions', 'collaborateur', MANAGER_B),
  );
  company.requests.push(
    stored(1, NORD, COLLAB_A, 'collaborateur', MANAGER_A, 'Demande collaborateur'),
    stored(2, NORD, COLLAB_A2, 'collaborateur', MANAGER_A2, 'Demande autre équipe'),
    stored(3, NORD, MANAGER_A, 'manager', null, 'Demande manager'),
    stored(4, NORD, ADMIN_A, 'admin', null, 'Demande admin'),
    stored(5, SUD, COLLAB_B, 'collaborateur', MANAGER_B, 'Demande autre entreprise'),
  );
  const accounts = createAccounts();

  const app = createApp({
    agent: async () => false,
    company: {
      repository: company.repository,
      verify: async (token) => TOKENS[token] ?? null,
      accounts,
    },
  });

  return { app, company, accounts };
}

function auth(token: string): string {
  return `Bearer ${token}`;
}

function createAccounts(): AccountDirectory & { created: string[] } {
  const emails = new Map<string, string>();
  const created: string[] = [];
  let sequence = 0;

  return {
    created,
    async findByEmail(email) {
      for (const [userId, known] of emails) {
        if (known === email) {
          return { userId };
        }
      }
      return null;
    },
    async create(email) {
      sequence += 1;
      const userId = `40000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
      emails.set(userId, email);
      created.push(userId);
      return { userId };
    },
    async setPassword() {
      return undefined;
    },
    async remove(userId) {
      emails.delete(userId);
      const index = created.indexOf(userId);
      if (index >= 0) {
        created.splice(index, 1);
      }
    },
    async emails(userIds) {
      const map = new Map<string, string>();
      for (const userId of userIds) {
        const email = emails.get(userId);
        if (email) {
          map.set(userId, email);
        }
      }
      return map;
    },
  };
}

describe('espace entreprise', () => {
  it("refuse l'accès sans membre reconnu", async () => {
    const { app } = buildApp();

    const missing = await request(app).get('/api/company/me');
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: 'Authentification requise' });

    const invalid = await request(app).get('/api/company/me').set('Authorization', auth('inconnu'));
    expect(invalid.status).toBe(401);

    const ghost = await request(app).get('/api/company/me').set('Authorization', auth('ghost'));
    expect(ghost.status).toBe(403);
    expect(ghost.body).toEqual({ error: "Accès réservé aux membres d'une entreprise" });

    const closed = await request(createApp({ company: null })).get('/api/company/me');
    expect(closed.status).toBe(503);
  });

  it('présente le membre et isole les demandes selon le rôle', async () => {
    const { app } = buildApp();

    const me = await request(app).get('/api/company/me').set('Authorization', auth('collab-a'));
    expect(me.status).toBe(200);
    expect(me.body).toEqual({
      userId: COLLAB_A,
      companyId: NORD,
      companyName: 'Nord Voyages',
      role: 'collaborateur',
      managerId: MANAGER_A,
    });

    const collab = await request(app).get('/api/company/requests').set('Authorization', auth('collab-a'));
    expect(collab.status).toBe(200);
    expect(collab.body.requests.map((row: { label: string }) => row.label)).toEqual(['Demande collaborateur']);

    const manager = await request(app).get('/api/company/requests').set('Authorization', auth('manager-a'));
    expect(manager.body.requests.map((row: { id: number }) => row.id)).toEqual([1, 3]);

    const admin = await request(app).get('/api/company/requests').set('Authorization', auth('admin-a'));
    expect(admin.body.requests.map((row: { id: number }) => row.id)).toEqual([1, 2, 3, 4]);

    const otherCompany = await request(app).get('/api/company/requests/5').set('Authorization', auth('admin-a'));
    expect(otherCompany.status).toBe(404);

    const otherTeam = await request(app).get('/api/company/requests/2').set('Authorization', auth('manager-a'));
    expect(otherTeam.status).toBe(404);

    const own = await request(app).get('/api/company/requests/1').set('Authorization', auth('collab-a'));
    expect(own.status).toBe(200);
    expect(own.body.label).toBe('Demande collaborateur');
  });

  it('réserve la création au manager et au collaborateur', async () => {
    const { app, company } = buildApp();

    const admin = await request(app)
      .post('/api/company/requests')
      .set('Authorization', auth('admin-a'))
      .send({ label: 'Nouvelle demande', authorId: COLLAB_A });
    expect(admin.status).toBe(403);
    expect(company.requests).toHaveLength(5);

    const blank = await request(app)
      .post('/api/company/requests')
      .set('Authorization', auth('collab-a'))
      .send({ label: '   ' });
    expect(blank.status).toBe(400);

    const created = await request(app)
      .post('/api/company/requests')
      .set('Authorization', auth('collab-a'))
      .send({ label: '  Voyage client  ', authorId: MANAGER_A, status: 'approved' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      authorId: COLLAB_A,
      companyId: NORD,
      label: 'Voyage client',
      status: 'pending',
    });

    const listed = await request(app).get('/api/company/requests').set('Authorization', auth('collab-a'));
    expect(listed.body.requests.map((row: { label: string }) => row.label)).toEqual([
      'Demande collaborateur',
      'Voyage client',
    ]);
  });

  it('applique la matrice de décision et fige une demande décidée', async () => {
    const { app, company } = buildApp();

    const ownCollab = await request(app)
      .post('/api/company/requests/1/decision')
      .set('Authorization', auth('collab-a'))
      .send({ status: 'approved' });
    expect(ownCollab.status).toBe(403);

    const ownManager = await request(app)
      .post('/api/company/requests/3/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'refused' });
    expect(ownManager.status).toBe(403);

    const ownAdmin = await request(app)
      .post('/api/company/requests/4/decision')
      .set('Authorization', auth('admin-a'))
      .send({ status: 'approved' });
    expect(ownAdmin.status).toBe(403);

    const otherTeam = await request(app)
      .post('/api/company/requests/2/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'approved' });
    expect(otherTeam.status).toBe(404);

    const adminOnCollab = await request(app)
      .post('/api/company/requests/1/decision')
      .set('Authorization', auth('admin-a'))
      .send({ status: 'refused' });
    expect(adminOnCollab.status).toBe(403);

    const otherCompany = await request(app)
      .post('/api/company/requests/5/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'approved' });
    expect(otherCompany.status).toBe(404);

    const invalid = await request(app)
      .post('/api/company/requests/1/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'pending' });
    expect(invalid.status).toBe(400);

    expect(company.requests.map((row) => row.status)).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
      'pending',
    ]);

    const approved = await request(app)
      .post('/api/company/requests/1/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'approved' });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');

    const again = await request(app)
      .post('/api/company/requests/1/decision')
      .set('Authorization', auth('manager-a'))
      .send({ status: 'refused' });
    expect(again.status).toBe(409);
    expect(company.requests[0]?.status).toBe('approved');

    const refused = await request(app)
      .post('/api/company/requests/3/decision')
      .set('Authorization', auth('admin-a'))
      .send({ status: 'refused' });
    expect(refused.status).toBe(200);
    expect(refused.body.status).toBe('refused');

    const frozen = await request(app)
      .post('/api/company/requests/3/decision')
      .set('Authorization', auth('admin-a'))
      .send({ status: 'approved' });
    expect(frozen.status).toBe(409);
    expect(company.requests[2]?.status).toBe('refused');
  });

  it("laisse l'administrateur gérer les membres de son entreprise", async () => {
    const { app, company, accounts } = buildApp();

    const collabList = await request(app).get('/api/company/members').set('Authorization', auth('collab-a'));
    expect(collabList.status).toBe(200);
    expect(collabList.body.members.map((row: { userId: string }) => row.userId)).toEqual([COLLAB_A]);

    const managerList = await request(app).get('/api/company/members').set('Authorization', auth('manager-a'));
    expect(managerList.body.members.map((row: { userId: string }) => row.userId).sort()).toEqual(
      [COLLAB_A, MANAGER_A].sort(),
    );

    const adminList = await request(app).get('/api/company/members').set('Authorization', auth('admin-a'));
    expect(adminList.body.members.map((row: { userId: string }) => row.userId)).not.toContain(COLLAB_B);

    const refused = await request(app)
      .post('/api/company/members')
      .set('Authorization', auth('collab-a'))
      .send({ email: 'nouveau@example.com', password: 'motdepasse', role: 'collaborateur', managerId: MANAGER_A });
    expect(refused.status).toBe(403);

    const missingManager = await request(app)
      .post('/api/company/members')
      .set('Authorization', auth('admin-a'))
      .send({ email: 'nouveau@example.com', password: 'motdepasse', role: 'collaborateur' });
    expect(missingManager.status).toBe(400);

    const otherManager = await request(app)
      .post('/api/company/members')
      .set('Authorization', auth('admin-a'))
      .send({
        email: 'nouveau@example.com',
        password: 'motdepasse',
        role: 'collaborateur',
        managerId: MANAGER_B,
      });
    expect(otherManager.status).toBe(400);

    const created = await request(app)
      .post('/api/company/members')
      .set('Authorization', auth('admin-a'))
      .send({
        email: 'Nouveau@example.com',
        password: 'motdepasse',
        role: 'collaborateur',
        managerId: MANAGER_A,
      });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      email: 'nouveau@example.com',
      role: 'collaborateur',
      companyId: NORD,
      managerId: MANAGER_A,
    });
    expect(created.body.password).toBeUndefined();

    const duplicate = await request(app)
      .post('/api/company/members')
      .set('Authorization', auth('admin-a'))
      .send({
        email: 'nouveau@example.com',
        password: 'motdepasse',
        role: 'manager',
      });
    expect(duplicate.status).toBe(409);
    expect(accounts.created).toHaveLength(1);

    const droppedNew = await request(app)
      .delete(`/api/company/members/${created.body.userId}`)
      .set('Authorization', auth('admin-a'));
    expect(droppedNew.status).toBe(200);

    const keepTeam = await request(app)
      .patch(`/api/company/members/${MANAGER_A}`)
      .set('Authorization', auth('admin-a'))
      .send({ role: 'admin' });
    expect(keepTeam.status).toBe(409);
    expect(company.members.find((row) => row.userId === MANAGER_A)?.role).toBe('manager');

    const keepAdmin = await request(app)
      .delete(`/api/company/members/${ADMIN_A}`)
      .set('Authorization', auth('admin-a'));
    expect(keepAdmin.status).toBe(403);

    const removed = await request(app)
      .delete(`/api/company/members/${COLLAB_A}`)
      .set('Authorization', auth('admin-a'));
    expect(removed.status).toBe(200);
    expect(company.requests.some((row) => row.authorId === COLLAB_A)).toBe(false);

    const promoted = await request(app)
      .patch(`/api/company/members/${MANAGER_A}`)
      .set('Authorization', auth('admin-a'))
      .send({ role: 'admin' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.role).toBe('admin');

    const demoted = await request(app)
      .patch(`/api/company/members/${ADMIN_A}`)
      .set('Authorization', auth('admin-a'))
      .send({ role: 'manager' });
    expect(demoted.status).toBe(200);

    const lastAdmin = await request(app)
      .patch(`/api/company/members/${MANAGER_A}`)
      .set('Authorization', auth('manager-a'))
      .send({ role: 'manager' });
    expect(lastAdmin.status).toBe(409);
    expect(company.members.some((row) => row.userId === MANAGER_A && row.role === 'admin')).toBe(true);
  });

  it("donne l'historique d'une demande visible et le cache aux autres", async () => {
    const { app } = buildApp();

    const created = await request(app)
      .post('/api/company/requests')
      .set('Authorization', auth('collab-a'))
      .send({ label: 'Voyage Lyon' });
    expect(created.status).toBe(201);

    const detail = await request(app)
      .get(`/api/company/requests/${created.body.id}`)
      .set('Authorization', auth('collab-a'));
    expect(detail.status).toBe(200);
    expect(detail.body.history).toEqual([
      expect.objectContaining({
        fromStatus: null,
        toStatus: 'pending',
        actorId: COLLAB_A,
        actorEmail: null,
      }),
    ]);

    const approved = await request(app)
      .post(`/api/company/requests/${created.body.id}/decision`)
      .set('Authorization', auth('manager-a'))
      .send({ status: 'approved' });
    expect(approved.status).toBe(200);

    const after = await request(app)
      .get(`/api/company/requests/${created.body.id}`)
      .set('Authorization', auth('collab-a'));
    expect(after.body.history.map((entry: { toStatus: string; actorId: string }) => ({
      toStatus: entry.toStatus,
      actorId: entry.actorId,
    }))).toEqual([
      { toStatus: 'pending', actorId: COLLAB_A },
      { toStatus: 'approved', actorId: MANAGER_A },
    ]);

    const hidden = await request(app)
      .get(`/api/company/requests/${created.body.id}`)
      .set('Authorization', auth('collab-b'));
    expect(hidden.status).toBe(404);
    expect(hidden.body.history).toBeUndefined();
  });
});
