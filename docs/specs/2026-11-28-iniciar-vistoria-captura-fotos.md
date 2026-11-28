# Spec: "Iniciar vistoria" deve capturar as fotos corretamente

Status: rascunho para revisão. Nada disto foi implementado.
Data: 2026-11-28
Repositórios: Whaply (`D:\Projects\Oficial\Whaply`) e YuDirect.

## 1. Problema

O motorista OTAVIO (vistoria de 27/11, placa FQT3I57) recebeu a solicitação, tentou fazer a vistoria e mandou 6 fotos pelo WhatsApp. Cinco chegaram ao YuDirect como "fotos sem vínculo" (`media.unmatched`) e o operador teve de atribuir cada uma a um ângulo à mão. A coleta guiada nunca começou.

### 1.1 Linha do tempo (14:23 a 14:26 UTC, 28/11)

1. O contato estava em modo de atendimento humano no Whaply (ele tinha mandado um áudio às 09:49).
2. Ele tocou no botão **Fazer vistoria**, do aviso "Você tem uma vistoria pendente".
3. O `HumanTakeoverGuard` consumiu o turno antes do estado `VehicleInspection`. Respondeu "Você estava falando com um de nossos atendentes... [Sim, atendente] [Não, seguir]". A sessão de coleta continuou em `AWAITING_START`.
4. O motorista ignorou a pergunta e mandou as fotos.
5. Com a sessão em `AWAITING_START`, o `InspectionCollectionGuard` tratou cada foto como `media.unmatched` ("foto enviada antes de iniciar a coleta guiada") e respondeu "toque em *Iniciar vistoria* na mensagem anterior".
6. Ele também **não tocou** em "Iniciar vistoria" na mensagem de 27/11.

### 1.2 Causas

- **C1.** O toque em "Fazer vistoria" não é protegido: `HumanTakeoverGuard` (`src/app/core/machine/cherry/HumanTakeoverGuard.ts`) roda para todo turno quando existe atendimento humano e só olha a ação depois de decidir silenciar ou perguntar (`Support.handleHumanAttendance`, `Support.ts:113-207`). Nada isenta a ação `vehicle_inspection`.
- **C2.** O botão "Iniciar vistoria" do template, com payload assinado `yd1.`, já passa na frente do atendimento humano (`InspectionCollectionGuard.tryHandle`, passo 1). Mas o motorista só tem esse caminho se tocar nele. Foto mandada antes do toque nunca vira ângulo.
- **C3.** O motorista que manda as fotos em lote, sem iniciar, não tem caminho de recuperação automático. A fila de "sem vínculo" depende do operador.

## 2. Objetivos

1. Tocar em "Fazer vistoria" ou "Iniciar vistoria" **sempre** inicia a coleta, mesmo em atendimento humano.
2. Foto enviada por quem tem coleta `AWAITING_START` não deve ser perdida: o motorista é levado a iniciar, ou a sessão começa sozinha.
3. O operador só precisa atribuir fotos à mão em casos excepcionais, e a fila mostra o contexto.

## 3. Fora do escopo

- Mudar a regra geral de atendimento humano para outras conversas.
- Mudar a classificação de fotos de coletas já encerradas (`COMPLETED`, `EXPIRED`, `CANCELED`).
- Coleta por formulário (`FLOW`), que não usa este caminho.

## 4. Mudanças propostas

### 4.1 Whaply: botão "Fazer vistoria" e payload `yd1.` precedem o atendimento humano (C1)

- Em `HumanTakeoverGuard.check`, antes de entregar o turno ao `Support`, se a ação for `Action.VEHICLE_INSPECTION` e o contato tiver coleta pendente (`locadoraBridge().findPendingInspection`), retornar `false` para o turno seguir ao estado `VehicleInspection`.
- Ao iniciar a sessão por esse caminho, **não reativar o bot** para o resto da conversa: o modo humano do contato fica como estava. Só a coleta anda, e as respostas da coleta já são tratadas pelo `InspectionCollectionGuard`, que vem antes do Cherry.
- Se não houver coleta pendente, o comportamento atual é mantido (a pergunta "Sim, atendente / Não, seguir" aparece normalmente).

Critério de aceite: com o contato em atendimento humano e janela vencida, tocar em "Fazer vistoria" inicia a sessão (`AWAITING_START` para `COLLECTING`, evento `session.started`) e envia a instrução do primeiro passo. A pergunta de atendimento não aparece.

### 4.2 Whaply: foto em `AWAITING_START` inicia a sessão em vez de ir para "sem vínculo" (C2/C3)

Decisão a validar com o negócio (ver 6). Proposta:

- No `InspectionCollectionGuard`, ramo `active.state === 'AWAITING_START'` com `msg.type === 'image'` (hoje `unmatched`):
  1. chamar `service.startSession(active.id, contact)` (idempotente);
  2. tratar **a foto atual** como a resposta ao primeiro passo de imagem (`onImage`), mantendo a regra de hash duplicado e `received.wamid`;
  3. responder com o prompt do próximo passo, como hoje.
- Fotos em lote (várias em poucos segundos) chegam em eventos concorrentes. O avanço de passo já é condicional (`advanceStep`), então as fotos seguintes entram nos passos seguintes na ordem de chegada.
- Se a ordem de chegada não for a ordem dos ângulos, o operador corrige na revisão. A resposta ao motorista deve dizer qual ângulo foi preenchido ("Recebido: frente. Agora: traseira") para ele reordenar.

Risco: a foto vai para o ângulo errado se o motorista mandar fora de ordem. Mitigação: a resposta de confirmação por foto e a revisão do operador, que já existe e nunca aprova sozinha.

Alternativa mais conservadora: manter `unmatched`, mas responder com **o botão** "Iniciar vistoria" (resposta interativa com payload `yd1.`) em vez de texto, para o motorista tocar e as fotos já recebidas ficarem prontas para o operador atribuir com um clique. Menor risco, menos automática.

### 4.3 YuDirect: fila "Fotos sem vínculo" mais útil (C3)

- Incluir na fila a vistoria candidata (por `sessionId` do evento, que o YuDirect já recebe), para sugerir o destino.
- Atribuição em lote: selecionar N fotos e aplicar a ordem dos ângulos da vistoria (frente, traseira, lateral esquerda, lateral direita, painel), com confirmação.
- Aviso quando um ângulo recebe duas fotos, como ocorreu em 28/11 (lateral direita atribuída duas vezes; a segunda substituiu a primeira).
- Hoje o `media.unmatched` chega com `externalRef: null` e `slotCode: null`. Basta usar `sessionId` e a vistoria da sessão. O Whaply já envia `sessionId`.

### 4.4 YuDirect: concluir manualmente (apoio operacional)

- Ação no painel, com permissão e auditoria, para encerrar a coleta de uma vistoria `PENDING` que já tem fotos atribuídas, indicando o que ficou faltando (ângulos e quilometragem). Hoje isso só se faz alterando o banco.

## 5. Testes

Whaply (Jest, simulador de cenários em `src/app/tests/simulator/scenarios`):
- Contato em modo humano, janela vencida, coleta `AWAITING_START`; toque em "Fazer vistoria": sessão inicia e não pergunta "Sim, atendente".
- Mesma situação sem coleta pendente: a pergunta de atendimento continua aparecendo.
- Payload `yd1.` em atendimento humano: inicia a sessão (já deveria passar; garantir por teste).
- Foto em `AWAITING_START` (se 4.2 for aprovada): sessão inicia, a foto cai no 1º passo, as 4 seguintes nos passos 2 a 5, sem `media.unmatched`.
- Fotos duplicadas (mesmo sha256) e reenvio do mesmo wamid: sem avanço duplo.

YuDirect:
- Atribuição em lote respeita a ordem e avisa duplicidade de ângulo.
- `media.unmatched` com `sessionId` mostra a vistoria sugerida.

## 6. Perguntas abertas

1. Aceitar a foto como resposta ao primeiro passo (4.2) ou manter conservador (botão e atribuição pelo operador)?
2. No modo humano, após iniciar a coleta, o bot deve voltar a responder a esse contato ou só tratar a coleta?
3. O ângulo/KM faltante deve poder ser pedido ao motorista depois de uma conclusão manual (4.4)?

## 7. Ordem sugerida

1. 4.1 (correção da causa raiz, baixo risco).
2. 4.3 e 4.4 (YuDirect), independentes do Whaply.
3. 4.2 depois da decisão da pergunta 1.
