/* ===========================================================================
   AgendaPro — o sinal pago por Pix no Mercado Pago do salão (66_pix_sinal)

     bash tests/bancada/subir.sh          (deixe rodando noutro terminal)
     PLAYWRIGHT=/caminho/node_modules/playwright node tests/pix-sinal-tela.test.mjs

   "Conecta o Mercado Pago do salão": o dono conecta, e quem marca pelo link
   paga o sinal por um QR gerado na conta dele; pagou, o horário se confirma.
   A bancada usa a MESMA borda que vai para o ar (mp-salao/mp.js), com um
   Mercado Pago de mentira no lugar do de verdade.

     1. painel: o cartão no sinal; Conectar abre o Mercado Pago numa aba
        nova, e a volta cai no painel conectado;
     2. link: marcou, aparece o QR, o copia-e-cola e o prazo; "Já paguei"
        antes de pagar diz que ainda não chegou; pagou, a tela confirma;
     3. o aviso do Mercado Pago se perdeu: a tela confirma sozinha;
        "Meus horários" mostra o MESMO Pix;
     4. salão que confirma à mão: pago, e a decisão continua com o dono;
     5. Mercado Pago fora do ar: a chave Pix de sempre;
     6. o painel mostra os sinais recebidos; Desconectar volta tudo ao
        comprovante;
     7. nenhuma credencial do Mercado Pago chega ao navegador.
   =========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const exigir = createRequire(import.meta.url);
const { chromium } = exigir(process.env.PLAYWRIGHT || 'playwright');
const CHROMIUM = process.env.CHROMIUM || '/opt/pw-browsers/chromium';
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASE = process.env.BANCADA || 'http://127.0.0.1:8123';

let passou = 0, falhou = 0;
const ok  = m => { console.log('  ✓ ' + m); passou++; };
const nao = (m, d) => { console.log('  ✗ ' + m + (d ? '\n      ' + d : '')); falhou++; };
const igual = (m, a, b) => JSON.stringify(a) === JSON.stringify(b) ? ok(m)
  : nao(m, `esperava ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
const verdade = (m, c, d) => c ? ok(m) : nao(m, d || 'esperava verdadeiro');
const secao = t => console.log('\n' + t);
const sql = q => execSync('psql -At -v ON_ERROR_STOP=1', { input: q, env: { ...process.env,
  PGHOST: process.env.PGHOST || '/tmp', PGPORT: process.env.PGPORT || '5444',
  PGUSER: process.env.PGUSER || 'postgres', PGDATABASE: process.env.PGBANCO || 'app' } }).toString().trim();
const bancada = (caminho, corpo) => fetch(BASE + caminho, { method: 'POST',
  headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) }).then(r => r.json());

function aba(){
  const g = {};
  const j = { AGENDAPRO:{ url:BASE, chave:'k', ambiente:'bancada' },
    localStorage:{ getItem:k=>(k in g?g[k]:null), setItem:(k,v)=>{g[k]=String(v)},
                   removeItem:k=>{delete g[k]} } };
  new Function('window','console','fetch','localStorage',
    fs.readFileSync(path.join(RAIZ,'dados.js'),'utf8'))(
    j, { info(){}, error(){}, log(){} }, fetch, j.localStorage);
  return j.Dados;
}
const m = Date.now().toString(36) + Math.floor(Math.random() * 1000);
const n7 = String(Date.now() % 10000000).padStart(7, '0');
const tel = k => '51' + '9' + (n7 + String(k)).slice(-8).padStart(8, '1');
const masc = d => `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`;

const dona = aba();
await dona.criarConta({ email:`px-${m}@teste.com`, senha:'minhasenhaboa',
  nome:'Ju Barbosa', telefone:'+5511' + (900000000 + Math.floor(Math.random() * 89999999)) });
const cr = await dona.chamar('criar_salao', { p_nome_salao:'Studio Pix ' + m, p_tipo:'salao',
  p_telefone:'(11) 98111-3251', p_documento:null, p_origem:null });
const SALAO = cr[0].salao_id, SLUG = cr[0].slug;
const prof = (await dona.lista('profissionais', { salaoId: SALAO }))[0];
for(let i = 0; i <= 6; i++)
  await dona.inserir('jornadas', { profissionalId: prof.id, diaSemana:i, inicio:'08:00', fim:'19:00' });
await dona.inserir('servicos', { salaoId: SALAO, nome:'Corte', duracaoMin:30, intervaloMin:0,
  preco:80, ativo:true, aceitaOnline:true, categoria:'Cabelo' });
const REGRA = 'Devolvo o sinal se cancelar até 24 horas antes.';
await dona.atualizar('saloes', SALAO, { cfg: { diasLiberados:30, cor:'#B8356B', confirmaAuto:true,
  pagamentos: { formas: ['pix'], obs: '', pix: 'pix@studiopix.com.br',
    sinal: { tipo:'pct', valor:10, prazoMin:60, titular:'Ju Barbosa', regra: REGRA } } } });

const doBanco = token => {
  const l = sql(`select status || '|' || sinal_exigido || '|' || sinal_pago || '|' || coalesce(sinal_ref, '')
                   from public.agendamentos where gerenciar_token = '${token}'`);
  const [status, exigido, pago, ref] = l.split('|');
  return { status, exigido: Number(exigido), pago: Number(pago), ref };
};
const pixDoBanco = token => sql(`select count(*) || '|' || coalesce(max(sp.valor)::text, '')
    || '|' || coalesce(max(sp.mp_pagamento_id), '') || '|' || (max(sp.pago_em) is not null)
  from public.sinal_pix sp join public.agendamentos a on a.id = any(sp.agendamentos)
  where a.gerenciar_token = '${token}'`).split('|');

const nav = await chromium.launch({ executablePath: CHROMIUM });
const erros = [];
// Tudo o que a borda e o banco mandam ao navegador, para conferir no fim que
// nenhuma credencial do Mercado Pago veio junto.
const respostas = [];
function escutar(p, onde){
  p.on('pageerror', e => erros.push(onde + ': ' + e.message));
  p.on('response', async r => {
    if(!/functions\/v1\/mp-salao|rpc\/(pix_automatico|mp_conta_ver)/.test(r.url())) return;
    try{ respostas.push({ url: r.url(), corpo: await r.text() }); }catch(e){}
  });
}

async function abrirPainel(){
  const ctx = await nav.newContext({ viewport:{ width:1280, height:900 } });
  // No contexto, e não na página: a aba que o Conectar abre também precisa.
  await ctx.addInitScript(([b, s]) => { window.AGENDAPRO = { url:b, chave:'k', ambiente:'bancada' };
    localStorage.setItem('agendapro.sessao', JSON.stringify(s)); }, [BASE, dona.sessao()]);
  const p = await ctx.newPage();
  escutar(p, 'painel');
  p.on('dialog', d => d.accept());
  await p.goto(BASE + '/app.html');
  await esperarPainel(p);
  return { ctx, p };
}
async function esperarPainel(p){
  await p.waitForFunction(() => typeof bd !== 'undefined' && bd && Array.isArray(bd.saloes)
    && bd.profissionais.length, null, { timeout: 20000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => { try{ fecharModal(); }catch(e){} if(typeof pdFechar === 'function') pdFechar(true); });
}
const textoDoCartao = p => p.evaluate(() =>
  (document.getElementById('cartaoMpSalao') || {}).innerText || '').then(t => t.replace(/\s+/g, ' '));

/* Marca um Corte pelo link e deixa a página aberta na tela de pronto. */
async function marcarNoLink(dia, nome, fone){
  const ctx = await nav.newContext({ viewport:{ width:390, height:880 }, isMobile:true, hasTouch:true });
  const p = await ctx.newPage();
  escutar(p, 'link');
  const chamadas = [];
  p.on('request', r => { if(/functions\/v1\/mp-salao/.test(r.url())) chamadas.push(r.postData() || ''); });
  await p.goto(BASE + '/agendar.html?salao=' + SLUG);
  await p.waitForFunction(() => typeof tela !== 'undefined' && tela === 'capa', null, { timeout: 15000 });
  await p.waitForTimeout(700);
  await p.click('.boas-cta'); await p.waitForTimeout(300);
  await p.click('#listaServicos .sv-cartao:has-text("Corte")'); await p.click('#btPrincipal'); await p.waitForTimeout(300);
  if(await p.evaluate(() => tela === 'quem')){ await p.click('#quemMim'); await p.waitForTimeout(500); }
  if(await p.evaluate(() => tela === 'prof')) await p.click('#btPrincipal');
  await p.waitForTimeout(1800);
  await p.locator('#listaDias .dia:not(.sem)').nth(dia).click();
  await p.waitForFunction(() => document.querySelectorAll('#listaHoras .hora').length > 0, null, { timeout: 10000 });
  await p.click('#listaHoras .hora'); await p.click('#btPrincipal'); await p.waitForTimeout(800);
  if(await p.isVisible('#dNome')) await p.fill('#dNome', nome);
  if(await p.isVisible('#dTel')) await p.fill('#dTel', masc(fone));
  if(await p.isVisible('#dNasc')) await p.fill('#dNasc', '1990-01-01');
  if(await p.isVisible('#dEmail')) await p.fill('#dEmail', `x-${fone}@t.com`);
  if(await p.evaluate(() => tela === 'dados')){ await p.click('#btPrincipal'); await p.waitForTimeout(1200); }
  if(await p.isVisible('#cfPagamento .cf-pag-op[data-forma="pix"]')){
    await p.click('#cfPagamento .cf-pag-op[data-forma="pix"]'); await p.waitForTimeout(300);
  }
  await p.click('#btPrincipal');
  await p.waitForFunction(() => tela === 'pronto', null, { timeout: 15000 });
  await p.waitForTimeout(1500);
  const token = await p.evaluate(() => (tokensDoSinal || [])[0] || null);
  return { ctx, p, token, chamadas };
}
const bolha = p => p.evaluate(() => {
  const b = document.getElementById('bolhaConfirmacao');
  const img = b.querySelector('img.pix-qr');
  const cop = b.querySelector('.folha-copiar');
  return { txt: b.innerText.replace(/\s+/g, ' '), qr: img ? img.getAttribute('src') : '',
           codigo: cop ? (cop.dataset.codigo || '') : '', chave: cop ? (cop.dataset.chave || '') : '',
           zap: !!b.querySelector('a.sinal-zap') };
});
const titulo = p => p.textContent('#p-pronto h2').then(t => t.trim());
const chip = p => p.evaluate(() => (document.querySelector('#resumoPronto .cf-chip-linha') || {}).innerText || '')
  .then(t => t.trim());

/* ══════════════════════════════════════════════════════════════════════════
   0 — SEM MERCADO PAGO, O CAMINHO DE SEMPRE
   ══════════════════════════════════════════════════════════════════════════ */
secao('0. Antes de conectar: a chave Pix e o comprovante, como sempre');
{
  const { ctx, p, chamadas } = await marcarNoLink(1, 'Ana Antes', tel(1));
  igual('o título diz o que falta', await titulo(p), 'Falta só o sinal!');
  const b = await bolha(p);
  verdade('mostra a chave Pix, com Copiar e o comprovante pelo WhatsApp',
    b.chave === 'pix@studiopix.com.br' && b.zap && !b.qr, JSON.stringify(b));
  igual('e nem pergunta à borda do Mercado Pago', chamadas.length, 0);
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════
   1 — O PAINEL CONECTA
   ══════════════════════════════════════════════════════════════════════════ */
secao('1. Painel: Conectar Mercado Pago');
let painel = await abrirPainel();
{
  const { ctx, p } = painel;
  await p.evaluate(() => { irPara('salao'); trocarAbaSalao('dados'); });
  await p.waitForFunction(() => /Conectar Mercado Pago/.test(
    (document.getElementById('cartaoMpSalao') || {}).innerText || ''), null, { timeout: 10000 });
  verdade('o cartão aparece dentro do sinal, para o dono', await p.isVisible('#campoSinal #cartaoMpSalao'));
  verdade('a recepção não vê o cartão (para onde vai o dinheiro é decisão do dono)', await p.evaluate(() => {
    const real = window.meuPapel;
    window.meuPapel = () => 'recepcao';
    try{ pintarMpSalao(); return document.getElementById('cartaoMpSalao').hidden; }
    finally{ window.meuPapel = real; pintarMpSalao(); }
  }));
  const t = await textoDoCartao(p);
  verdade('e explica: QR na hora, dinheiro na conta do salão, confirma sozinho',
    /QR do Pix/.test(t) && /cai direto na conta do salão/.test(t) && /se confirma sozinho/.test(t), t);

  const [nova] = await Promise.all([ctx.waitForEvent('page'), p.click('#btConectarMp')]);
  await nova.waitForURL(/app\.html/, { timeout: 15000 });
  escutar(nova, 'painel (aba nova)');
  await esperarPainel(nova);
  await nova.waitForFunction(() => /Mercado Pago conectado!/.test(
    (document.getElementById('cartaoMpSalao') || {}).innerText || ''), null, { timeout: 10000 });
  ok('o Mercado Pago abriu numa aba nova, autorizou, e a volta caiu no painel conectado');
  igual('na tela certa: Meu negócio → Dados', await nova.evaluate(() => [telaAtual, subAbaSalao]), ['salao', 'dados']);
  verdade('o endereço volta limpo (sem ?mp=)', !/[?&]mp=/.test(nova.url()), nova.url());
  const tn = await textoDoCartao(nova);
  verdade('o cartão diz conectado, com o final da conta, numa faixa só',
    /Mercado Pago conectado! \(conta final 6789\)/.test(tn) && (tn.match(/conectado/gi) || []).length === 1, tn);
  igual('no banco: a conta do salão guardada', sql(`select mp_user_id || '|' || (access_token like 'APP_USR-falso-%')
    from public.mp_contas where salao_id = '${SALAO}'`), '123456789|true');
  await nova.close();

  verdade('a aba de origem avisou que o Mercado Pago abriu noutra aba',
    /abriu numa aba nova/.test(await textoDoCartao(p)), await textoDoCartao(p));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForFunction(() => /Conectado ao Mercado Pago/.test(
    (document.getElementById('cartaoMpSalao') || {}).innerText || ''), null, { timeout: 10000 });
  ok('e, ao voltar para ela, se atualiza sozinha');

  // A volta cancelada e a expirada dizem o que aconteceu, sem mudar nada.
  const volta = await ctx.newPage();
  escutar(volta, 'painel (volta)');
  await volta.goto(BASE + '/functions/v1/mp-salao?error=access_denied&state=x');
  await esperarPainel(volta);
  const tv = await textoDoCartao(volta);
  verdade('cancelar no Mercado Pago volta com "cancelada. Nada mudou."', /cancelada\. Nada mudou\./.test(tv), tv);
  await volta.goto(BASE + '/functions/v1/mp-salao?code=CODIGO-FALSO&state=' + 'f'.repeat(64));
  await esperarPainel(volta);
  const te = await textoDoCartao(volta);
  verdade('um state que não existe volta com "expirou"', /expirou/.test(te), te);
  igual('e a conta continua a mesma', sql(`select count(*) from public.mp_contas where salao_id = '${SALAO}'`), '1');
  await volta.close();
}

/* ══════════════════════════════════════════════════════════════════════════
   2 — O LINK: O QR, E PAGOU, CONFIRMOU
   ══════════════════════════════════════════════════════════════════════════ */
secao('2. Link: o QR do Pix, e pagou, confirmou');
{
  const { ctx, p, token } = await marcarNoLink(2, 'Bia Pix', tel(2));
  igual('o título diz o que falta', await titulo(p), 'Falta só o sinal!');
  await p.waitForSelector('#bolhaConfirmacao .pix-aberto', { timeout: 10000 });
  const b = await bolha(p);
  verdade('mostra o QR (imagem do Mercado Pago)', b.qr.startsWith('data:image/png;base64,'), b.qr.slice(0, 40));
  verdade('o copia-e-cola, com Copiar', b.codigo.startsWith('00020126') && /Pix copia e cola/.test(b.txt), b.txt);
  verdade('o valor que o banco calculou (10% de R$ 80)', /R\$\s?8,00/.test(b.txt), b.txt);
  verdade('até quando pagar, e que depois o horário é liberado', /Pague até .+ volta a ficar livre/.test(b.txt), b.txt);
  verdade('a regra de cancelamento', /Cancelamento: Devolvo o sinal/.test(b.txt), b.txt);
  verdade('sem a chave manual nem o comprovante pelo WhatsApp', !b.zap && !b.txt.includes('pix@studiopix'), b.txt);
  verdade('um "QR" que não é imagem não entra na página', await p.evaluate(() =>
    !/onerror/.test(blocoDoPix({ valor: 8, copiaCola: '0002', qr: '"><img src=x onerror=alert(1)>' }, null))));
  const [n, valor, mpId, pago] = pixDoBanco(token);
  verdade('no banco: um Pix, de 8, com o pagamento do Mercado Pago anotado',
    n === '1' && Number(valor) === 8 && /^7\d+$/.test(mpId) && pago === 'false', [n, valor, mpId, pago].join('|'));
  igual('o horário: pendente, nada pago', doBanco(token), { status:'pendente', exigido:8, pago:0, ref:'' });

  await p.click('#bolhaConfirmacao .pix-ja');
  await p.waitForFunction(() => /Ainda não recebemos o Pix/.test(
    (document.querySelector('#bolhaConfirmacao .pix-nota') || {}).innerText || ''), null, { timeout: 8000 });
  ok('"Já paguei" antes de pagar: diz que ainda não chegou');

  const pg = await bancada('/mp-falso/pagar', { token });
  verdade('a cliente pagou (e o Mercado Pago avisou)', pg.ok, JSON.stringify(pg));
  await p.waitForFunction(() => document.querySelector('#p-pronto h2').textContent.trim() === 'Agendamento confirmado!',
    null, { timeout: 15000 });
  ok('a tela confirmou sozinha');
  verdade('com o selo "Confirmado" e "Sinal pago!"',
    /Confirmado/.test(await chip(p)) && /Sinal pago!/.test((await bolha(p)).txt), (await bolha(p)).txt);
  igual('no banco: confirmado, sinal pago, com a referência do Mercado Pago',
    doBanco(token), { status:'confirmado', exigido:8, pago:8, ref:'mercadopago:' + mpId });
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════
   3 — O AVISO SE PERDEU; "MEUS HORÁRIOS" MOSTRA O MESMO PIX
   ══════════════════════════════════════════════════════════════════════════ */
secao('3. O aviso se perdeu: a tela confere sozinha; "Meus horários" mostra o mesmo Pix');
{
  const { ctx, p, token } = await marcarNoLink(3, 'Cris Perdido', tel(3));
  await p.waitForSelector('#bolhaConfirmacao .pix-aberto', { timeout: 10000 });
  const antes = (await bolha(p)).codigo;
  await p.evaluate(() => abrirMeus());
  await p.waitForTimeout(2500);
  await p.click('button:has-text("Como pagar o sinal")');
  await p.waitForSelector('#pixFolha .pix-aberto', { timeout: 10000 });
  const naFolha = await p.evaluate(() => {
    const f = document.querySelector('#folha .folha');
    return { txt: f.innerText.replace(/\s+/g, ' '), codigo: f.querySelector('.folha-copiar').dataset.codigo,
             qr: !!f.querySelector('img.pix-qr') };
  });
  verdade('"Como pagar o sinal" abre o MESMO Pix, com o QR', naFolha.codigo === antes && naFolha.qr, naFolha.txt);
  igual('e continua um Pix só no banco', pixDoBanco(token)[0], '1');

  const pg = await bancada('/mp-falso/pagar', { token, semAviso: true });
  verdade('pagou, e o aviso do Mercado Pago não chegou', pg.ok, JSON.stringify(pg));
  await p.waitForFunction(() => /Sinal pago!/.test((document.getElementById('pixFolha') || {}).innerText || ''),
    null, { timeout: 15000 });
  ok('a folha confirmou sozinha (a tela perguntou ao Mercado Pago)');
  igual('no banco: confirmado, sinal pago', [doBanco(token).status, doBanco(token).pago], ['confirmado', 8]);
  await p.evaluate(() => fecharFolha(true));
  await p.waitForTimeout(2500);
  const lista = await p.evaluate(() => document.body.innerText);
  verdade('e "Meus horários" não pede mais o sinal', !/Como pagar o sinal/.test(lista), lista.slice(0, 300));
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════
   4 — O SALÃO QUE CONFIRMA À MÃO
   ══════════════════════════════════════════════════════════════════════════ */
secao('4. Salão que confirma à mão: pago, e quem confirma é o dono');
sql(`update public.saloes set cfg = jsonb_set(cfg, '{confirmaAuto}', 'false') where id = '${SALAO}'`);
{
  const { ctx, p, token } = await marcarNoLink(4, 'Duda Espera', tel(4));
  await p.waitForSelector('#bolhaConfirmacao .pix-aberto', { timeout: 10000 });
  await bancada('/mp-falso/pagar', { token });
  await p.waitForFunction(() => document.querySelector('#p-pronto h2').textContent.trim() === 'Sinal pago!',
    null, { timeout: 15000 });
  ok('a tela diz "Sinal pago!"');
  verdade('e que falta o salão confirmar', /Aguardando confirmação do salão/.test(await chip(p))
    && /assim que o salão confirmar/.test((await bolha(p)).txt), (await bolha(p)).txt);
  igual('no banco: pendente, com o sinal pago', [doBanco(token).status, doBanco(token).pago], ['pendente', 8]);
  await ctx.close();
}
sql(`update public.saloes set cfg = jsonb_set(cfg, '{confirmaAuto}', 'true') where id = '${SALAO}'`);

/* ══════════════════════════════════════════════════════════════════════════
   5 — O MERCADO PAGO FORA DO AR
   ══════════════════════════════════════════════════════════════════════════ */
secao('5. Mercado Pago fora do ar: a chave Pix de sempre');
await bancada('/mp-falso/quebrar', { quebrado: true });
{
  const { ctx, p } = await marcarNoLink(5, 'Eva Fora', tel(5));
  await p.waitForFunction(() => !/Gerando o Pix/.test(document.getElementById('bolhaConfirmacao').innerText),
    null, { timeout: 15000 });
  const b = await bolha(p);
  verdade('mostra a chave Pix e o comprovante, sem QR', b.chave === 'pix@studiopix.com.br' && b.zap && !b.qr, b.txt);
  await ctx.close();
}
await bancada('/mp-falso/quebrar', { quebrado: false });

/* ══════════════════════════════════════════════════════════════════════════
   6 — O PAINEL: O QUE ENTROU, E DESCONECTAR
   ══════════════════════════════════════════════════════════════════════════ */
secao('6. Painel: os sinais recebidos, e Desconectar');
{
  await painel.ctx.close();
  painel = await abrirPainel();
  const { ctx, p } = painel;
  await p.evaluate(() => { irPara('salao'); trocarAbaSalao('dados'); });
  await p.waitForFunction(() => /Últimos sinais recebidos/.test(
    (document.getElementById('cartaoMpSalao') || {}).innerText || ''), null, { timeout: 10000 });
  const t = await textoDoCartao(p);
  verdade('mostra os três sinais pagos, com quem pagou', (t.match(/R\$\s?8,00/g) || []).length === 3
    && /Bia Pix/.test(t) && /Cris Perdido/.test(t) && /Duda Espera/.test(t), t);

  await p.click('#cartaoMpSalao button:has-text("Desconectar")');
  await p.waitForFunction(() => /Conectar Mercado Pago/.test(
    (document.getElementById('cartaoMpSalao') || {}).innerText || ''), null, { timeout: 10000 });
  verdade('desconectou, e diz que o sinal voltou para a chave Pix', /voltou para a chave Pix/.test(await textoDoCartao(p)));
  igual('no banco: a credencial apagada', sql(`select count(*) from public.mp_contas where salao_id = '${SALAO}'`), '0');
  await ctx.close();
}
{
  const { ctx, p, chamadas } = await marcarNoLink(6, 'Fê Depois', tel(6));
  const b = await bolha(p);
  verdade('o link voltou à chave Pix e ao comprovante', b.chave === 'pix@studiopix.com.br' && b.zap && !b.qr, b.txt);
  igual('sem perguntar à borda', chamadas.length, 0);
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════
   7 — NENHUMA CREDENCIAL NO NAVEGADOR
   ══════════════════════════════════════════════════════════════════════════ */
secao('7. Nenhuma credencial do Mercado Pago chega ao navegador');
verdade(`li o que a borda e o banco mandaram ao navegador (${respostas.length} respostas)`, respostas.length >= 8);
const vazou = respostas.filter(r => /APP_USR-|TG-falso|segredo-teste|access_?token|refresh/i.test(r.corpo));
verdade('nenhuma traz token, refresh ou segredo do Mercado Pago', vazou.length === 0,
  vazou.map(r => r.url).join(', '));

verdade('sem erro de JavaScript', erros.length === 0, erros.join(' | '));
await nav.close();
console.log(falhou ? `\n✗ ${falhou} de ${passou + falhou} falharam.` : `\n✓ ${passou} passaram, 0 falharam`);
process.exit(falhou ? 1 : 0);
