import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

const post = vi.fn();

vi.mock('@/lib/api', () => ({
  api: { post: (...a: unknown[]) => post(...a) },
  ApiRequestError: class extends Error {
    fieldErrors() {
      return {};
    }
  },
}));

import RequestInspectionModal from '@/features/inspections/RequestInspectionModal.vue';

const vehicle = { id: 'v1', plate: 'EBR7G53', brand: 'VW', model: 'GOL', year: 2023 };

async function submitWith(delivery: Record<string, unknown> | null) {
  post.mockResolvedValueOnce({
    inspection: { id: 'i1', delivery },
    link: 'https://app.test/vistoria/abc',
  });
  const wrapper = mount(RequestInspectionModal, {
    props: { open: false, vehicle, defaultResponsible: 'Andrelino', defaultPhone: '11968779354' },
    attachTo: document.body,
  });
  await wrapper.setProps({ open: true });
  await flushPromises();
  // O modal é teleportado para o <body>.
  document.body.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
  return wrapper;
}

describe('RequestInspectionModal — resultado do envio', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    post.mockReset();
    document.body.innerHTML = '';
  });

  it('PENDING (coleta guiada agendada) fecha o modal e não mostra o painel de falha', async () => {
    const w = await submitWith({
      channel: 'WHATSAPP',
      status: 'PENDING',
      message: 'Solicitação agendada para 27/11/2026, 10:53.',
      manualLink: 'https://app.test/vistoria/abc',
      attempts: 0,
    });
    expect(w.emitted('close')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('Envio automático indisponível');
    expect(document.body.textContent).not.toContain('Abrir conversa no WhatsApp');
  });

  it('SENT fecha o modal sem painel de falha', async () => {
    const w = await submitWith({ channel: 'WHATSAPP', status: 'SENT', message: null, manualLink: null, attempts: 1 });
    expect(w.emitted('close')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('Envio automático indisponível');
  });

  it('UNAVAILABLE mostra o painel manual com o motivo real', async () => {
    const w = await submitWith({
      channel: 'MANUAL',
      status: 'UNAVAILABLE',
      message: 'Provedor de WhatsApp não configurado.',
      manualLink: 'https://wa.me/5511968779354?text=oi',
      attempts: 1,
    });
    expect(w.emitted('close')).toBeUndefined();
    expect(document.body.textContent).toContain('Envio automático indisponível');
    expect(document.body.textContent).toContain('Motivo: Provedor de WhatsApp não configurado.');
    expect(document.body.textContent).toContain('Abrir conversa no WhatsApp');
  });
});
