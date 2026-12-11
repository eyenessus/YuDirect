#!/usr/bin/env node
/**
 * Encerra as locações ativas de um motorista e o arquiva, usando a API (mesmas regras do painel).
 * Nada é apagado: o histórico, os pagamentos e a auditoria ficam preservados.
 *
 * Uso (dry-run por padrão, só lista):
 *   API_URL=https://SEU-HOST/api/v1 ADMIN_EMAIL=... ADMIN_PASSWORD=... \
 *     node scripts/remover-motorista.mjs "Tiago de Assis"
 * Para executar de verdade, acrescente --apply
 */
const API = (process.env.API_URL ?? '').replace(/\/$/, '');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const name = process.argv[2];
const apply = process.argv.includes('--apply');
if (!API || !ADMIN_EMAIL || !ADMIN_PASSWORD || !name) {
  console.error('Defina API_URL, ADMIN_EMAIL, ADMIN_PASSWORD e informe o nome do motorista.');
  process.exit(1);
}

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${json?.error?.message ?? JSON.stringify(json)}`);
  return json;
}

await call('POST', '/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
const drivers = (await call('GET', `/drivers?q=${encodeURIComponent(name)}&limit=50`)).data ?? [];
if (drivers.length !== 1) {
  console.error(`Esperava exatamente 1 motorista para "${name}", achei ${drivers.length}:`);
  for (const d of drivers) console.error(` - ${d.id}  ${d.fullName}  ${d.phone ?? ''}`);
  process.exit(2);
}
const driver = drivers[0];
console.log(`Motorista: ${driver.fullName} (${driver.id})`);

const rentals = (await call('GET', `/rentals?driverId=${driver.id}&status=ACTIVE&limit=100`)).data ?? [];
for (const r of rentals) console.log(` - locação ativa ${r.rentalNumber} (${r.vehicle?.plate ?? r.vehicleId ?? '?'}) -> será ENCERRADA`);
console.log(` - motorista -> será ARQUIVADO`);

if (!apply) {
  console.log('\nDry-run: nada foi alterado. Rode com --apply para executar.');
  process.exit(0);
}
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
for (const r of rentals) {
  await call('POST', `/rentals/${r.id}/close`, { endDate: today, notes: 'Encerrada para remoção do motorista' });
  console.log(`Locação ${r.rentalNumber} encerrada.`);
}
await call('DELETE', `/drivers/${driver.id}`);
console.log('Motorista arquivado.');
