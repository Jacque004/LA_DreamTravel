import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { createAgentVerifier, type AgentVerifier } from './auth/agent';
import { createIdentityVerifier, type IdentityVerifier } from './auth/identity';
import { createMemberVerifier } from './auth/member';
import type { BookingServices } from './bookings/service';
import { createRequote } from './bookings/recheck';
import { createPostgresBookingRepository } from './bookings/postgres';
import type { BookingRepository } from './bookings/repository';
import { createSupabaseAccountDirectory } from './company/accounts';
import { createPostgresCompanyRepository } from './company/postgres';
import { env } from './config/env';
import { getPool } from './db/pool';
import { createDuffelProvider } from './flights/providers/duffel';
import { createMockProvider } from './flights/providers/mock';
import type { FlightSearchDeps } from './flights/types';
import { isTransientDbError } from './db/transient';
import { logger } from './logger';
import { createAgentRouter } from './routes/agent';
import { createCompanyRouter, type CompanyAccess } from './routes/company';
import { createMeRouter } from './routes/me';
import { createBookingsRouter } from './routes/bookings';
import { createFlightsRouter } from './routes/flights';
import { healthRouter } from './routes/health';
import { handleStripeWebhook } from './routes/stripeWebhook';
import { createStripeGateway } from './stripe/gateway';

type AppOptions = {
  flightSearch?: FlightSearchDeps;
  bookings?: BookingServices;
  agent?: AgentVerifier | null;
  company?: CompanyAccess | null;
  identity?: IdentityVerifier | null;
};

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: [env.CLIENT_ORIGIN, 'https://jacque004.github.io'],
    }),
  );

  const flightSearch = options.flightSearch ?? {
    providers: [
      createMockProvider(),
      createDuffelProvider({
        token: env.DUFFEL_API_TOKEN,
        timeoutMs: env.FLIGHT_SEARCH_TIMEOUT_MS,
      }),
    ],
    marginCents: env.FLIGHT_MARGIN_CENTS,
    timeoutMs: env.FLIGHT_SEARCH_TIMEOUT_MS,
  };
  const bookings = options.bookings ?? bookingServicesFromEnv(flightSearch);
  const quoteSecret = options.bookings?.quoteSecret ?? env.QUOTE_SIGNING_SECRET;
  const agent =
    options.agent !== undefined
      ? options.agent
      : createAgentVerifier(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const identity =
    options.identity !== undefined
      ? options.identity
      : createIdentityVerifier(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const resolveCompany = companyAccess(options.company);

  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '200kb' }),
    (req, res, next) => {
      handleStripeWebhook(req, res, bookings).catch(next);
    },
  );

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Trop de requêtes. Patientez un instant, puis réessayez.' },
      skip: (req) => req.originalUrl.startsWith('/api/webhooks/stripe'),
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use((req, _res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

  app.use('/api/health', healthRouter);
  app.use(
    '/api/flights',
    createFlightsRouter(flightSearch, {
      secret: quoteSecret,
      now: bookings?.now ?? (() => Date.now()),
    }),
  );
  app.use('/api/bookings', createBookingsRouter(bookings));
  app.use('/api/me', createMeRouter(identity, resolveCompany));
  app.use('/api/agent', createAgentRouter(bookings, agent));
  app.use('/api/company', createCompanyRouter(resolveCompany));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Élément introuvable' });
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      logger.error(err instanceof Error ? err.message : 'Erreur interne');
      if (isTransientDbError(err)) {
        res.status(503).json({
          error: 'La base de données est momentanément injoignable. Réessayez.',
        });
        return;
      }
      res.status(500).json({ error: 'Une erreur est survenue. Réessayez dans un instant.' });
    },
  );

  return app;
}

function companyAccess(injected: CompanyAccess | null | undefined): () => CompanyAccess | null {
  if (injected !== undefined) {
    return () => injected;
  }

  let resolved: CompanyAccess | null | undefined;
  return () => {
    if (resolved !== undefined) {
      return resolved;
    }
    const verify = createMemberVerifier(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
    const url = env.SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    resolved =
      verify && env.DATABASE_URL && url && key
        ? {
            verify,
            repository: createPostgresCompanyRepository(getPool()),
            accounts: createSupabaseAccountDirectory(url, key, getPool()),
          }
        : null;
    return resolved;
  };
}

function bookingServicesFromEnv(flightSearch: FlightSearchDeps): BookingServices | null {
  if (!env.DATABASE_URL || !env.STRIPE_SECRET_KEY || !env.QUOTE_SIGNING_SECRET) {
    return null;
  }

  const stripe = createStripeGateway(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET);
  let repository: BookingRepository | undefined;

  return {
    get repository() {
      repository ??= createPostgresBookingRepository(getPool());
      return repository;
    },
    stripe,
    quoteSecret: env.QUOTE_SIGNING_SECRET,
    nodeEnv: env.NODE_ENV,
    requote: createRequote(flightSearch),
    clientOrigin: env.CLIENT_ORIGIN,
    now: () => Date.now(),
  };
}
