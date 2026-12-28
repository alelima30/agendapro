/* ═══════════════════════════════════════════════════════════════════════════
   "CONECTAR MEU WHATSAPP", NA TELA (65_whatsapp_proprio.sql)

   Um navegador de verdade abre o painel na bancada. De mentira só o que mora
   fora daqui: o SDK da Meta (a janela do Cadastro Incorporado) e a borda
   conectar-whatsapp, que fala com a Meta. A borda de mentira grava no banco
   pelas MESMAS funções da borda de verdade, então o que a tela lê de volta
   vem do banco.

     1. sem o appId no config, o cartão nem existe (e o SDK da Meta não baixa);
     2. com o appId, só o salão de teste vê, até `liberado`;
     3. a dona vê; o SDK é preparado antes do toque, com a versão certa;
     4. conectar o número do celular: a janela da versão 4, o código vai para
        a borda, e a mensagem de outro site é ignorada;
     5. verificar: as mensagens aprovadas passam a sair pelo número do salão;
     6. abrir de novo: o estado vem do banco, e a chave nunca chega à tela;
     7. a conexão caída explica o porquê e oferece conectar de novo;
     8. desconectar; número novo (fora do celular) é avisado como tal;
     9. janela fechada no meio, e erro da Meta;
    10. a recepção não vê; o modo suporte explica em vez de "não está pronto";
    11. o config.js de verdade: só o que é público, e o salão de teste;
    12. o aviso "Mensagens da agenda" e o histórico dizem por qual número
        saiu (o do salão para a cliente, o do AgendaPro para a equipe).
   ═══════════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const exigir = createRequire(import.meta.url);
const { chromium } = exigir(process.env.PLAYWRIGHT || 'playwright');
const CHROMIUM = process.env.CHROMIUM || '/opt/pw-browsers/chromium';
const BANCADA = process.env.BANCADA || 'http://127.0.0.1:8123';
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

let ok = 0, mau = 0;
const diz = (bom, msg, extra) => bom
  ? (ok++, console.log('  ✓ ' + msg))
  : (mau++, console.log('  ✗ ' + msg + (extra ? '\n      ' + extra : '')));
const secao = t => console.log('\n' + t);

const sql = q => execSync('psql -At -v ON_ERROR_STOP=1', { input: q, env: { ...process.env,
  PGHOST: process.env.PGHOST || '/tmp', PGPORT: process.env.PGPORT || '5444',
  PGUSER: process.env.PGUSER || 'postgres', PGDATABASE: process.env.PGBANCO || 'app' } }).toString().trim();
const aspas = s => String(s).replace(/'/g, "''");

const marca = Date.now().toString(36) + Math.floor(Math.random() * 1000);
let seq = 0;
async function conta(nome){
  const tel = '+5511' + String(900000000 + (Date.now() + (++seq) * 7919) % 99999999);
  const j = await fetch(BANCADA + '/auth/v1/signup', { method: 'POST',
    headers: { apikey: 'k', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: nome.toLowerCase().replace(/\W+/g, '') + '-' + marca + '@teste.com',
      password: 'senha-de-teste', data: { nome, telefone: tel } }) }).then(r => r.json());
  return { token: j.access_token, usuarioId: j.user.id, tel };
}
const rpc = (s, f, a) => fetch(BANCADA + '/rest/v1/rpc/' + f, { method: 'POST',
  headers: { apikey: 'k', Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json' },
  body: JSON.stringify(a || {}) });

/* ── O salão, a dona, a recepção e a plataforma ─────────────────────────── */
const ana = await conta('Ana Zap');
const SALAO = (await (await rpc(ana, 'criar_salao', { p_nome_salao: 'Salão Zap ' + marca, p_tipo: 'salao',
  p_telefone: '(11) 3333-' + String(1000 + seq), p_documento: null, p_origem: null })).json())[0].salao_id;
const SLUG = sql(`select slug from saloes where id = '${SALAO}'`);
// Salão novo abriria o passo a passo do primeiro dia por cima de tudo.
sql(`update saloes set cfg = coalesce(cfg, '{}'::jsonb) || '{"primeiroDia":{"feito":true}}' where id = '${SALAO}'`);
const rita = await conta('Rita Zap');
sql(`insert into vinculos (perfil_id, salao_id, papel) values ('${rita.usuarioId}', '${SALAO}', 'recepcao')`);
const plat = await conta('Plataforma Zap');
sql(`update perfis set super_admin = true where id = '${plat.usuarioId}'`);
const CHAVE = 'CHAVE-FALSA-DO-SALAO-' + marca;

/* ── A janela da Meta, de mentira ────────────────────────────────────────────
   O SDK chama o fbAsyncInit, guarda o FB.init e o FB.login, e faz o que a
   janela faria: manda a mensagem WA_EMBEDDED_SIGNUP (do facebook.com) e
   devolve o código. `window.__cenario` diz o que a pessoa fez na janela. */
const SDK_FALSO = `(function(){
  window.__fb = { inits: [], logins: [] };
  const daMeta = d => window.dispatchEvent(new MessageEvent('message',
    { origin: 'https://www.facebook.com', data: JSON.stringify(d) }));
  window.FB = {
    init(o){ window.__fb.inits.push(o); },
    login(cb, op){
      window.__fb.logins.push({ op: JSON.parse(JSON.stringify(op)),
        noToque: !!(navigator.userActivation && navigator.userActivation.isActive) });
      const c = window.__cenario || 'celular';
      /* Logo DEPOIS da mensagem da Meta, um site qualquer tentando se passar
         pela janela, com outra conta. Se a tela não conferir de onde veio,
         é a conta dele que vai para a borda. */
      const golpe = () => window.dispatchEvent(new MessageEvent('message', { origin: 'https://golpe.exemplo',
        data: { type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH', data: { waba_id: 'W-GOLPE', phone_number_id: 'P-GOLPE' } } }));
      setTimeout(() => {
        if(c === 'celular'){
          daMeta({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
                   data: { waba_id: 'W1', business_id: 'B1' }, version: '4' });
          golpe();
          cb({ status: 'connected', authResponse: { code: 'CODIGO-DA-META' } });
        }else if(c === 'novo'){
          daMeta({ type: 'WA_EMBEDDED_SIGNUP', event: 'FINISH',
                   data: { waba_id: 'W2', phone_number_id: 'P2', business_id: 'B1' }, version: '4' });
          golpe();
          cb({ status: 'connected', authResponse: { code: 'CODIGO-NOVO' } });
        }else if(c === 'cancelou'){
          daMeta({ type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL', data: { current_step: 'PHONE_NUMBER_SETUP' }, version: '4' });
          cb({ status: 'unknown', authResponse: null });
        }else if(c === 'erro'){
          daMeta({ type: 'WA_EMBEDDED_SIGNUP', event: 'ERROR',
                   data: { error_message: 'Este número já está em outra conta', error_id: '524126' }, version: '4' });
          cb({ status: 'unknown', authResponse: null });
        }
      }, 60);
    },
  };
  setTimeout(() => window.fbAsyncInit && window.fbAsyncInit(), 0);
})();`;

/* ── A borda de mentira: as mesmas funções do banco que a de verdade chama ── */
const MODELOS_AGENDA = ['agendapro_confirmacao', 'agendapro_lembrete', 'agendapro_confirmacao_valor1',
  'agendapro_lembrete_pagamento', 'agendapro_remarcado', 'agendapro_pacote_agenda', 'agendapro_pacote_ultima_sessao',
  'agendapro_crediario_compra', 'agendapro_crediario_lembrete', 'agendapro_crediario_vence_hoje', 'agendapro_crediario_atraso'];
function borda(pedidos, quem){
  return async rota => {
    const r = rota.request();
    const corpo = JSON.parse(r.postData() || '{}');
    pedidos.push({ corpo, auth: r.headers()['authorization'] || '' });
    const s = corpo.salaoId;
    let saida;
    if(corpo.acao === 'conectar'){
      const novo = corpo.coexistencia === false;
      // O número é único no banco inteiro: por rodada, para não esbarrar no de uma rodada que parou no meio.
      sql(`select public.whatsapp_conexao_gravar('${aspas(s)}', '${quem}', '${novo ? 'W2' : 'W1'}', '${(novo ? 'P2-' : 'P1-') + marca}',
        '${novo ? '+55 11 3333-4444' : '+55 11 91234-5678'}', 'Salão Zap', '${CHAVE}', ${novo ? "'482913'" : 'null'})`);
      const estado = JSON.parse(sql(`select public.whatsapp_modelos_gravar('${aspas(s)}', '{}')::text`));
      saida = { ok: true, estado, modelos: { total: 11, aprovados: 0, aguardando: 11, recusados: [] } };
    }else if(corpo.acao === 'verificar'){
      const estado = JSON.parse(sql(`select public.whatsapp_modelos_gravar('${aspas(s)}', '{${MODELOS_AGENDA.join(',')}}')::text`));
      saida = { ok: true, estado, modelos: { total: 11, aprovados: 11, aguardando: 0, recusados: [] } };
    }else if(corpo.acao === 'desconectar'){
      saida = { ok: true, estado: JSON.parse(sql(`select public.whatsapp_conexao_apagar('${aspas(s)}', '${quem}')::text`)) };
    }else{
      saida = { erro: 'Pedido desconhecido.' };
    }
    await rota.fulfill({ status: saida.erro ? 400 : 200, contentType: 'application/json', body: JSON.stringify(saida) });
  };
}

/* ── O navegador ─────────────────────────────────────────────────────────── */
const nav = await chromium.launch({ executablePath: CHROMIUM });
const CONFIG = { appId: '111222333444555', configId: '999888777666555', liberado: false,
  saloesTeste: [SLUG], recurso: 'whatsapp_business_app_onboarding', versao: 'v24.0' };

async function abrir(sessao, { config = CONFIG, url = 'app.html', largura = 390 } = {}){
  /* Sem service worker: com ele, o recarregar serve o config.js e o app.html
     do cache dele, por fora do `route` do teste (o Playwright não intercepta
     o que o service worker busca). */
  const ctx = await nav.newContext({ viewport: { width: largura, height: 844 }, serviceWorkers: 'block' });
  await ctx.addInitScript(([base, s]) => {
    window.AGENDAPRO = { url: base, chave: 'k', ambiente: 'bancada' };
    localStorage.setItem('agendapro.sessao', JSON.stringify(s));
  }, [BANCADA, sessao]);
  const p = await ctx.newPage();
  p.erros = []; p.dialogos = []; p.pedidos = []; p.urls = []; p.respostasVer = [];
  p.on('pageerror', e => p.erros.push(e.message));
  p.on('dialog', d => { p.dialogos.push(d.message()); d.type() === 'confirm' ? d.accept() : d.dismiss(); });
  p.on('request', r => p.urls.push(r.url()));
  p.on('response', async r => {
    if(r.url().includes('/rpc/whatsapp_proprio_ver')) p.respostasVer.push(await r.text().catch(() => ''));
  });
  // O config da bancada (só url e chave), mais o bloco do WhatsApp do salão do teste.
  await p.route('**/config.js', r => r.fulfill({ contentType: 'text/javascript; charset=utf-8',
    body: `window.AGENDAPRO = { url:'${BANCADA}', chave:'chave-de-bancada', ambiente:'bancada' };`
      + (config ? `\nwindow.AGENDAPRO.whatsappDoSalao = ${JSON.stringify(config)};` : '') }));
  await p.route('https://connect.facebook.net/**', r => r.fulfill({ contentType: 'text/javascript', body: SDK_FALSO }));
  await p.route('**/functions/v1/conectar-whatsapp', borda(p.pedidos, sessao.usuarioId));
  await p.goto(BANCADA + '/' + url);
  await p.waitForTimeout(3000);
  return p;
}
async function irParaNotificacoes(p){
  await p.evaluate(() => irPara('salao'));
  await p.waitForTimeout(700);
  await p.evaluate(() => trocarAbaSalao('notificacoes'));
  await p.waitForTimeout(1500);
}
const cartao = p => p.evaluate(() => {
  const c = document.getElementById('cartaoWhatsSalao');
  return { existe: !!c, visivel: !!c && !c.hidden && c.offsetParent !== null, texto: c ? c.innerText : '' };
});
const doSdk = p => p.urls.filter(u => u.startsWith('https://connect.facebook.net/'));
const fechar = async p => { await p.context().close(); };
const todosOsErros = [];
const juntarErros = p => todosOsErros.push(...p.erros.map(e => 'pageerror: ' + e));

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('1. Sem o appId no config, o cartão não existe');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const p = await abrir(ana, { config: null });
  await irParaNotificacoes(p);
  const c = await cartao(p);
  diz(c.existe && !c.visivel, 'o cartão "WhatsApp do salão" fica escondido (é o que vale para todo mundo hoje)');
  diz(doSdk(p).length === 0, 'e o SDK da Meta nem é baixado', doSdk(p).join(' '));
  diz(!p.urls.some(u => u.includes('whatsapp_proprio_ver')), 'nem o banco é perguntado');
  juntarErros(p); await fechar(p);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('2. Com o appId, só o salão de teste vê');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const p = await abrir(ana, { config: { ...CONFIG, saloesTeste: ['outro-salao'] } });
  await irParaNotificacoes(p);
  diz(!(await cartao(p)).visivel, 'salão fora da lista de teste: escondido');
  diz(doSdk(p).length === 0, 'e sem baixar o SDK da Meta');
  const porId = await p.evaluate(id => { window.AGENDAPRO.whatsappDoSalao.saloesTeste = [id];
    return whatsSalaoVisivel(); }, SALAO);
  diz(porId === true, 'a lista também aceita o id do salão');
  const liberado = await p.evaluate(() => { const c = window.AGENDAPRO.whatsappDoSalao;
    c.saloesTeste = []; c.liberado = true; return whatsSalaoVisivel(); });
  diz(liberado === true, 'e `liberado: true` mostra para todo salão');
  const semConfig = await p.evaluate(() => { window.AGENDAPRO.whatsappDoSalao.configId = '';
    return whatsSalaoVisivel(); });
  diz(semConfig === false, 'sem o configId, nada (o appId sozinho não abre a janela certa)');
  juntarErros(p); await fechar(p);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('3. No salão de teste, a dona vê');
/* ═══════════════════════════════════════════════════════════════════════════ */
const p = await abrir(ana);
await irParaNotificacoes(p);
{
  const c = await cartao(p);
  diz(c.visivel, 'o cartão aparece em Notificações', c.texto.slice(0, 80));
  diz(/Conectar meu WhatsApp/.test(c.texto), 'com o botão "Conectar meu WhatsApp"');
  diz(/não gastam as mensagens do seu plano/.test(c.texto), 'e diz o que é verdade: não gasta as mensagens do plano');
  diz(/celular continua funcionando/.test(c.texto), 'e que o celular continua funcionando');
  diz(/avisos para a equipe/.test(c.texto), 'e que os avisos da equipe seguem pelo AgendaPro');
  const fb = await p.evaluate(() => window.__fb);
  diz(doSdk(p).length === 1 && fb && fb.inits.length === 1, 'o SDK da Meta é preparado ANTES do toque, uma vez só',
    doSdk(p).length + ' downloads');
  diz(fb && fb.inits[0].appId === CONFIG.appId && fb.inits[0].version === 'v24.0',
    'com o appId do config e a versão v24.0', JSON.stringify(fb && fb.inits[0]));
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('4. Conectar o número que está no celular');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  await p.click('#btConectarWhats');
  await p.waitForTimeout(2500);
  const login = (await p.evaluate(() => window.__fb.logins))[0] || { op: {} };
  diz(login.op.config_id === CONFIG.configId && login.op.response_type === 'code'
      && login.op.override_default_response_type === true,
    'a janela abre com o configId e pede um código (não um token)', JSON.stringify(login.op));
  diz(login.op.extras && login.op.extras.featureType === 'whatsapp_business_app_onboarding',
    'no modo que mantém o número no WhatsApp Business do celular');
  diz(login.op.extras && !('sessionInfoVersion' in login.op.extras) && !('version' in login.op.extras),
    'na versão 4 da janela (sem sessionInfoVersion nem version)', JSON.stringify(login.op.extras));
  diz(login.noToque, 'e abre no próprio toque (senão o bloqueador de pop-up engole a janela)');

  const ped = p.pedidos.find(x => x.corpo.acao === 'conectar');
  diz(!!ped, 'o código vai para a borda conectar-whatsapp');
  diz(ped && ped.corpo.code === 'CODIGO-DA-META' && ped.corpo.salaoId === SALAO, 'com o código e o salão');
  diz(ped && ped.corpo.waba === 'W1', 'com a conta que a janela da Meta contou, e não a do site que tentou se passar por ela',
    ped && ped.corpo.waba);
  diz(ped && ped.corpo.coexistencia === true, 'marcado como "número do celular" (a borda não registra, para não tirá-lo do celular)');
  diz(ped && ped.auth === 'Bearer ' + ana.token, 'com a sessão de quem tocou (a borda confere quem é)');
  diz(ped && !JSON.stringify(ped.corpo).match(/token|segredo|secret/i), 'e sem chave nenhuma saindo do navegador');

  const c = await cartao(p);
  diz(/Conectado: \+55 11 91234-5678/.test(c.texto), 'a tela mostra o número conectado', c.texto.slice(0, 120));
  diz(/A Meta está aprovando/.test(c.texto) && /continuam saindo pelo número\s+do AgendaPro/.test(c.texto),
    'e diz que, até a Meta aprovar, as mensagens seguem pelo AgendaPro');
  diz(/0 de 11 mensagens aprovadas pela Meta, 11 aguardando/.test(c.texto), 'com a contagem: 0 de 11, 11 aguardando');
  diz(sql(`select estado || '/' || phone_number_id from whatsapp_conexoes where salao_id = '${SALAO}'`) === 'aguardando/P1-' + marca,
    'e o banco guardou a conexão, aguardando');
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('5. Verificar: aprovadas, passam a sair pelo número do salão');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  await p.click('#cartaoWhatsSalao button:has-text("Verificar agora")');
  await p.waitForTimeout(1500);
  const c = await cartao(p);
  diz(/estão saindo do número do salão/.test(c.texto) && /\+55 11 91234-5678/.test(c.texto),
    '"As mensagens para a cliente estão saindo do número do salão"', c.texto.slice(0, 140));
  diz(/11 de 11 mensagens aprovadas/.test(c.texto), 'com 11 de 11 aprovadas');
  diz(/Desconectar/.test(c.texto), 'e o Desconectar à mão');
  diz(sql(`select estado || '/' || cardinality(modelos) from whatsapp_conexoes where salao_id = '${SALAO}'`) === 'ativo/11',
    'o banco ficou ativo, com os 11 modelos');
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('6. Abrir de novo: o estado vem do banco, sem a chave');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  p.pedidos.length = 0; p.respostasVer.length = 0;
  await p.reload(); await p.waitForTimeout(3000);
  await irParaNotificacoes(p);
  const c = await cartao(p);
  diz(/estão saindo do número do salão/.test(c.texto), 'a tela abre já dizendo que sai pelo número do salão');
  diz(p.respostasVer.length >= 1 && p.respostasVer.every(t => !t.includes(CHAVE) && !/token|waba/i.test(t)),
    'a resposta do banco para o painel não traz a chave nem a conta da Meta', p.respostasVer.join(' ').slice(0, 160));
  diz(!(await p.content()).includes(CHAVE), 'e a chave não está em lugar nenhum da página');
  diz(p.pedidos.length === 0, 'conexão ativa não pergunta à Meta sozinha a cada abertura');
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('7. A conexão caiu: o porquê, e conectar de novo');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  sql(`select public.whatsapp_conexao_erro('${SALAO}', '131042', 'Business eligibility payment issue')`);
  await p.reload(); await p.waitForTimeout(3000);
  await irParaNotificacoes(p);
  const c = await cartao(p);
  diz(/pararam de sair pelo número do salão/.test(c.texto), '"As mensagens pararam de sair pelo número do salão"', c.texto.slice(0, 140));
  diz(/forma de pagamento/.test(c.texto) && /Gerenciador do WhatsApp/.test(c.texto),
    'explica em português: o cartão na conta do WhatsApp, e onde arrumar');
  diz(/a cliente\s+continua recebendo/.test(c.texto), 'e tranquiliza: a cliente continua recebendo (pelo AgendaPro)');
  diz(/Conectar de novo/.test(c.texto) && /Desconectar/.test(c.texto), 'com "Conectar de novo" e "Desconectar"');
  diz(!/Business eligibility/.test(c.texto), 'sem a mensagem crua da Meta, em inglês');
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('8. Desconectar, e o número novo');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  await p.click('#cartaoWhatsSalao button:has-text("Desconectar")');
  await p.waitForTimeout(1500);
  diz(p.dialogos.some(d => /Desconectar o WhatsApp do salão/.test(d) && /voltam a sair\s+pelo número do AgendaPro/.test(d)),
    'pergunta antes, dizendo o que acontece', p.dialogos.join(' | '));
  diz(p.pedidos.some(x => x.corpo.acao === 'desconectar'), 'a borda desconecta');
  diz(/Conectar meu WhatsApp/.test((await cartao(p)).texto), 'e o cartão volta ao começo');
  diz(sql(`select count(*) from whatsapp_conexoes where salao_id = '${SALAO}'`) === '0', 'a conexão (e a chave) saem do banco');

  await p.evaluate(() => { window.__cenario = 'novo'; });
  await p.click('#btConectarWhats');
  await p.waitForTimeout(2500);
  const ped = p.pedidos.filter(x => x.corpo.acao === 'conectar').pop();
  diz(ped && ped.corpo.coexistencia === false && ped.corpo.telefone === 'P2' && ped.corpo.waba === 'W2',
    'número novo (a janela terminou com FINISH): vai como número novo, com a conta e o número', ped && JSON.stringify(ped.corpo));
  await p.click('#cartaoWhatsSalao button:has-text("Desconectar")');
  await p.waitForTimeout(1500);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('9. Janela fechada no meio, e erro da Meta');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  p.pedidos.length = 0;
  await p.evaluate(() => { window.__cenario = 'cancelou'; });
  await p.click('#btConectarWhats');
  await p.waitForTimeout(2000);
  let c = await cartao(p);
  diz(/A conexão não foi até o fim/.test(c.texto), 'fechou a janela: "A conexão não foi até o fim", sem susto', c.texto.slice(-120));
  diz(p.pedidos.length === 0, 'e nada vai para a borda');
  diz(/Conectar meu WhatsApp/.test(c.texto), 'o botão continua lá');

  await p.evaluate(() => { window.__cenario = 'erro'; });
  await p.click('#btConectarWhats');
  await p.waitForTimeout(2000);
  c = await cartao(p);
  diz(/A janela da Meta avisou um problema: Este número já está em outra conta/.test(c.texto),
    'a Meta avisou um erro: a tela repete o que ela disse', c.texto.slice(-140));
  diz(p.pedidos.length === 0, 'e também não vai para a borda');
}
diz(p.dialogos.length === 2 && p.dialogos.every(d => /^Desconectar o WhatsApp do salão\?/.test(d)),
  'nenhum alerta além das duas perguntas do Desconectar', p.dialogos.join(' | '));
juntarErros(p); await fechar(p);

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('10. A recepção não vê; o modo suporte explica');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const r = await abrir(rita);
  await r.evaluate(() => { try{ pintarWhatsSalao(); }catch(e){} });
  // Para a recepção, "Meu negócio" nem é montado: o cartão pode nem existir.
  const v = await r.evaluate(() => { const c = document.getElementById('cartaoWhatsSalao');
    return { pode: whatsSalaoVisivel(), escondido: !c || c.hidden }; });
  diz(v.pode === false && v.escondido, 'a recepção não vê o cartão (é decisão de quem paga a conta da Meta)', JSON.stringify(v));
  const resp = await rpc(rita, 'whatsapp_proprio_ver', { p_salao: SALAO });
  diz(!resp.ok, 'e o banco também não mostra a conexão a ela, mesmo pedindo direto', String(resp.status));
  juntarErros(r); await fechar(r);

  const s = await abrir(plat, { url: 'app.html?suporte=' + SALAO, largura: 1280 });
  await irParaNotificacoes(s);
  const c = await cartao(s);
  diz(c.visivel && /No modo suporte a conexão do WhatsApp do salão não aparece/.test(c.texto),
    'no modo suporte, o cartão explica que só o dono vê e conecta', c.texto.slice(0, 120));
  diz(!/Conectar meu WhatsApp|não está pronta no servidor/.test(c.texto), 'sem botão e sem "não está pronta no servidor"');
  diz(!s.urls.some(u => u.includes('whatsapp_proprio_ver')), 'e sem perguntar ao banco o que ele não mostra à plataforma');
  juntarErros(s); await fechar(s);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('11. O config.js de verdade');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const w = {};
  new Function('window', 'location', 'localStorage', fs.readFileSync(path.join(RAIZ, 'config.js'), 'utf8'))(
    w, { hostname: 'www.agendaprogestao.com.br', search: '' }, { getItem: () => null });
  const c = (w.AGENDAPRO || {}).whatsappDoSalao || {};
  diz(/^\d{10,20}$/.test(c.appId || '') && /^\d{10,20}$/.test(c.configId || ''),
    'o ID do app e o da configuração estão preenchidos (são públicos)', JSON.stringify({ appId: c.appId, configId: c.configId }));
  diz(c.liberado === false, 'liberado: false (até a Meta aprovar o app para todos)');
  diz(Array.isArray(c.saloesTeste) && c.saloesTeste.includes('salao-megatop-2'), 'o salão de teste é o Salão Megatop (salao-megatop-2)',
    JSON.stringify(c.saloesTeste));
  diz(/^v2[4-9]\.0$/.test(c.versao || ''), 'a versão do SDK não é mais a v21.0', c.versao);
  diz(Object.keys(c).every(k => ['appId', 'configId', 'liberado', 'saloesTeste', 'recurso', 'versao'].includes(k)),
    'e nada além disso (segredo nenhum)', Object.keys(c).join(', '));
}

/* ═════════════════════════════════════════════════════════════════════════ */
secao('12. Por qual número saiu, no aviso e no histórico');
/* ═════════════════════════════════════════════════════════════════════════ */
{
  /* Um salão de teste antes de conectar o número: o que saiu, saiu pelo
     AgendaPro, e o histórico não ganha nota nenhuma (seria igual em todas). */
  sql(`delete from whatsapp_conexoes where salao_id = '${SALAO}'`);
  const notif = (id, tipo, status, remetente) => sql(`insert into notificacoes
      (salao_id, tipo, destino, quando, corpo, chave, status, enviado_em, remetente)
    values ('${SALAO}', '${tipo}', '11999990000', now(), 'x', 'tela12:${marca}:${id}', '${status}',
            ${status === 'pendente' ? 'null' : 'now()'}, ${remetente ? `'${remetente}'` : 'null'})`);
  notif(1, 'novo', 'enviado', null);
  const p = await abrir(ana);
  await irParaNotificacoes(p);
  const aviso = () => p.evaluate(() => (document.getElementById('avisoWhats') || {}).innerText || '');
  const historico = () => p.evaluate(() => (document.getElementById('historicoNotif') || {}).innerText || '');
  let a = await aviso(), h = await historico();
  diz(/saindo pelo número do AgendaPro/.test(a) && !/número do salão/.test(a),
    'sem o número do salão: o aviso diz que sai pelo número do AgendaPro', a.slice(0, 160));
  diz(!/pelo número do AgendaPro/.test(h), 'e o histórico não repete isso em cada linha', h.slice(0, 200));

  /* Ligar um ajuste repinta o aviso. Antes, ele voltava para "nenhuma
     mensagem saiu ainda" com a lista cheia de enviadas. */
  await p.evaluate(() => { const c = document.getElementById('nLembrete'); c.click(); c.click(); });
  await p.waitForTimeout(300);
  a = await aviso();
  diz(/O WhatsApp está ligado/.test(a) && !/Nenhuma mensagem/.test(a),
    'tocar num ajuste não faz o aviso dizer que nada saiu', a.slice(0, 160));
  juntarErros(p); await fechar(p);

  // Conectou, a Meta aprovou: a confirmação sai pelo salão, o aviso da equipe pelo AgendaPro.
  sql(`select public.whatsapp_conexao_gravar('${SALAO}', '${ana.usuarioId}', 'W1', 'P12-${marca}',
    '+55 11 91234-5678', 'Salão Zap', '${CHAVE}', null)`);
  sql(`select public.whatsapp_modelos_gravar('${SALAO}', '{agendapro_confirmacao,agendapro_lembrete}')`);
  notif(2, 'confirmacao', 'lido', 'P12-' + marca);
  notif(3, 'lembrete', 'pendente', null);
  const q = await abrir(ana);
  await irParaNotificacoes(q);
  a = await q.evaluate(() => (document.getElementById('avisoWhats') || {}).innerText || '');
  h = await q.evaluate(() => (document.getElementById('historicoNotif') || {}).innerText || '');
  diz(/O WhatsApp do salão está ligado/.test(a) && /para a cliente\s+estão saindo pelo número do salão/.test(a),
    'com o número do salão ativo: o aviso diz que o da cliente sai pelo número do salão', a.slice(0, 200));
  diz(/avisos para a equipe, pelo\s+número do AgendaPro/.test(a), 'e que o da equipe continua pelo AgendaPro');
  const blocos = await q.evaluate(() => [...document.querySelectorAll('#historicoNotif tbody tr')].map(t => t.innerText.replace(/\s+/g, ' ')));
  diz(blocos.some(b => /Confirmação/.test(b) && /pelo número do salão/.test(b)),
    'no histórico, a confirmação lida diz "pelo número do salão"', blocos.join(' | ').slice(0, 300));
  diz(blocos.some(b => /horário novo/i.test(b) && /pelo número do AgendaPro/.test(b)),
    'e o aviso de horário novo, "pelo número do AgendaPro"');
  diz(blocos.some(b => /Lembrete/.test(b) && !/pelo número/.test(b)),
    'a pendente não diz número nenhum (ainda não saiu)');
  diz(!(await q.content()).includes(CHAVE), 'e a chave continua longe da página');
  juntarErros(q); await fechar(q);
  sql(`delete from notificacoes where chave like 'tela12:${marca}:%'`);
}

diz(todosOsErros.length === 0, 'nenhum erro de JavaScript em nenhuma tela', todosOsErros.join(' | '));

await nav.close();
sql(`delete from whatsapp_conexoes where salao_id = '${SALAO}'`);
console.log(`\n${ok} verificações do WhatsApp do salão na tela${mau ? `, ${mau} falharam` : ''}`);
console.log(`${ok} passaram, ${mau} falharam`);
process.exit(mau ? 1 : 0);
