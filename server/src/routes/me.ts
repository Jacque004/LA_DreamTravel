import { Router, type Request } from 'express';
import type { IdentityVerifier } from '../auth/identity';
import type { CompanyAccess } from './company';

export function createMeRouter(
  verify: IdentityVerifier | null,
  resolveCompany: () => CompanyAccess | null,
): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    if (!verify) {
      res.status(503).json({ error: "L'authentification n'est pas configurée" });
      return;
    }
    const token = bearer(req);
    if (!token) {
      res.status(401).json({ error: 'Authentification requise' });
      return;
    }

    verify(token)
      .then(async (user) => {
        if (!user) {
          res.status(401).json({ error: 'Authentification requise' });
          return;
        }
        if (user.agent) {
          res.status(200).json({ role: 'agent' });
          return;
        }
        const access = resolveCompany();
        if (!access) {
          res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
          return;
        }
        const member = await access.repository.findMembership(user.userId);
        if (!member) {
          res.status(200).json({ role: null });
          return;
        }
        res.status(200).json({
          role: member.role,
          userId: member.userId,
          companyId: member.companyId,
          companyName: member.companyName,
          managerId: member.managerId,
        });
      })
      .catch(next);
  });

  return router;
}

function bearer(req: Request): string | null {
  const header = req.header('authorization') ?? '';
  const match = /^Bearer\s+(\S+)/i.exec(header);
  return match?.[1] ?? null;
}
