import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { addDaysIso, businessDate } from '@yudirect/contracts';
import { createHarness, sessionCookie, type TestHarness } from '../testing/harness.js';
import { seed } from '../database/seed.js';

/**
 * Na baixa do recebimento o DONO informa a data prevista (vencimento) e a data efetiva.
 * As duas ficam gravadas e o atraso (daysLate) é calculado entre elas.
 */
describe('baixa com data prevista e data efetiva informadas pelo dono', () => {
  let harness: TestHarness;
  let cookie: string;
  let accountId: string;
  const today = businessDate();

  const call = (method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    harness.app.inject({
      method,
      url,
      headers: { cookie, ...headers },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });

  let seq = 0;
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const newReceivable = async () => {
    seq += 1;
    const vehicle = await call('POST', '/api/v1/vehicles', {
      plate: `W${letters[seq % 26]}${letters[Math.floor(seq / 26) % 26]}2C34`,
      brand: 'VW',
      model: `DATAS${seq}`,
      mileageKm: 1,
    });
    const driver = await call('POST', '/api/v1/drivers', { fullName: `Datas ${seq}`, phone: `1188800${1000 + seq}` });
    const rental = await call('POST', '/api/v1/rentals', {
      vehicleId: vehicle.json().id,
      driverId: driver.json().id,
      rentalType: 'WEEKLY',
      periodicAmountCents: 80000,
      startDate: addDaysIso(today, -10),
      endDate: addDaysIso(today, -3),
    });
    expect(rental.statusCode).toBe(201);
    const rec = (await call('GET', `/api/v1/receivables?rentalId=${rental.json().id}`)).json().data[0];
    return rec.id as string;
  };
  const pay = (id: string, extra: Record<string, unknown>, key: string) =>
    call(
      'POST',
      `/api/v1/receivables/${id}/payments`,
      { amountCents: 10000, method: 'PIX', bankAccountId: accountId, ...extra },
      { 'idempotency-key': key }
    );
  const paymentsOf = async (id: string) =>
    (await call('GET', `/api/v1/receivables/${id}`)).json().payments as Array<{
      paidAt: string;
      expectedDate: string | null;
      daysLate: number | null;
    }>;

  beforeAll(async () => {
    harness = await createHarness();
    await seed(harness.ctx);
    const login = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: harness.env.SEED_OWNER_EMAIL, password: harness.env.SEED_OWNER_PASSWORD },
    });
    cookie = sessionCookie(login.headers as Record<string, unknown>);
    const accounts = (await call('GET', '/api/v1/bank-accounts')).json();
    accountId = ((accounts.data ?? accounts) as Array<{ id: string; isDefault: boolean }>).find((a) => a.isDefault)!.id;
  }, 180_000);

  afterAll(async () => {
    await harness?.close();
  });

  it('grava as duas datas informadas, exatamente como o dono digitou', async () => {
    const id = await newReceivable();
    const expected = addDaysIso(today, -3);
    const paid = addDaysIso(today, -1);
    expect((await pay(id, { expectedDate: expected, paidAt: paid }, 'ed-1')).statusCode).toBe(201);

    const doc = await harness.ctx.mongo.collections.payments.findOne({ sourceId: new ObjectId(id) });
    expect(doc).toMatchObject({ expectedDate: expected, paidAt: paid });
    const [p] = await paymentsOf(id);
    expect(p).toMatchObject({ expectedDate: expected, paidAt: paid });
  });

  it('atraso = data efetiva − data prevista (em dias); em dia ou adiantado = 0', async () => {
    const id = await newReceivable();
    const base = addDaysIso(today, -5);
    // pagou 3 dias depois do previsto
    expect((await pay(id, { expectedDate: base, paidAt: addDaysIso(base, 3) }, 'ed-late')).statusCode).toBe(201);
    // pagou no próprio dia previsto
    expect((await pay(id, { expectedDate: base, paidAt: base }, 'ed-ontime')).statusCode).toBe(201);
    // pagou 2 dias ANTES do previsto
    expect((await pay(id, { expectedDate: addDaysIso(base, 2), paidAt: base }, 'ed-early')).statusCode).toBe(201);

    const byPaid = Object.fromEntries((await paymentsOf(id)).map((p) => [`${p.expectedDate}>${p.paidAt}`, p.daysLate]));
    expect(byPaid[`${base}>${addDaysIso(base, 3)}`]).toBe(3);
    expect(byPaid[`${base}>${base}`]).toBe(0);
    expect(byPaid[`${addDaysIso(base, 2)}>${base}`]).toBe(0);
  });

  it('exemplo do cliente: vencimento 09/11/2026 e pagamento 10/11/2026 → 1 dia de atraso', async () => {
    const id = await newReceivable();
    expect((await pay(id, { expectedDate: '2026-11-09', paidAt: '2026-11-10' }, 'ed-exemplo')).statusCode).toBe(201);
    const [p] = await paymentsOf(id);
    expect(p).toMatchObject({ expectedDate: '2026-11-09', paidAt: '2026-11-10', daysLate: 1 });
  });

  it('data prevista inválida é recusada e nada é gravado', async () => {
    const id = await newReceivable();
    for (const [i, bad] of ['2026-02-30', '2026-13-01', '09/11/2026', 'ontem'].entries()) {
      const res = await pay(id, { expectedDate: bad, paidAt: today }, `ed-bad-${i}`);
      expect(res.statusCode, bad).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, bad).toBeLessThan(500);
    }
    expect(await paymentsOf(id)).toHaveLength(0);
  });

  it('data efetiva futura continua recusada mesmo com a data prevista informada', async () => {
    const id = await newReceivable();
    const res = await pay(id, { expectedDate: today, paidAt: addDaysIso(today, 5) }, 'ed-future');
    expect(res.statusCode).toBe(422);
    expect(await paymentsOf(id)).toHaveLength(0);
  });

  it('cliente de API sem data prevista continua funcionando (campo opcional na API; a tela exige)', async () => {
    const id = await newReceivable();
    expect((await pay(id, { paidAt: today }, 'ed-legacy')).statusCode).toBe(201);
    const [p] = await paymentsOf(id);
    expect(p).toMatchObject({ paidAt: today, expectedDate: null, daysLate: null });
  });

  it('repetir a mesma baixa com a mesma chave não duplica as datas nem o pagamento', async () => {
    const id = await newReceivable();
    const body = { expectedDate: addDaysIso(today, -2), paidAt: addDaysIso(today, -1) };
    expect((await pay(id, body, 'ed-replay')).statusCode).toBe(201);
    expect((await pay(id, body, 'ed-replay')).statusCode).toBe(200);
    expect(await paymentsOf(id)).toHaveLength(1);
  });
});
