import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Client } from 'pg';

const execFileAsync = promisify(execFile);
const READY = 'database system is ready to accept connections';

export type EmbeddedCluster = {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  createDatabase(name: string): Promise<void>;
  getPgClient(database?: string, host?: string): Client;
  process?: ChildProcess;
};

type EmbeddedModule = { default: new (options?: Record<string, unknown>) => EmbeddedCluster };

export type BootedCluster = {
  cluster: EmbeddedCluster;
  port: number;
  password: string;
};

export async function bootCluster(namePrefix: string): Promise<BootedCluster> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await bootOnce(namePrefix);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error('Le Postgres local n’a pas démarré');
      const retry = attempt === 0 && /already in use|adresse.*utilis|bind/i.test(lastError.message);
      if (!retry) {
        throw lastError;
      }
    }
  }
  throw lastError ?? new Error('Le Postgres local n’a pas démarré');
}

export async function shutdownCluster(cluster: EmbeddedCluster, port: number): Promise<void> {
  let settled = false;
  const pending = cluster.stop().then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  const finished = await Promise.race([pending.then(() => true), delay(5_000).then(() => false)]);
  if (!finished) {
    const pid = cluster.process?.pid;
    await killListeners(port);
    if (pid) {
      await killTree(pid);
    }
    await Promise.race([pending, delay(5_000)]);
  }
  if (!settled) {
    cluster.process?.kill();
  }
}

async function bootOnce(namePrefix: string): Promise<BootedCluster> {
  const databaseDir = await mkdtemp(join(tmpdir(), namePrefix));
  const port = await freePort();
  const password = `local-${port}`;
  const logs: string[] = [];
  const { default: EmbeddedPostgres } = (await require('./embedded-postgres.cjs')) as EmbeddedModule;
  const cluster = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'postgres',
    password,
    persistent: false,
    autoRehydrateSymlinks: true,
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: (line: string) => {
      logs.push(line);
    },
    onError: (error: unknown) => {
      logs.push(error instanceof Error ? error.message : String(error));
    },
  });

  try {
    await cluster.initialise();
    await waitUntilReady(cluster, logs);
    return { cluster, port, password };
  } catch (error) {
    await shutdownCluster(cluster, port);
    const detail = logs.join('').trim();
    const reason = error instanceof Error ? error.message : 'Le Postgres local n’a pas démarré';
    throw new Error(detail ? `${reason}\n${detail}` : reason);
  }
}

async function waitUntilReady(cluster: EmbeddedCluster, logs: string[]): Promise<void> {
  const outcome = cluster.start().then(
    () => 'started' as const,
    (error: unknown) => error,
  );
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    if (logs.join('').includes(READY)) {
      return;
    }
    const step = await Promise.race([
      outcome.then((value) => ({ kind: 'done' as const, value })),
      delay(100).then(() => ({ kind: 'tick' as const })),
    ]);
    if (step.kind === 'tick') {
      continue;
    }
    if (step.value === 'started' || logs.join('').includes(READY)) {
      return;
    }
    const reason = step.value instanceof Error ? step.value.message : '';
    const detail = logs.join('').trim();
    throw new Error(detail || reason || 'Le Postgres local n’a pas démarré');
  }

  throw new Error(`Délai dépassé au démarrage de Postgres.\n${logs.join('').slice(-800)}`);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function killListeners(port: number): Promise<void> {
  if (process.platform !== 'win32') {
    return;
  }
  let stdout = '';
  try {
    const result = await execFileAsync('netstat', ['-ano'], { windowsHide: true });
    stdout = result.stdout;
  } catch {
    return;
  }

  const pids = new Set<number>();
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.includes(`:${port}`) || !line.includes('LISTENING')) {
      continue;
    }
    const pid = Number(line.trim().split(/\s+/).at(-1));
    if (Number.isInteger(pid) && pid > 0) {
      pids.add(pid);
    }
  }
  await Promise.all([...pids].map((pid) => killTree(pid)));
}

function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    const killer = spawn('taskkill', ['/pid', String(pid), '/f', '/t'], { windowsHide: true });
    killer.on('close', () => resolve());
    killer.on('error', () => resolve());
  });
}
