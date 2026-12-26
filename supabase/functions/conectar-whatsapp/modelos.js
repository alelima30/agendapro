/* ===========================================================================
   AgendaPro — os modelos que vão para a conta do PRÓPRIO salão na Meta

   Cada conta do WhatsApp Business tem os seus modelos: os que estão aprovados
   na conta do AgendaPro não valem no número do salão. Ao conectar, a borda
   cria estes na conta do salão, e a Meta aprova um por um (costuma levar
   minutos). Enquanto um não está aprovado, aquela mensagem continua saindo
   pelo número do AgendaPro.

   ── SÓ OS QUE VÃO PARA A CLIENTE ──────────────────────────────────────────
   O resumo do dia, o aviso de horário novo e o lembrete do salão vão para a
   própria equipe: sair do número do salão para o celular do salão não faz
   sentido (e quando o número é o mesmo, a Meta nem entrega). Esses seguem
   pelo AgendaPro e não entram aqui. A lista deles está em MODELOS_DA_EQUIPE,
   para o teste saber que não foram esquecidos.

   ── ⚠ O TEXTO É O DO MODELOS.md, LETRA POR LETRA ──────────────────────────
   As variáveis que o banco monta (`variaveis_agendamento()` e as outras) são
   as mesmas para os dois números. Um texto diferente aqui, com a ordem das
   variáveis trocada, faria a cliente do salão conectado receber a data no
   lugar do horário. O tests/whatsapp-proprio.test.mjs compara cada texto com
   o do MODELOS.md.

   Este arquivo roda no Deno (a borda) e no Node (os testes): é JavaScript
   puro, sem nada de um nem de outro.
   =========================================================================== */

export const IDIOMA = 'pt_BR';

/* `grupo`: 'agenda' vai para todo salão; 'pedidos' só para o restaurante, que
   é quem tem o modo Pedidos (37_pedidos.sql). */
export const MODELOS_DO_SALAO = [
  { nome: 'agendapro_confirmacao', grupo: 'agenda',
    texto: `Olá, {{1}}! Seu agendamento foi confirmado.

📅 Data: {{2}}
🕐 Horário: {{3}}
✂️ Serviço: {{4}}
👤 Profissional: {{5}}
🏪 Local: {{6}}

Até breve!`,
    exemplo: ['Maria', '15/09/2026', '14:30', 'Corte + Escova', 'Ana', 'Salão da Ana'] },

  { nome: 'agendapro_lembrete', grupo: 'agenda',
    texto: `🔔 Olá, {{1}}! Passando para lembrar do seu horário.

📅 Data: {{2}}
🕐 Horário: {{3}}
✂️ Serviço: {{4}}
👤 Profissional: {{5}}
🏪 Local: {{6}}

Esperamos você!`,
    exemplo: ['Maria', '15/09/2026', '14:30', 'Corte + Escova', 'Ana', 'Salão da Ana'] },

  { nome: 'agendapro_confirmacao_valor1', grupo: 'agenda',
    texto: `Olá, {{1}}. Seu agendamento está confirmado.

📅 Data: {{2}}
🕐 Horário: {{3}}
✂️ Serviço: {{4}}
👤 Profissional: {{5}}
🏪 Local: {{6}}
💰 Valor: {{7}}
💳 Pagamento: {{8}}

Aviso automático do sistema de agendamento.`,
    exemplo: ['Maria', '15/09/2026', '14:30', 'Corte + Escova', 'Ana', 'Salão da Ana', 'R$ 80,00', 'Pix'] },

  { nome: 'agendapro_lembrete_pagamento', grupo: 'agenda',
    texto: `🔔 Olá, {{1}}! Passando para lembrar do seu horário.

📅 Data: {{2}}
🕐 Horário: {{3}}
✂️ Serviço: {{4}}
👤 Profissional: {{5}}
🏪 Local: {{6}}
💰 Valor: {{7}}
💳 Pagamento: {{8}}

Esperamos você!`,
    exemplo: ['Maria', '15/09/2026', '14:30', 'Corte + Escova', 'Ana', 'Salão da Ana', 'R$ 80,00', 'Pix'] },

  { nome: 'agendapro_remarcado', grupo: 'agenda',
    texto: `Olá, {{1}}. Seu horário no {{2}} foi remarcado.

🔁 Antes: {{3}}
📅 Nova data: {{4}}
🕐 Novo horário: {{5}}
✂️ Serviço: {{6}}
👤 Profissional: {{7}}

Se o novo horário não for bom para você, fale com o salão. Aviso automático do sistema de agendamento.`,
    exemplo: ['Maria', 'Salão da Ana', 'terça, 04/11 às 14:00', '06/11/2026', '15:30', 'Corte + Escova', 'Ana'] },

  { nome: 'agendapro_pacote_agenda', grupo: 'agenda',
    texto: `Olá, {{1}}. Seu pacote {{2}} está com os horários marcados.

📅 Horários: {{3}}
🏪 Local: {{4}}

Você recebe um lembrete antes de cada sessão. Aviso automático do sistema de agendamento.`,
    exemplo: ['Maria', 'Mão e pé mensal', 'ter 04/11 às 14:00 (Mão); ter 11/11 às 14:00 (Mão + Pé)', 'Salão Megatop'] },

  { nome: 'agendapro_pacote_ultima_sessao', grupo: 'agenda',
    texto: `Olá, {{1}}. Informação sobre o seu pacote {{2}}.

📅 Última sessão incluída: {{3}}
🏪 Local: {{4}}

Depois dessa sessão, o pacote se encerra. Aviso automático do sistema de agendamento.`,
    exemplo: ['Maria', 'Mão e pé mensal', 'terça, 01/12 às 14:00', 'Salão Megatop'] },

  { nome: 'agendapro_crediario_compra', grupo: 'agenda',
    texto: `Olá, {{1}}. Resumo da sua compra no crediário em {{2}}.

💰 Valor no crediário: {{3}}
🗓️ Parcelas: {{4}}

Guarde esta mensagem. Mensagem automática do sistema do salão.`,
    exemplo: ['Maria', 'Lingerie da Ana', 'R$ 200,00', '1ª R$ 100,00 em 05/12; 2ª R$ 100,00 em 05/01'] },

  { nome: 'agendapro_crediario_lembrete', grupo: 'agenda',
    texto: `Olá, {{1}}. Lembrete da parcela {{2}} do seu crediário em {{3}}.

💰 Valor: {{4}}
📅 Vencimento: {{5}}
💳 Pagamento: {{6}}

Se você já pagou, desconsidere esta mensagem. Mensagem automática do sistema do salão.`,
    exemplo: ['Maria', '2 de 3', 'Lingerie da Ana', 'R$ 100,00', '05/12', 'Pix (chave: ana@salao.com)'] },

  { nome: 'agendapro_crediario_vence_hoje', grupo: 'agenda',
    texto: `Olá, {{1}}. A parcela {{2}} do seu crediário em {{3}} vence hoje.

💰 Valor: {{4}}
💳 Pagamento: {{5}}

Se você já pagou, desconsidere esta mensagem. Mensagem automática do sistema do salão.`,
    exemplo: ['Maria', '2 de 3', 'Lingerie da Ana', 'R$ 100,00', 'Pix (chave: ana@salao.com)'] },

  { nome: 'agendapro_crediario_atraso', grupo: 'agenda',
    texto: `Olá, {{1}}. A parcela {{2}} do seu crediário em {{3}} venceu em {{4}} e ainda aparece em aberto.

💰 Valor: {{5}}
💳 Pagamento: {{6}}

Se você já pagou, desconsidere esta mensagem. Em caso de dúvida, fale com o salão. Mensagem automática do sistema do salão.`,
    exemplo: ['Maria', '2 de 3', 'Lingerie da Ana', '05/12', 'R$ 100,00', 'Pix (chave: ana@salao.com)'] },

  { nome: 'agendapro_pedido_confirmado', grupo: 'pedidos',
    texto: `Olá, {{1}}! O {{2}} confirmou o seu pedido #{{3}}.

💰 Total: {{4}}
⏱️ Previsão: {{5}}

Obrigado pela preferência!`,
    exemplo: ['Bruna', 'Pizzaria do Zé', '12', 'R$ 58,00', '40 a 60 min'] },

  { nome: 'agendapro_pedido_a_caminho', grupo: 'pedidos',
    texto: `Olá, {{1}}! O seu pedido #{{2}} saiu para entrega.

🏪 {{3}}

Até já!`,
    exemplo: ['Bruna', '12', 'Pizzaria do Zé'] },

  { nome: 'agendapro_pedido_pronto', grupo: 'pedidos',
    texto: `Olá, {{1}}! O seu pedido #{{2}} está pronto para retirar.

🏪 {{3}}

Até já!`,
    exemplo: ['Bruna', '12', 'Pizzaria do Zé'] },

  { nome: 'agendapro_pedido_cancelado', grupo: 'pedidos',
    texto: `Olá, {{1}}. O pedido #{{2}} foi cancelado.

🏪 {{3}}
Motivo: {{4}}

Qualquer dúvida, fale com o estabelecimento.`,
    exemplo: ['Bruna', '12', 'Pizzaria do Zé', 'acabou a massa'] },
];

// Os que vão para a equipe, e por isso ficam só na conta do AgendaPro.
export const MODELOS_DA_EQUIPE = [
  'agendapro_aviso_profissional', 'agendapro_aviso_profissional_pagamento',
  'agendapro_agenda_hoje',
  'agendapro_lembrete_equipe', 'agendapro_lembrete_equipe_pagamento',
  'agendapro_pedido_novo',
];

/* Os que a conta deste salão leva. */
export function modelosPara({ restaurante }) {
  return MODELOS_DO_SALAO.filter((m) => m.grupo === 'agenda' || (restaurante && m.grupo === 'pedidos'));
}

/* O pedido de criação, no formato da Graph API
   (POST /{waba}/message_templates). Utilidade, português, só o corpo, com o
   exemplo de cada variável: sem exemplo a Meta recusa o cadastro. */
export function pedidoDeCriacao(m) {
  return {
    name: m.nome,
    language: IDIOMA,
    category: 'UTILITY',
    components: [{
      type: 'BODY',
      text: m.texto,
      example: { body_text: [m.exemplo.map(String)] },
    }],
  };
}
