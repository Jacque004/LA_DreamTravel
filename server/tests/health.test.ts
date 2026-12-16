import request from 'supertest';
import { createApp } from '../src/app';

describe('GET /api/health', () => {
  it('répond 200 avec le statut du service', async () => {
    const response = await request(createApp()).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      status: 'ok',
      service: 'la-dream-travel-api',
    });
  });
});
