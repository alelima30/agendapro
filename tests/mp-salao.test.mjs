/* ═══════════════════════════════════════════════════════════════════════════
   O MERCADO PAGO DO SALÃO, A PARTE QUE FALA COM O MERCADO PAGO (mp-salao/mp.js)

   O mp.js é JavaScript puro: este teste o importa como a borda importa, com
   um Mercado Pago de mentira no lugar do `fetch` e um banco de mentira no
   lugar do `rpc` (o banco de verdade tem o teste dele, pix_sinal.test.sql, e
   o caminho inteiro passa na tela, pix-sinal-tela.test.mjs).

     1. conectar: sem as chaves, 503; quem pode, o banco decide; o endereço
        do Mercado Pago leva o `state` e a volta certa;
     2. a volta: troca o código pela credencial e grava; cancelou, expirou e
        erro voltam ao painel com o motivo;
     3. o Pix: só com segredo de horário; salão sem conta fica no
        comprovante; o Pix é gerado na conta DO SALÃO, com o valor do banco,
        a chave de idempotência e o vencimento; abrir de novo não gera outro;
     4. pagou: só o aprovado e deste Pix confirma; o vencido diz vencido;
     5. a credencial renova sozinha faltando uma semana;
     6. o aviso nunca é acreditado: confere no Mercado Pago;
     7. a credencial do salão e o segredo do AgendaPro nunca vão na resposta
        nem no log.
   ═══════════════════════════════════════════════════════════════════════════ */
import { conectarInicio, conectarVolta, pixDoSinal, aviso, urlDeAutorizacao }
  from '../supabase/functions/mp-salao/mp.js';

let passou = 0, falhou = 0;
const ok  = m => { console.log('  ✓ ' + m); passou++; };
const nao = (m, d) => { console.log('  ✗ ' + m + (d ? '\n      ' + d : '')); falhou++; };
const verdade = (m, c, d) => c ? ok(m) : nao(m, d);
const igual = (m, a, b) => JSON.stringify(a) === JSON.stringify(b)
  ? ok(m) : nao(m, `esperava ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
const secao = t => console.log('\n' + t);

// O log da borda: guardado para o item 7.
const logs = [];
const errOriginal = console.error;
console.error = (...a) => { logs.push(a.map(String).join(' ')); };

const SALAO = '11111111-1111-4111-8111-111111111111';
const QUEM  = '22222222-2222-4222-8222-222222222222';
const PIX   = '33333333-3333-4333-8333-333333333333';
const TOKEN = '44444444-4444-4444-8444-444444444444';
const SEGREDO_APP = 'segredo-do-app-NAO-VAZA';
const TOKEN_SALAO = 'APP_USR-do-salao-NAO-VAZA';

/* ── O Mercado Pago de mentira ─────────────────────────────────────────── */
function mpDeMentira() {
  const chamadas = [], pagamentos = new Map();
  let seq = 0;
  const f = async (url, op = {}) => {
    const u = new URL(url);
    const corpo = op.body ? JSON.parse(op.body) : {};
    const auth = String((op.headers || {}).Authorization || '').replace('Bearer ', '');
    chamadas.push({ caminho: u.pathname, metodo: op.method || 'GET', corpo, auth,
                    idem: (op.headers || {})['X-Idempotency-Key'] });
    const resp = (status, dados) => ({ ok: status < 400, status, json: async () => dados });
    if (f.redeCaiu) throw new TypeError('fetch failed');
    if (u.pathname === '/oauth/token') {
      if (corpo.client_secret !== SEGREDO_APP) return resp(401, { error: 'invalid_client' });
      if (corpo.grant_type === 'authorization_code' && corpo.code === 'CODIGO-BOM') {
        return resp(200, { access_token: TOKEN_SALAO, refresh_token: 'TG-1', user_id: 123456789,
                           public_key: 'APP_USR-pk', expires_in: 15552000 });
      }
      if (corpo.grant_type === 'refresh_token' && !f.renovacaoFalha) {
        return resp(200, { access_token: 'APP_USR-renovado', refresh_token: 'TG-2', expires_in: 15552000 });
      }
      return resp(400, { error: 'invalid_grant', message: 'o código ' + corpo.code + ' não vale' });
    }
    if (u.pathname === '/v1/payments' && op.method === 'POST') {
      if (f.criarFalha) return resp(400, { message: 'payer.email inválido: ' + corpo.payer.email });
      const ja = [...pagamentos.values()].find(x => x.idem === (op.headers || {})['X-Idempotency-Key']);
      if (ja) return resp(201, ja);
      const id = String(90000000 + (++seq));
      const p = { id, idem: (op.headers || {})['X-Idempotency-Key'], dono: auth, status: 'pending',
                  transaction_amount: corpo.transaction_amount, external_reference: corpo.external_reference,
                  point_of_interaction: { transaction_data: f.semQr ? {} : {
                    qr_code: '00020126pix-' + id, qr_code_base64: 'iVBORw0K' + id } } };
      pagamentos.set(id, p);
      return resp(201, p);
    }
    const m = u.pathname.match(/^\/v1\/payments\/(\w+)$/);
    if (m) {
      const p = pagamentos.get(m[1]);
      // O pagamento é da conta do salão: com a credencial de outra, não acha.
      return p && p.dono === auth ? resp(200, p) : resp(404, { message: 'not found' });
    }
    return resp(404, {});
  };
  f.chamadas = chamadas; f.pagamentos = pagamentos;
  return f;
}

/* ── O banco de mentira ─────────────────────────────────────────────────── */
function bancoDeMentira(respostas = {}) {
  const chamadas = [];
  const rpc = async (nome, args) => {
    chamadas.push({ nome, args });
    const r = respostas[nome];
    if (typeof r === 'function') return r(args);
    if (r instanceof Error) throw r;
    return r === undefined ? null : JSON.parse(JSON.stringify(r));
  };
  rpc.chamadas = chamadas;
  return rpc;
}

const AGORA = new Date('2026-12-27T15:00:00.000Z');
function contexto(fetch, rpc, env = {}) {
  return {
    fetch, rpc, agora: () => AGORA,
    env: Object.assign({
      clientId: 'APP-ID', clientSecret: SEGREDO_APP, pagadorEmail: 'pagador@agendapro.teste',
      redirectUri: 'https://x.supabase.co/functions/v1/mp-salao',
      painelUrl: 'https://www.agendaprogestao.com.br/app.html', mpApi: 'http://mp',
      avisoUrl: id => 'https://x.supabase.co/functions/v1/mp-salao?aviso=' + id,
    }, env),
  };
}
const pixAberto = (extra = {}) => Object.assign({
  id: PIX, salao: SALAO, valor: 25, expiraEm: '2026-12-27T16:00:00.000Z', mpPagamentoId: null,
  copiaCola: null, qr: null, pagoEm: null, semHorario: false, casa: 'Studio Pix', nome: 'Bia Lima Souza',
  conta: { access: TOKEN_SALAO, refresh: 'TG-1', expiraEm: '2027-06-01T00:00:00.000Z' } }, extra);

/* ═══════════════════════════════════════════════════════════════════════ */
secao('1. Conectar');
{
  const r = await conectarInicio(contexto(mpDeMentira(), bancoDeMentira(), { clientSecret: '' }), SALAO, QUEM);
  igual('sem as chaves do AgendaPro no servidor: 503, e nada é feito', r.status, 503);

  const banco = bancoDeMentira({ mp_conexao_iniciar: new Error('Só o dono ou quem administra') });
  const r2 = await conectarInicio(contexto(mpDeMentira(), banco), SALAO, QUEM);
  igual('quem não é da gestão: 403 (o banco decide)', r2.status, 403);
  igual('e o banco recebeu o salão e quem pediu', banco.chamadas[0].args, { p_salao: SALAO, p_quem: QUEM });

  const r3 = await conectarInicio(contexto(mpDeMentira(), bancoDeMentira()), 'nao-e-salao', QUEM);
  igual('salão que não é uuid: 400', r3.status, 400);

  const r4 = await conectarInicio(contexto(mpDeMentira(), bancoDeMentira({ mp_conexao_iniciar: 'estado-abc' })),
                                  SALAO, QUEM);
  const u = new URL(r4.corpo.url);
  igual('a dona: o endereço do Mercado Pago', u.origin + u.pathname, 'https://auth.mercadopago.com.br/authorization');
  igual('com o state do banco', u.searchParams.get('state'), 'estado-abc');
  igual('a aplicação do AgendaPro', u.searchParams.get('client_id'), 'APP-ID');
  igual('e a volta para a borda', u.searchParams.get('redirect_uri'), 'https://x.supabase.co/functions/v1/mp-salao');
  verdade('o segredo da aplicação não vai no endereço', !r4.corpo.url.includes(SEGREDO_APP));
  verdade('a função de montar o endereço é a mesma',
    urlDeAutorizacao(contexto(null, null), 'z').includes('state=z'));
}

secao('2. A volta do Mercado Pago');
{
  const q = s => new URLSearchParams(s);
  const ctx = (banco) => contexto(mpDeMentira(), banco || bancoDeMentira({ mp_conexao_concluir: SALAO }));
  igual('a dona cancelou na tela do Mercado Pago', (await conectarVolta(ctx(), q('error=access_denied'))).redirect,
        'https://www.agendaprogestao.com.br/app.html?mp=cancelado');
  igual('sem código: erro', (await conectarVolta(ctx(), q('state=x'))).redirect,
        'https://www.agendaprogestao.com.br/app.html?mp=erro');

  const banco = bancoDeMentira({ mp_conexao_concluir: SALAO });
  const r = await conectarVolta(ctx(banco), q('code=CODIGO-BOM&state=estado-abc'));
  igual('a volta certa: conectado, e em qual salão', r.redirect,
        'https://www.agendaprogestao.com.br/app.html?mp=conectado&salao=' + SALAO);
  const g = banco.chamadas[0];
  igual('grava pelo banco, com o state', [g.nome, g.args.p_estado], ['mp_conexao_concluir', 'estado-abc']);
  igual('o número da conta vira texto', g.args.p_user_id, '123456789');
  igual('com a credencial e a renovação', [g.args.p_access, g.args.p_refresh], [TOKEN_SALAO, 'TG-1']);
  igual('que vence em 180 dias', g.args.p_expira_em, new Date(AGORA.getTime() + 15552000000).toISOString());

  const expirou = bancoDeMentira({ mp_conexao_concluir: new Error('A conexão expirou. Toque em Conectar') });
  igual('state velho: expirou', (await conectarVolta(ctx(expirou), q('code=CODIGO-BOM&state=velho'))).redirect,
        'https://www.agendaprogestao.com.br/app.html?mp=expirou');
  const b2 = bancoDeMentira();
  igual('código que o Mercado Pago não aceita: erro', (await conectarVolta(ctx(b2), q('code=RUIM&state=s'))).redirect,
        'https://www.agendaprogestao.com.br/app.html?mp=erro');
  igual('e nada é gravado', b2.chamadas.length, 0);
}

secao('3. O Pix do sinal');
{
  const banco0 = bancoDeMentira();
  const r0 = await pixDoSinal(contexto(mpDeMentira(), banco0, { pagadorEmail: '' }), { acao: 'criar', tokens: [TOKEN] });
  igual('sem o e-mail do pagador configurado: 503', r0.status, 503);
  for (const [rot, tokens] of [['sem segredo', []], ['segredo que não é uuid', ['abc']],
                               ['mais de quatro', [TOKEN, TOKEN, TOKEN, TOKEN, TOKEN]]]) {
    const r = await pixDoSinal(contexto(mpDeMentira(), banco0), { acao: 'criar', tokens });
    igual(rot + ': 400', r.status, 400);
  }
  igual('e o banco nem é chamado', banco0.chamadas.length, 0);

  const r1 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira()), { acao: 'criar', tokens: [TOKEN] });
  igual('horário que não existe: 404', r1.status, 404);
  const r2 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira({ sinal_pix_abrir: { semConta: true } })),
                              { acao: 'criar', tokens: [TOKEN] });
  igual('salão sem Mercado Pago: online false (a tela fica no comprovante)', r2.corpo, { online: false });
  const r3 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira({ sinal_pix_abrir: { semPix: true, pago: true, vencido: false } })),
                              { acao: 'criar', tokens: [TOKEN] });
  igual('o dono já confirmou pelo comprovante: pago', r3.corpo, { online: true, pago: true, vencido: false });
  const r4 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira({ sinal_pix_abrir: pixAberto({ conta: null }) })),
                              { acao: 'criar', tokens: [TOKEN] });
  igual('o salão desconectou depois: volta para o comprovante', r4.corpo, { online: false });

  const mpF = mpDeMentira();
  const banco = bancoDeMentira({ sinal_pix_abrir: pixAberto() });
  const r = await pixDoSinal(contexto(mpF, banco), { acao: 'criar', tokens: [TOKEN] });
  igual('gera o Pix: 200', r.status, 200);
  const c = mpF.chamadas.find(x => x.caminho === '/v1/payments');
  igual('NA CONTA DO SALÃO (a credencial dele)', c.auth, TOKEN_SALAO);
  igual('com o valor que o banco calculou', c.corpo.transaction_amount, 25);
  igual('Pix', c.corpo.payment_method_id, 'pix');
  igual('preso a este Pix do banco', c.corpo.external_reference, PIX);
  igual('com o aviso apontando para ele', c.corpo.notification_url, 'https://x.supabase.co/functions/v1/mp-salao?aviso=' + PIX);
  igual('vencendo no prazo do banco, no formato do Mercado Pago', c.corpo.date_of_expiration, '2026-12-27T16:00:00.000+00:00');
  igual('o pagador: o e-mail do AgendaPro e o primeiro nome dela', c.corpo.payer,
        { email: 'pagador@agendapro.teste', first_name: 'Bia' });
  igual('e a chave de idempotência é o Pix', c.idem, 'agendapro-sinal-' + PIX);
  igual('anota no banco o copia-e-cola e o QR',
        banco.chamadas.find(x => x.nome === 'sinal_pix_anotar').args,
        { p_pix: PIX, p_mp_id: '90000001', p_copia_cola: '00020126pix-90000001', p_qr: 'iVBORw0K90000001' });
  igual('a tela recebe o que precisa', r.corpo, { online: true, pago: false, valor: 25,
        copiaCola: '00020126pix-90000001', qr: 'iVBORw0K90000001', expiraEm: '2026-12-27T16:00:00.000Z' });
  verdade('e nada da credencial', !JSON.stringify(r.corpo).includes('APP_USR') && !('conta' in r.corpo));

  const mpG = mpDeMentira();
  const r5 = await pixDoSinal(contexto(mpG, bancoDeMentira({ sinal_pix_abrir: pixAberto({ copiaCola: '00020126pix-ja', qr: 'QRJA' }) })),
                              { acao: 'criar', tokens: [TOKEN] });
  igual('abrir de novo mostra o Pix guardado', [r5.corpo.copiaCola, r5.corpo.qr], ['00020126pix-ja', 'QRJA']);
  igual('sem gerar outro no Mercado Pago', mpG.chamadas.filter(x => x.metodo === 'POST').length, 0);
  const r6 = await pixDoSinal(contexto(mpG, bancoDeMentira({ sinal_pix_abrir: pixAberto({ copiaCola: '00020126pix-ja', qr: 'QRJA' }) })),
                              { acao: 'status', tokens: [TOKEN] });
  igual('a pergunta "já pagou?" não carrega o QR de novo', r6.corpo.qr, null);

  const mpH = mpDeMentira(); mpH.criarFalha = true;
  const r7 = await pixDoSinal(contexto(mpH, bancoDeMentira({ sinal_pix_abrir: pixAberto() })), { acao: 'criar', tokens: [TOKEN] });
  igual('o Mercado Pago recusou: 502, com uma frase nossa', r7.corpo, { erro: 'Não consegui gerar o Pix agora.' });
  verdade('e a resposta dele (com o e-mail do pagador) fica no log, não na tela',
    !JSON.stringify(r7.corpo).includes('pagador@'));
  const mpI = mpDeMentira(); mpI.semQr = true;
  const r8 = await pixDoSinal(contexto(mpI, bancoDeMentira({ sinal_pix_abrir: pixAberto() })), { acao: 'criar', tokens: [TOKEN] });
  igual('veio sem copia-e-cola: 502', r8.status, 502);
}

secao('4. Pagou?');
{
  const mpF = mpDeMentira();
  const banco = bancoDeMentira({ sinal_pix_abrir: pixAberto(), sinal_pix_confirmar: { pago: true, semHorario: false } });
  await pixDoSinal(contexto(mpF, banco), { acao: 'criar', tokens: [TOKEN] });
  const p = mpF.pagamentos.get('90000001');

  const aberto = pixAberto({ mpPagamentoId: '90000001', copiaCola: '00020126pix-90000001' });
  const banco2 = bancoDeMentira({ sinal_pix_abrir: aberto, sinal_pix_confirmar: { pago: true, semHorario: false } });
  const r1 = await pixDoSinal(contexto(mpF, banco2), { acao: 'status', tokens: [TOKEN] });
  igual('ainda não pagou: pago false', r1.corpo.pago, false);
  igual('e nada é confirmado', banco2.chamadas.filter(x => x.nome === 'sinal_pix_confirmar').length, 0);

  p.status = 'approved';
  const r2 = await pixDoSinal(contexto(mpF, banco2), { acao: 'status', tokens: [TOKEN] });
  igual('aprovado no Mercado Pago: pago', r2.corpo, { online: true, pago: true, semHorario: false });
  igual('confirmado no banco com o valor que o Mercado Pago diz que caiu',
        banco2.chamadas.find(x => x.nome === 'sinal_pix_confirmar').args,
        { p_pix: PIX, p_mp_id: '90000001', p_valor: 25 });

  const outro = pixAberto({ id: '55555555-5555-4555-8555-555555555555', mpPagamentoId: '90000001' });
  const banco3 = bancoDeMentira({ sinal_pix_abrir: outro, sinal_pix_confirmar: { pago: true } });
  const r3 = await pixDoSinal(contexto(mpF, banco3), { acao: 'status', tokens: [TOKEN] });
  verdade('pagamento aprovado, mas de OUTRO Pix: não confirma este',
    r3.corpo.pago === false && !banco3.chamadas.some(x => x.nome === 'sinal_pix_confirmar'));

  const vencido = pixAberto({ expiraEm: '2026-12-27T14:59:00.000Z', copiaCola: 'x' });
  const r4 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira({ sinal_pix_abrir: vencido })),
                              { acao: 'status', tokens: [TOKEN] });
  igual('passou do vencimento sem pagar: vencido', r4.corpo, { online: true, pago: false, vencido: true });
  const r5 = await pixDoSinal(contexto(mpDeMentira(), bancoDeMentira({ sinal_pix_abrir: pixAberto({ pagoEm: '2026-12-27T15:01:00Z', semHorario: true }) })),
                              { acao: 'status', tokens: [TOKEN] });
  igual('pago de um horário que já não existia: a tela sabe', r5.corpo, { online: true, pago: true, semHorario: true });
}

secao('5. A credencial renova sozinha');
{
  const mpF = mpDeMentira();
  const quase = pixAberto({ conta: { access: TOKEN_SALAO, refresh: 'TG-1', expiraEm: '2027-01-01T00:00:00.000Z' } });
  const banco = bancoDeMentira({ sinal_pix_abrir: quase });
  await pixDoSinal(contexto(mpF, banco), { acao: 'criar', tokens: [TOKEN] });
  const renovou = banco.chamadas.find(x => x.nome === 'mp_token_atualizar');
  igual('faltando menos de uma semana: renova e grava', renovou && [renovou.args.p_salao, renovou.args.p_access],
        [SALAO, 'APP_USR-renovado']);
  igual('e o Pix já sai com a credencial nova',
        mpF.chamadas.find(x => x.caminho === '/v1/payments').auth, 'APP_USR-renovado');

  const mpG = mpDeMentira(); mpG.renovacaoFalha = true;
  const banco2 = bancoDeMentira({ sinal_pix_abrir: quase });
  await pixDoSinal(contexto(mpG, banco2), { acao: 'criar', tokens: [TOKEN] });
  igual('renovação recusada: segue com a que ainda vale',
        mpG.chamadas.find(x => x.caminho === '/v1/payments').auth, TOKEN_SALAO);

  const mpH = mpDeMentira();
  const banco3 = bancoDeMentira({ sinal_pix_abrir: pixAberto() });
  await pixDoSinal(contexto(mpH, banco3), { acao: 'criar', tokens: [TOKEN] });
  verdade('longe de vencer: não renova', !mpH.chamadas.some(x => x.caminho === '/oauth/token'));
}

secao('6. O aviso nunca é acreditado');
{
  const mpF = mpDeMentira();
  await pixDoSinal(contexto(mpF, bancoDeMentira({ sinal_pix_abrir: pixAberto() })), { acao: 'criar', tokens: [TOKEN] });
  const guardado = pixAberto({ mpPagamentoId: '90000001' });

  const b0 = bancoDeMentira({ sinal_pix_ler: guardado });
  igual('aviso sem Pix válido: 200, e nada', (await aviso(contexto(mpF, b0), 'qualquer', {}, new URLSearchParams())).status, 200);
  igual('sem nem olhar o banco', b0.chamadas.length, 0);

  const b1 = bancoDeMentira({ sinal_pix_ler: guardado, sinal_pix_confirmar: { pago: true } });
  const r1 = await aviso(contexto(mpF, b1), PIX, { type: 'payment', data: { id: '90000001' } }, new URLSearchParams());
  verdade('aviso de pagamento ainda pendente: 200, e não confirma',
    r1.status === 200 && !b1.chamadas.some(x => x.nome === 'sinal_pix_confirmar'));

  const b2 = bancoDeMentira({ sinal_pix_ler: guardado, sinal_pix_confirmar: { pago: true } });
  await aviso(contexto(mpF, b2), PIX, { type: 'payment', data: { id: '99999999' } }, new URLSearchParams());
  verdade('aviso inventado (pagamento que não existe na conta do salão): não confirma',
    !b2.chamadas.some(x => x.nome === 'sinal_pix_confirmar'));

  mpF.pagamentos.get('90000001').status = 'approved';
  const b3 = bancoDeMentira({ sinal_pix_ler: guardado, sinal_pix_confirmar: { pago: true } });
  await aviso(contexto(mpF, b3), PIX, {}, new URLSearchParams('aviso=' + PIX + '&data.id=90000001&type=payment'));
  igual('aviso verdadeiro (o id no endereço, como o Mercado Pago manda): confirma',
        b3.chamadas.filter(x => x.nome === 'sinal_pix_confirmar').length, 1);

  const b4 = bancoDeMentira({ sinal_pix_ler: guardado, sinal_pix_confirmar: { pago: true } });
  await aviso(contexto(mpF, b4), PIX, {}, new URLSearchParams('topic=merchant_order&id=777'));
  igual('aviso de "pedido" (outro número): confere pelo pagamento guardado e confirma',
        b4.chamadas.filter(x => x.nome === 'sinal_pix_confirmar').length, 1);

  const b5 = bancoDeMentira({ sinal_pix_ler: pixAberto({ mpPagamentoId: '90000001', pagoEm: '2026-12-27T15:02:00Z' }) });
  const antes = mpF.chamadas.length;
  await aviso(contexto(mpF, b5), PIX, { data: { id: '90000001' } }, new URLSearchParams());
  igual('já pago: nem pergunta ao Mercado Pago', mpF.chamadas.length, antes);

  const mpR = mpDeMentira(); mpR.redeCaiu = true;
  const r6 = await aviso(contexto(mpR, bancoDeMentira({ sinal_pix_ler: guardado })), PIX, { data: { id: '1' } },
                         new URLSearchParams());
  igual('a rede caiu: 200 mesmo assim (senão o Mercado Pago insiste por dias)', r6.status, 200);
}

secao('7. Nada de credencial no log');
{
  const tudo = logs.join('\n');
  verdade('houve log (os erros acima foram registrados)', logs.length > 0);
  verdade('sem a credencial do salão', !tudo.includes(TOKEN_SALAO) && !tudo.includes('APP_USR-renovado'));
  verdade('sem o segredo da aplicação', !tudo.includes(SEGREDO_APP));
}

console.error = errOriginal;
console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);
