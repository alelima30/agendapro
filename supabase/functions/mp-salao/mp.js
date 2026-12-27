/* ===========================================================================
   AgendaPro — o Mercado Pago do salão: a conexão e o Pix do sinal (66)

   JavaScript puro, sem nada do Deno nem do Node: o MESMO arquivo roda na
   borda (mp-salao/index.ts) e na bancada de testes, que troca o `fetch` por
   um Mercado Pago de mentira. O que o teste aprova é o que vai para o ar.

   Tudo o que vem de fora chega por `ctx`:
     ctx.fetch   o fetch (o de verdade, ou o falso da bancada)
     ctx.rpc     chama uma função do banco como SERVIDOR (service_role)
     ctx.env     clientId, clientSecret, redirectUri, painelUrl, pagadorEmail,
                 avisoUrl(pixId) e, só nos testes, authUrl e mpApi
     ctx.agora   () => Date (os testes podem adiantar o relógio)

   ── ⚠ O QUE NUNCA SE ACREDITA ──────────────────────────────────────────────
   O aviso do Mercado Pago (o webhook) chega sem assinatura que dê para
   conferir: o pagamento é da conta DO SALÃO. Então o aviso é só um "vá
   olhar": a borda busca o pagamento lá, com a credencial do salão, e só
   confirma se ele está APROVADO e é DESTE Pix (external_reference). O valor,
   o banco confere de novo. Um aviso inventado não paga sinal nenhum.

   ── ⚠ O QUE NUNCA SAI ─────────────────────────────────────────────────────
   A credencial do salão fica no banco e aqui. A resposta para o navegador
   leva o copia-e-cola, o QR, o vencimento e "pago / não pago" — nada além.
   O erro do Mercado Pago vai para o log, nunca para a tela.
   =========================================================================== */

export const MP_API  = 'https://api.mercadopago.com';
export const MP_AUTH = 'https://auth.mercadopago.com.br/authorization';
const DIA = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const api = ctx => (ctx.env && ctx.env.mpApi) || MP_API;
const agora = ctx => (ctx.agora ? ctx.agora() : new Date());

async function mp(ctx, caminho, { metodo = 'GET', token, corpo, idem } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (idem) headers['X-Idempotency-Key'] = idem;
  const r = await ctx.fetch(api(ctx) + caminho, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined });
  const dados = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error('Mercado Pago ' + metodo + ' ' + caminho.split('?')[0] + ': ' + r.status);
    e.status = r.status; e.mp = dados;
    throw e;
  }
  return dados;
}

/* ── A CONEXÃO (OAuth) ────────────────────────────────────────────────── */

export function urlDeAutorizacao(ctx, estado) {
  const q = new URLSearchParams({
    client_id: ctx.env.clientId, response_type: 'code', platform_id: 'mp',
    state: estado, redirect_uri: ctx.env.redirectUri });
  return ((ctx.env && ctx.env.authUrl) || MP_AUTH) + '?' + q.toString();
}

function contaDaResposta(ctx, r) {
  const segundos = Number(r.expires_in) || 15552000;   // 180 dias, o padrão do Mercado Pago
  return {
    userId: String(r.user_id || ''), access: r.access_token || '', refresh: r.refresh_token || null,
    publicKey: r.public_key || null,
    expiraEm: new Date(agora(ctx).getTime() + segundos * 1000).toISOString(),
  };
}

const ligado = ctx => !!(ctx.env && ctx.env.clientId && ctx.env.clientSecret);
const NAO_LIGADO = 'O Mercado Pago ainda não foi ligado no AgendaPro. Fale com o suporte.';

/* O dono tocou em "Conectar Mercado Pago". `quem` é o uuid que a borda tirou
   do token de sessão (conferido no próprio Supabase); quem pode, o banco
   decide. Devolve o endereço do Mercado Pago para abrir. */
export async function conectarInicio(ctx, salaoId, quem) {
  if (!ligado(ctx)) return { status: 503, corpo: { erro: NAO_LIGADO } };
  if (!UUID.test(String(salaoId || ''))) return { status: 400, corpo: { erro: 'Faltou o salão.' } };
  let estado;
  try { estado = await ctx.rpc('mp_conexao_iniciar', { p_salao: salaoId, p_quem: quem }); }
  catch (e) {
    return { status: 403, corpo: { erro: 'Só o dono ou quem administra o salão conecta o Mercado Pago.' } };
  }
  return { status: 200, corpo: { url: urlDeAutorizacao(ctx, String(estado)) } };
}

/* A volta do Mercado Pago: troca o código pela credencial e grava. Devolve
   sempre um endereço do painel para onde mandar o navegador, com o
   resultado em `?mp=` (conectado, cancelado, expirou ou erro) e, conectado,
   o salão em `&salao=`. */
export async function conectarVolta(ctx, query) {
  const painel = ctx.env.painelUrl;
  const ir = (s, salao) => ({ redirect: painel + (painel.includes('?') ? '&' : '?') + 'mp=' + s
    + (UUID.test(String(salao || '')) ? '&salao=' + salao : '') });
  if (query.get('error')) return ir('cancelado');
  const code = query.get('code'), estado = query.get('state');
  if (!code || !estado) return ir('erro');
  if (!ligado(ctx)) return ir('erro');
  try {
    const r = await mp(ctx, '/oauth/token', { metodo: 'POST', corpo: {
      client_id: ctx.env.clientId, client_secret: ctx.env.clientSecret,
      grant_type: 'authorization_code', code, redirect_uri: ctx.env.redirectUri } });
    const c = contaDaResposta(ctx, r);
    if (!c.access || !c.userId) throw new Error('resposta sem credencial');
    const salao = await ctx.rpc('mp_conexao_concluir', {
      p_estado: estado, p_user_id: c.userId, p_access: c.access, p_refresh: c.refresh,
      p_public_key: c.publicKey, p_expira_em: c.expiraEm });
    // O salão que conectou, para o painel abrir nele (quem tem mais de um).
    return ir('conectado', salao);
  } catch (e) {
    console.error('mp-salao conectar:', e.message);
    return ir(/expirou/.test(String(e.message)) ? 'expirou' : 'erro');
  }
}

// A credencial vence em 180 dias; faltando uma semana, renova sozinha.
async function credencial(ctx, dp) {
  const c = dp.conta;
  const vence = c.expiraEm ? new Date(c.expiraEm).getTime() : Infinity;
  if (!c.refresh || vence - agora(ctx).getTime() > 7 * DIA) return c.access;
  try {
    const r = await mp(ctx, '/oauth/token', { metodo: 'POST', corpo: {
      client_id: ctx.env.clientId, client_secret: ctx.env.clientSecret,
      grant_type: 'refresh_token', refresh_token: c.refresh } });
    const n = contaDaResposta(ctx, r);
    if (!n.access) throw new Error('renovação sem credencial');
    await ctx.rpc('mp_token_atualizar', {
      p_salao: dp.salao, p_access: n.access, p_refresh: n.refresh, p_expira_em: n.expiraEm });
    return n.access;
  } catch (e) {
    console.error('mp-salao renovar:', e.message);
    return c.access;   // ainda vale até vencer de fato
  }
}

/* ── O PIX DO SINAL ───────────────────────────────────────────────────── */

/* Confere no Mercado Pago e, se pagou, confirma no banco. Devolve o que o
   banco disse ({ pago, semHorario }) ou null (não pago, ou não é deste Pix). */
async function conferir(ctx, dp, token, mpId) {
  if (!mpId) return null;
  const p = await mp(ctx, '/v1/payments/' + encodeURIComponent(mpId), { token });
  if (p.status !== 'approved' || String(p.external_reference) !== String(dp.id)) return null;
  return await ctx.rpc('sinal_pix_confirmar', {
    p_pix: dp.id, p_mp_id: String(p.id), p_valor: Number(p.transaction_amount) });
}

// O vencimento no formato que o Mercado Pago pede: 2026-12-27T15:04:05.000+00:00
const vencimentoMP = iso => new Date(iso).toISOString().replace('Z', '+00:00');

const pago = semHorario => ({ status: 200, corpo: { online: true, pago: true, semHorario: !!semHorario } });

/* A tela da cliente: `acao` 'criar' (mostra o QR) ou 'status' (já pagou?).
   Os horários são achados pelos SEGREDOS dela — os mesmos de "Meus
   horários" —, até quatro ("eu e mais alguém" paga os dois num Pix só).

   `online: false` quer dizer "este salão não recebe por Pix automático": a
   tela fica na chave Pix e no comprovante, como sempre foi. */
export async function pixDoSinal(ctx, corpo) {
  if (!ligado(ctx) || !ctx.env.pagadorEmail) return { status: 503, corpo: { erro: NAO_LIGADO } };
  const tokens = Array.isArray(corpo && corpo.tokens) ? corpo.tokens.map(String) : [];
  if (!tokens.length || tokens.length > 4 || !tokens.every(t => UUID.test(t))) {
    return { status: 400, corpo: { erro: 'Horário inválido.' } };
  }
  const acao = corpo.acao === 'status' ? 'status' : 'criar';

  const dp = await ctx.rpc('sinal_pix_abrir', { p_tokens: tokens });
  if (!dp) return { status: 404, corpo: { erro: 'Não achei este horário.' } };
  if (dp.semConta) return { status: 200, corpo: { online: false } };
  if (dp.semPix) return { status: 200, corpo: { online: true, pago: !!dp.pago, vencido: !!dp.vencido } };
  if (dp.pagoEm) return pago(dp.semHorario);
  // O salão desconectou depois de o Pix ser gerado: volta para o comprovante.
  if (!dp.conta) return { status: 200, corpo: { online: false } };

  const tok = await credencial(ctx, dp);
  try {
    // Já existe o Pix: confere se caiu (inclusive no último segundo antes de vencer).
    const r = dp.mpPagamentoId ? await conferir(ctx, dp, tok, dp.mpPagamentoId) : null;
    if (r && r.pago) return pago(r.semHorario);
  } catch (e) { console.error('mp-salao conferir:', e.message); }

  if (dp.expiraEm && new Date(dp.expiraEm).getTime() <= agora(ctx).getTime()) {
    return { status: 200, corpo: { online: true, pago: false, vencido: true } };
  }
  const aberto = (copiaCola, qr) => ({ status: 200, corpo: {
    online: true, pago: false, valor: Number(dp.valor), copiaCola: copiaCola || null,
    qr: acao === 'criar' ? (qr || null) : null, expiraEm: dp.expiraEm } });
  if (dp.copiaCola || acao === 'status') return aberto(dp.copiaCola, dp.qr);

  /* Gerar o Pix NA CONTA DO SALÃO. A chave de idempotência é o Pix do banco:
     dois toques, ou a rede repetindo, devolvem o MESMO Pix, nunca dois. */
  const primeiro = String(dp.nome || '').trim().split(/\s+/)[0] || 'Cliente';
  let p;
  try {
    p = await mp(ctx, '/v1/payments', { metodo: 'POST', token: tok, idem: 'agendapro-sinal-' + dp.id, corpo: {
      transaction_amount: Number(dp.valor),
      description: ('Sinal - ' + String(dp.casa || '')).slice(0, 60),
      payment_method_id: 'pix',
      external_reference: dp.id,
      notification_url: ctx.env.avisoUrl(dp.id),
      date_of_expiration: vencimentoMP(dp.expiraEm),
      payer: { email: ctx.env.pagadorEmail, first_name: primeiro.slice(0, 40) },
    } });
  } catch (e) {
    console.error('mp-salao criar:', e.message, JSON.stringify(e.mp || {}).slice(0, 300));
    return { status: 502, corpo: { erro: 'Não consegui gerar o Pix agora.' } };
  }
  const tx = (p && p.point_of_interaction && p.point_of_interaction.transaction_data) || {};
  if (!tx.qr_code) {
    console.error('mp-salao criar: veio sem qr_code', String(p && p.status));
    return { status: 502, corpo: { erro: 'Não consegui gerar o Pix agora.' } };
  }
  await ctx.rpc('sinal_pix_anotar', {
    p_pix: dp.id, p_mp_id: String(p.id), p_copia_cola: tx.qr_code, p_qr: tx.qr_code_base64 || null });
  return aberto(tx.qr_code, tx.qr_code_base64);
}

/* O aviso do Mercado Pago. Responde SEMPRE 200 — senão ele insiste por dias
   — e só confirma depois de conferir lá, como diz o cabeçalho. O id que vem
   no aviso é tentado primeiro; depois o do Pix guardado (o aviso de "pedido"
   traz outro número, e o pagamento é o que importa). */
export async function aviso(ctx, pixId, corpo, query) {
  try {
    if (!UUID.test(String(pixId || ''))) return { status: 200, corpo: { ok: true } };
    const dp = await ctx.rpc('sinal_pix_ler', { p_pix: pixId });
    if (!dp || !dp.id || dp.pagoEm || !dp.conta) return { status: 200, corpo: { ok: true } };
    const veio = (corpo && corpo.data && corpo.data.id) || (query && (query.get('data.id') || query.get('id')));
    const tentar = [...new Set([veio, dp.mpPagamentoId].filter(Boolean).map(String))];
    const tok = await credencial(ctx, dp);
    for (const id of tentar) {
      try { const r = await conferir(ctx, dp, tok, id); if (r && r.pago) break; }
      catch (e) { console.error('mp-salao aviso:', e.message); }
    }
  } catch (e) { console.error('mp-salao aviso:', e.message); }
  return { status: 200, corpo: { ok: true } };
}
