import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env';
import { createDuffelProvider } from './flights/providers/duffel';
import { createMockProvider } from './flights/providers/mock';
import type { FlightSearchDeps } from './flights/types';
import { logger } from './logger';
import { createFlightsRouter } from './routes/flights';
import { healthRouter } from './routes/health';

type AppOptions = {
  flightSearch?: FlightSearchDeps;
};

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
    }),
  );
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use((req, _res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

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

  app.use('/api/health', healthRouter);
  app.use('/api/flights', createFlightsRouter(flightSearch));

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      logger.error(err instanceof Error ? err.message : 'Erreur interne');
      res.status(500).json({ error: 'Internal server error' });
    },
  );

  return app;
}
