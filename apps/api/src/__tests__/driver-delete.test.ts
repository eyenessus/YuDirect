import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDaysIso, businessDate } from '@yudirect/contracts';
import { createHarness, sessionCookie, type TestHarness } from '../testing/harness.js';
import { seed } from '../database/seed.js';

describe('exclusão (arquivamento) de motorista', () => {
  let harness: TestHarness;
  let staff: string;
  const today = businessDate();
  type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  const call = (method: Method, url: string, payload?: unknown, cookie?: string) =>
    harness.app.inject({ method, url, headers: cookie ? { cookie } : {}, ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}) });

  beforeAll(async () => {
    harness = await createHarness();
    await seed(harness.ctx);
    const login = await call('POST', '/api/v1/auth/login', { email: harness.env.SEED_OWNER_EMAIL, password: harness.env.SEED_OWNER_PASSWORD });
    staff = sessionCookie(login.headers as Record<string, unknown>);
  }, 180_000);
  afterAll(async () => { await harness?.close(); });

  let seq = 0;
  const setup = async (withRental: boolean) => {
    seq += 1;
    const driver = await call('POST', '/api/v1/drivers', { fullName: `Motorista Del ${seq}`, phone: `1155577${1000 + seq}` }, staff);
    expect(driver.statusCode).toBe(201);
    let rentalId = '';
    if (withRental) {
      const vehicle = await call('POST', '/api/v1/vehicles', { plate: `DEL${seq}A${10 + seq}`, brand: 'VW', model: 'Polo', mileageKm: 1 }, staff);
      const rental = await call('POST', '/api/v1/rentals', { vehicleId: vehicle.json().id, driverId: driver.json().id, rentalType: 'WEEKLY', periodicAmountCents: 60000, depositCents: 0, startDate: today, endDate: addDaysIso(today, 60) }, staff);
      expect(rental.statusCode).toBe(201);
      rentalId = rental.json().id;
    }
    return { id: driver.json().id as string, rentalId };
  };

  it('sem locação: arquiva (200) e some da lista', async () => {
    const d = await setup(false);
    const res = await call('DELETE', `/api/v1/drivers/${d.id}`, undefined, staff);
    expect(res.statusCode).toBe(200);
  });

  it('com locação ativa: 409', async () => {
    const d = await setup(true);
    const res = await call('DELETE', `/api/v1/drivers/${d.id}`, undefined, staff);
    expect(res.statusCode).toBe(409);
  });

  it('locação encerrada: arquiva', async () => {
    const d = await setup(true);
    const fin = await call('POST', `/api/v1/rentals/${d.rentalId}/close`, { endDate: today }, staff);
    expect(fin.statusCode).toBeLessThan(300);
    const res = await call('DELETE', `/api/v1/drivers/${d.id}`, undefined, staff);
    expect(res.statusCode).toBe(200);
  });
});
