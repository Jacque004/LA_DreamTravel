import request from 'supertest';
import { createApp } from '../src/app';
import { createMemoryCompany } from '../src/company/memory';
import type { CompanyAccess } from '../src/routes/company';
import type { IdentityVerifier } from '../src/auth/identity';

const ADMIN = '10000000-0000-4000-8000-000000000001';
const MANAGER = '10000000-0000-4000-8000-000000000002';
const COLLAB = '10000000-0000-4000-8000-000000000003';
const GHOST = '30000000-0000-4000-8000-000000000001';
const AGENT = '40000000-0000-4000-8000-000000000099';

function companyAccess(): CompanyAccess {
  const company = createMemoryCompany();
  company.members.push(
    { userId: ADMIN, companyId: 1, companyName: 'Nord Voyages', role: 'admin', managerId: null },
    { userId: MANAGER, companyId: 1, companyName: 'Nord Voyages', role: 'manager', managerId: null },
    { userId: COLLAB, companyId: 1, companyName: 'Nord Voyages', role: 'collaborateur', managerId: MANAGER },
  );
  return {
    repository: company.repository,
    verify: async () => null,
    accounts: null,
  };
}

function identity(users: Record<string, { userId: string; agent: boolean }>): IdentityVerifier {
  return async (token) => users[token] ?? null;
}

describe('GET /api/me', () => {
  const users = {
    admin: { userId: ADMIN, agent: false },
    manager: { userId: MANAGER, agent: false },
    collab: { userId: COLLAB, agent: false },
    ghost: { userId: GHOST, agent: false },
    agent: { userId: AGENT, agent: true },
    'agent-membre': { userId: ADMIN, agent: true },
  };

  function app() {
    return createApp({
      agent: async () => false,
      company: companyAccess(),
      identity: identity(users),
    });
  }

  it('refuse un jeton absent ou inconnu', async () => {
    const missing = await request(app()).get('/api/me');
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: 'Authentification requise' });

    const unknown = await request(app()).get('/api/me').set('Authorization', 'Bearer inconnu');
    expect(unknown.status).toBe(401);
  });

  it("oriente l'agent, l'admin, le manager et le collaborateur", async () => {
    const agent = await request(app()).get('/api/me').set('Authorization', 'Bearer agent');
    expect(agent.status).toBe(200);
    expect(agent.body).toEqual({ role: 'agent' });

    const admin = await request(app()).get('/api/me').set('Authorization', 'Bearer admin');
    expect(admin.status).toBe(200);
    expect(admin.body).toMatchObject({ role: 'admin', companyName: 'Nord Voyages' });

    const manager = await request(app()).get('/api/me').set('Authorization', 'Bearer manager');
    expect(manager.body).toMatchObject({ role: 'manager', companyName: 'Nord Voyages' });

    const collab = await request(app()).get('/api/me').set('Authorization', 'Bearer collab');
    expect(collab.body).toMatchObject({
      role: 'collaborateur',
      companyName: 'Nord Voyages',
      managerId: MANAGER,
    });
  });

  it("donne la priorité au rôle agent même si une entreprise existe", async () => {
    const response = await request(app()).get('/api/me').set('Authorization', 'Bearer agent-membre');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ role: 'agent' });
  });

  it('signale un compte connecté sans rôle', async () => {
    const response = await request(app()).get('/api/me').set('Authorization', 'Bearer ghost');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ role: null });
  });

  it("reste disponible pour un agent quand l'entreprise n'est pas configurée", async () => {
    const response = await request(
      createApp({
        agent: async () => false,
        company: null,
        identity: async () => ({ userId: AGENT, agent: true }),
      }),
    )
      .get('/api/me')
      .set('Authorization', 'Bearer jeton');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ role: 'agent' });
  });

  it("refuse de deviner un rôle entreprise sans base", async () => {
    const response = await request(
      createApp({
        agent: async () => false,
        company: null,
        identity: async () => ({ userId: ADMIN, agent: false }),
      }),
    )
      .get('/api/me')
      .set('Authorization', 'Bearer jeton');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "L'espace entreprise n'est pas configuré" });
  });

  it("répond 503 quand l'authentification n'est pas configurée", async () => {
    const response = await request(createApp({ identity: null, company: null, agent: async () => false })).get(
      '/api/me',
    );
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: "L'authentification n'est pas configurée" });
  });
});
