import { isTransientDbError, retryTransient } from '../src/db/transient';

describe('erreurs Postgres passagères', () => {
  it('reconnaît une coupure réseau', () => {
    expect(isTransientDbError(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))).toBe(
      true,
    );
    expect(isTransientDbError(new Error('getaddrinfo ENOTFOUND aws-1-eu-west-1.pooler.supabase.com'))).toBe(
      true,
    );
    expect(isTransientDbError(new Error('duplicate key'))).toBe(false);
  });

  it('réessaie puis réussit', async () => {
    let calls = 0;
    const value = await retryTransient(async () => {
      calls += 1;
      if (calls < 3) {
        throw Object.assign(new Error('Connection terminated unexpectedly'), { code: 'ECONNRESET' });
      }
      return 'ok';
    });

    expect(value).toBe('ok');
    expect(calls).toBe(3);
  });

  it('ne réessaie pas une erreur métier', async () => {
    let calls = 0;
    await expect(
      retryTransient(async () => {
        calls += 1;
        throw new Error('Réservation non enregistrée');
      }),
    ).rejects.toThrow('Réservation non enregistrée');
    expect(calls).toBe(1);
  });
});
