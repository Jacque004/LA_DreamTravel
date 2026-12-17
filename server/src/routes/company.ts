import { Router, type NextFunction, type Request, type Response } from 'express';
import { z, ZodError } from 'zod';
import type { MemberVerifier } from '../auth/member';
import {
  createCompanyMember,
  createCompanyRequest,
  decideCompanyRequest,
  deleteCompanyMember,
  listCompanyMembers,
  listCompanyRequests,
  readCompanyRequestDetail,
  updateCompanyMember,
} from '../company/access';
import type { AccountDirectory } from '../company/accounts';
import type { CompanyRepository } from '../company/repository';
import { toPublicRequest, type Member } from '../company/types';

export type CompanyAccess = {
  repository: CompanyRepository;
  verify: MemberVerifier;
  accounts: AccountDirectory | null;
};

const labelSchema = z.object({
  label: z
    .string({ required_error: 'Libellé requis' })
    .trim()
    .min(1, 'Libellé requis')
    .max(200, '200 caractères au maximum'),
});

const memberSchema = z.object({
  email: z
    .string({ required_error: 'E-mail requis' })
    .trim()
    .email('E-mail invalide')
    .max(254, 'E-mail trop long'),
  password: z
    .string({ required_error: 'Mot de passe requis' })
    .min(8, '8 caractères au minimum')
    .max(72, '72 caractères au maximum'),
  role: z.enum(['admin', 'manager', 'collaborateur'], {
    errorMap: () => ({ message: 'Rôle invalide' }),
  }),
  managerId: z.string().uuid('Manager invalide').nullable().optional(),
});

const memberChangeSchema = z.object({
  role: z.enum(['admin', 'manager', 'collaborateur'], {
    errorMap: () => ({ message: 'Rôle invalide' }),
  }),
  managerId: z.string().uuid('Manager invalide').nullable().optional(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const decisionSchema = z.object({
  status: z.enum(['approved', 'refused'], {
    errorMap: () => ({ message: 'Statut invalide' }),
  }),
});

export function createCompanyRouter(resolve: () => CompanyAccess | null): Router {
  const router = Router();

  router.use((req, res, next) => {
    const access = resolve();
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    authenticate(access, req, res, next);
  });

  router.get('/me', (_req, res) => {
    const member = currentMember(res);
    res.status(200).json({
      userId: member.userId,
      companyId: member.companyId,
      companyName: member.companyName,
      role: member.role,
      managerId: member.managerId,
    });
  });

  router.get('/members', (_req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    listCompanyMembers(access.repository, access.accounts, member)
      .then((members) => {
        res.status(200).json({ members });
      })
      .catch(next);
  });

  router.post('/members', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    const parsed = memberSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Requête invalide', fields: fieldErrors(parsed.error) });
      return;
    }
    const managerId = parsed.data.role === 'collaborateur' ? parsed.data.managerId ?? null : null;
    createCompanyMember(access.repository, access.accounts, member, {
      email: parsed.data.email.toLowerCase(),
      password: parsed.data.password,
      role: parsed.data.role,
      managerId,
    })
      .then((outcome) => sendMemberWrite(res, outcome, 201))
      .catch(next);
  });

  router.patch('/members/:userId', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    const userId = memberId(req.params.userId);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    if (!userId) {
      res.status(404).json({ error: 'Membre introuvable' });
      return;
    }
    const parsed = memberChangeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Requête invalide', fields: fieldErrors(parsed.error) });
      return;
    }
    const managerId = parsed.data.role === 'collaborateur' ? parsed.data.managerId ?? null : null;
    updateCompanyMember(access.repository, member, userId, { role: parsed.data.role, managerId })
      .then((outcome) => sendMemberWrite(res, outcome, 200))
      .catch(next);
  });

  router.delete('/members/:userId', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    const userId = memberId(req.params.userId);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    if (!userId) {
      res.status(404).json({ error: 'Membre introuvable' });
      return;
    }
    deleteCompanyMember(access.repository, member, userId)
      .then((outcome) => {
        if (outcome.type === 'ok') {
          res.status(200).json({ removed: true });
          return;
        }
        sendMemberWrite(res, outcome, 200);
      })
      .catch(next);
  });

  router.get('/requests', (_req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    listCompanyRequests(access.repository, member)
      .then((requests) => {
        res.status(200).json({ requests: requests.map(toPublicRequest) });
      })
      .catch(next);
  });

  router.post('/requests', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    const parsed = labelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Requête invalide', fields: fieldErrors(parsed.error) });
      return;
    }
    createCompanyRequest(access.repository, member, parsed.data.label)
      .then((outcome) => {
        if (outcome.type === 'forbidden') {
          res.status(403).json({ error: 'Un administrateur ne crée pas de demande' });
          return;
        }
        res.status(201).json(toPublicRequest(outcome.request));
      })
      .catch(next);
  });

  router.get('/requests/:id', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    const id = requestId(req.params.id);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    if (id === null) {
      res.status(404).json({ error: 'Demande introuvable' });
      return;
    }
    readCompanyRequestDetail(access.repository, access.accounts, member, id)
      .then((detail) => {
        if (!detail) {
          res.status(404).json({ error: 'Demande introuvable' });
          return;
        }
        res.status(200).json(detail);
      })
      .catch(next);
  });

  router.post('/requests/:id/decision', (req, res, next) => {
    const access = resolve();
    const member = currentMember(res);
    const id = requestId(req.params.id);
    if (!access) {
      res.status(503).json({ error: "L'espace entreprise n'est pas configuré" });
      return;
    }
    if (id === null) {
      res.status(404).json({ error: 'Demande introuvable' });
      return;
    }
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Requête invalide', fields: fieldErrors(parsed.error) });
      return;
    }
    decideCompanyRequest(access.repository, member, id, parsed.data.status)
      .then((outcome) => {
        if (outcome.type === 'not_found') {
          res.status(404).json({ error: 'Demande introuvable' });
          return;
        }
        if (outcome.type === 'forbidden') {
          res.status(403).json({ error: 'Cette demande ne peut pas être décidée' });
          return;
        }
        if (outcome.type === 'conflict') {
          res.status(409).json({ error: 'Cette demande est déjà décidée' });
          return;
        }
        res.status(200).json(toPublicRequest(outcome.request));
      })
      .catch(next);
  });

  return router;
}

function authenticate(access: CompanyAccess, req: Request, res: Response, next: NextFunction): void {
  const header = req.header('authorization') ?? '';
  const match = /^Bearer\s+(\S+)/i.exec(header);
  if (!match?.[1]) {
    res.status(401).json({ error: 'Authentification requise' });
    return;
  }

  access
    .verify(match[1])
    .then(async (userId) => {
      if (!userId) {
        res.status(401).json({ error: 'Authentification requise' });
        return;
      }
      const member = await access.repository.findMembership(userId);
      if (!member) {
        res.status(403).json({ error: "Accès réservé aux membres d'une entreprise" });
        return;
      }
      res.locals.member = member;
      next();
    })
    .catch(next);
}

function memberId(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string' || !UUID.test(value)) {
    return null;
  }
  return value.toLowerCase();
}

function sendMemberWrite(
  res: Response,
  outcome:
    | { type: 'ok'; member: unknown }
    | { type: 'forbidden'; message: string }
    | { type: 'invalid'; message: string }
    | { type: 'conflict'; message: string }
    | { type: 'not_found' }
    | { type: 'unavailable'; message: string },
  successStatus: number,
): void {
  if (outcome.type === 'ok') {
    res.status(successStatus).json(outcome.member);
    return;
  }
  if (outcome.type === 'not_found') {
    res.status(404).json({ error: 'Membre introuvable' });
    return;
  }
  if (outcome.type === 'forbidden') {
    res.status(403).json({ error: outcome.message });
    return;
  }
  if (outcome.type === 'invalid' || outcome.type === 'unavailable') {
    res.status(outcome.type === 'unavailable' ? 503 : 400).json({ error: outcome.message });
    return;
  }
  res.status(409).json({ error: outcome.message });
}

function currentMember(res: Response): Member {
  const member = res.locals.member as Member | undefined;
  if (!member) {
    throw new Error('Membre absent');
  }
  return member;
}

function requestId(value: string | string[] | undefined): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function fieldErrors(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : 'form';
    if (fields[key] === undefined) {
      fields[key] = issue.message;
    }
  }
  return fields;
}
