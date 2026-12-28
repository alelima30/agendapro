/* ═══════════════════════════════════════════════════════════════════════════
   O WHATSAPP DO PRÓPRIO SALÃO, A PARTE QUE FALA COM A META

   O meta.js e o modelos.js (a borda conectar-whatsapp) e o remetente.js (o
   worker enviar-notificacoes) são JavaScript puro. Este teste os importa como
   o servidor importa, com uma Meta de mentira no lugar do `fetch`: nada sai
   daqui, e o que passa aqui é o que roda lá.

     1. os textos dos modelos do salão são os do MODELOS.md, letra por letra;
     2. todo modelo do MODELOS.md é do salão ou da equipe, nenhum esquecido;
     3. as listas de "a conexão caiu" andam juntas (borda, worker e tela);
     4. conectar: o número que o navegador contou é conferido na Meta; sem a
        conta, a única que a chave alcança; o número do celular não é
        registrado; o número novo é, com PIN;
     5. os modelos: cria os que faltam, vale só o aprovado como Utilidade e
        com o texto igual, de página em página;
     6. por qual número sai cada mensagem, e o que acontece quando o do salão
        falha: a mesma mensagem sai na hora pelo AgendaPro;
     7. a chave do salão nunca vai na resposta nem no log da borda;
     8. o servidor confere sozinho as aprovações da Meta (o conferir.js do
        worker, 67_whatsapp_conferir.sql): a mesma conferência do painel, e o
        que a Meta disser vai para o banco como o painel grava.
   ═══════════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarMeta, conectar, sincronizarModelos, resumoDosModelos, mensagemDaFalha,
         CONEXAO_CAIU as CAIU_BORDA } from '../supabase/functions/conectar-whatsapp/meta.js';
import { MODELOS_DO_SALAO, MODELOS_DA_EQUIPE, modelosPara, pedidoDeCriacao, IDIOMA }
  from '../supabase/functions/conectar-whatsapp/modelos.js';
import { remetentePara, oQueOErroDiz, mapaDeConexoes, enviarPeloNumeroCerto,
         CONEXAO_CAIU as CAIU_WORKER } from '../supabase/functions/enviar-notificacoes/remetente.js';
import { conferirUmSalao } from '../supabase/functions/enviar-notificacoes/conferir.js';

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ler = f => fs.readFileSync(path.join(RAIZ, f), 'utf8');

let passou = 0, falhou = 0;
const ok  = m => { console.log('  ✓ ' + m); passou++; };
const nao = (m, d) => { console.log('  ✗ ' + m + (d ? '\n      ' + d : '')); falhou++; };
const verdade = (m, c, d) => c ? ok(m) : nao(m, d);
const igual = (m, a, b) => JSON.stringify(a) === JSON.stringify(b)
  ? ok(m) : nao(m, `esperava ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
const secao = t => console.log('\n' + t);

/* ── A Meta de mentira ──────────────────────────────────────────────────────
   `rotas`: "MÉTODO /caminho" → [status, corpo] ou uma função que devolve isso.
   O caminho é o da Graph API sem a versão. Guarda cada chamada, para o teste
   conferir o que foi pedido e COMO (a chave no cabeçalho, nunca na URL). */
function metaDeMentira(rotas, { versao = 'v24.0' } = {}) {
  const chamadas = [];
  const buscar = async (url, op = {}) => {
    const u = new URL(url);
    const metodo = op.method || 'GET';
    const caminho = u.pathname.replace(/^\/v\d+\.\d+/, '');
    const chamada = { u, metodo, caminho, versao: (u.pathname.match(/^\/(v\d+\.\d+)/) || [])[1],
      auth: (op.headers || {}).Authorization || '', corpo: op.body ? JSON.parse(op.body) : undefined };
    chamadas.push(chamada);
    let saida = rotas[metodo + ' ' + caminho];
    if (typeof saida === 'function') saida = saida(chamada);
    if (saida === 'rede') throw new TypeError('fetch failed');
    const [status, dados] = saida || [404, { error: { code: 803, message: 'sem rota: ' + metodo + ' ' + caminho } }];
    return { ok: status >= 200 && status < 300, status, json: async () => dados };
  };
  const meta = criarMeta({ versao, appId: 'APP-ID', appSecret: 'SEGREDO-DO-APP', buscar });
  return { meta, chamadas, de: (m, c) => chamadas.filter(x => x.metodo === m && x.caminho === c) };
}

const NUMEROS = { data: [
  { id: 'P1', display_phone_number: '+55 11 91234-5678', verified_name: 'Salão Megatop' },
  { id: 'P2', display_phone_number: '+55 11 3333-4444', verified_name: 'Salão Megatop (fixo)' } ] };
const UM_NUMERO = { data: [NUMEROS.data[0]] };
const TROCA_OK = [200, { access_token: 'CHAVE-DO-SALAO', token_type: 'bearer' }];
const escopos = (...alvos) => [200, { data: { granular_scopes: [
  { scope: 'whatsapp_business_management', target_ids: alvos },
  { scope: 'whatsapp_business_messaging', target_ids: alvos },
  { scope: 'business_management' } ] } }];

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('1. Os textos dos modelos do salão são os do MODELOS.md');
/* ═══════════════════════════════════════════════════════════════════════════ */
const MD = ler('supabase/functions/enviar-notificacoes/MODELOS.md').split('\n');
const doMd = new Map();
for (let i = 0; i < MD.length; i++) {
  const t = MD[i].match(/^## [^`]*`(agendapro_[a-z0-9_]+)`/);
  if (!t) continue;
  let a = i + 1;
  while (a < MD.length && MD[a] !== '```' && !/^#{1,2} /.test(MD[a])) a++;
  if (MD[a] !== '```') { doMd.set(t[1], null); continue; }
  let b = a + 1;
  while (b < MD.length && MD[b] !== '```') b++;
  doMd.set(t[1], MD.slice(a + 1, b).join('\n'));
}
verdade('o MODELOS.md tem os 21 modelos de hoje', doMd.size === 21, `achei ${doMd.size}: ${[...doMd.keys()].join(', ')}`);
for (const m of MODELOS_DO_SALAO) {
  const t = doMd.get(m.nome);
  if (t === m.texto) ok(`${m.nome}: igual, letra por letra`);
  else if (t == null) nao(`${m.nome}: não está no MODELOS.md`);
  else {
    let k = 0; while (k < t.length && t[k] === m.texto[k]) k++;
    nao(`${m.nome}: diferente do MODELOS.md`, `a partir de «${m.texto.slice(k, k + 30)}» (no .md: «${t.slice(k, k + 30)}»)`);
  }
}
for (const m of MODELOS_DO_SALAO) {
  const vars = [...m.texto.matchAll(/\{\{(\d+)\}\}/g)].map(x => +x[1]);
  const maior = Math.max(0, ...vars);
  const seguidas = vars.length === new Set(vars).size && [...new Set(vars)].sort((a, b) => a - b).every((v, i) => v === i + 1);
  verdade(`${m.nome}: variáveis {{1}}..{{${maior}}} em ordem, um exemplo para cada (sem isso a Meta recusa)`,
    seguidas && m.exemplo.length === maior && m.exemplo.every(x => String(x).trim() !== ''),
    `variáveis ${vars.join(',')}, ${m.exemplo.length} exemplos`);
}
const p = pedidoDeCriacao(MODELOS_DO_SALAO[0]);
igual('o pedido de criação: Utilidade, português, só o corpo, com os exemplos',
  { cat: p.category, lang: p.language, tipos: p.components.map(c => c.type), ex: p.components[0].example.body_text[0].length },
  { cat: 'UTILITY', lang: 'pt_BR', tipos: ['BODY'], ex: 6 });
igual('o idioma é o mesmo do worker (WHATSAPP_IDIOMA, padrão pt_BR)', IDIOMA, 'pt_BR');
verdade('o worker usa pt_BR como padrão também',
  /WA_IDIOMA\s*=\s*Deno\.env\.get\('WHATSAPP_IDIOMA'\)\s*\?\?\s*'pt_BR'/.test(ler('supabase/functions/enviar-notificacoes/index.ts')));

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('2. Todo modelo é do salão ou da equipe');
/* ═══════════════════════════════════════════════════════════════════════════ */
const doSalao = MODELOS_DO_SALAO.map(m => m.nome);
igual('nenhum modelo nas duas listas', doSalao.filter(n => MODELOS_DA_EQUIPE.includes(n)), []);
igual('nenhum modelo do MODELOS.md esquecido',
  [...doMd.keys()].filter(n => !doSalao.includes(n) && !MODELOS_DA_EQUIPE.includes(n)), []);
igual('e nenhum inventado (todos estão no MODELOS.md)',
  [...doSalao, ...MODELOS_DA_EQUIPE].filter(n => !doMd.has(n)), []);
igual('o salão leva os 11 da agenda', modelosPara({ restaurante: false }).length, 11);
igual('o restaurante leva também os 4 de pedido', modelosPara({ restaurante: true }).length, 15);
verdade('os avisos para a equipe nunca vão para a conta do salão',
  ['agendapro_agenda_hoje', 'agendapro_aviso_profissional', 'agendapro_lembrete_equipe', 'agendapro_pedido_novo']
    .every(n => !modelosPara({ restaurante: true }).some(m => m.nome === n)));

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('3. "A conexão caiu" é a mesma lista na borda, no worker e na tela');
/* ═══════════════════════════════════════════════════════════════════════════ */
igual('borda e worker', CAIU_BORDA, CAIU_WORKER);
const APP = ler('app.html');
const explicacao = (APP.match(/function textoErroWhatsSalao\(e\)\{([\s\S]*?)\n\}/) || [])[1] || '';
verdade('a tela explica, com palavras, cada código da lista',
  CAIU_BORDA.every(c => explicacao.includes(`'${c}'`)),
  'sem explicação: ' + CAIU_BORDA.filter(c => !explicacao.includes(`'${c}'`)).join(', '));

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('4. Conectar');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  // O caminho do teste no Salão Megatop: número que continua no celular.
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /W1/phone_numbers': [200, NUMEROS],
    'POST /W1/subscribed_apps': [200, { success: true }],
  });
  const r = await conectar(M.meta, { code: 'CODIGO', waba: 'W1', telefone: 'P1', coexistencia: true, gerarPin: () => '999999' });
  igual('número do celular: conecta com a conta e o número que a janela contou',
    { ok: r.ok, waba: r.waba, telefone: r.telefone, numero: r.numero, nome: r.nome, pin: r.pin },
    { ok: true, waba: 'W1', telefone: 'P1', numero: '+55 11 91234-5678', nome: 'Salão Megatop', pin: null });
  igual('e NÃO registra o número (registrar tiraria o número do celular)', M.de('POST', '/P1/register').length, 0);
  const troca = M.de('GET', '/oauth/access_token')[0];
  igual('o código é trocado com o app e o segredo, no servidor',
    [troca.u.searchParams.get('client_id'), troca.u.searchParams.get('client_secret'), troca.u.searchParams.get('code')],
    ['APP-ID', 'SEGREDO-DO-APP', 'CODIGO']);
  const lista = M.de('GET', '/W1/phone_numbers')[0];
  verdade('a chave do salão vai no cabeçalho, nunca na URL',
    lista.auth === 'Bearer CHAVE-DO-SALAO' && !lista.u.search.includes('CHAVE-DO-SALAO'));
  verdade('o AgendaPro passa a receber os avisos daquela conta (entregue, lido)',
    M.de('POST', '/W1/subscribed_apps').length === 1 && M.de('POST', '/W1/subscribed_apps')[0].auth === 'Bearer CHAVE-DO-SALAO');
  verdade('tudo na versão pedida da Graph API', M.chamadas.every(c => c.versao === 'v24.0'));
  verdade('a versão padrão da borda não é mais a v21.0 (sai do ar em jan/2027)',
    /WHATSAPP_API_VERSAO'\)\s*\|\|\s*'v2[4-9]\.0'/.test(ler('supabase/functions/conectar-whatsapp/index.ts')));
}
{
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /W1/phone_numbers': [200, NUMEROS],
    'POST /W1/subscribed_apps': [200, { success: true }],
  });
  const r = await conectar(M.meta, { code: 'C', waba: 'W1', telefone: 'P-DE-OUTRO-SALAO', coexistencia: true, gerarPin: () => '1' });
  igual('número que não é da conta escolhida: recusado (não se acredita no navegador)',
    [r.ok, r.etapa, r.msg], [false, 'numero', 'Este número não é da conta do WhatsApp que você escolheu.']);
  igual('e nada é assinado', M.de('POST', '/W1/subscribed_apps').length, 0);
}
{
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /debug_token': escopos('W7'),
    'GET /W7/phone_numbers': [200, UM_NUMERO],
    'POST /W7/subscribed_apps': [200, { success: true }],
  });
  const r = await conectar(M.meta, { code: 'C', waba: '', telefone: '', coexistencia: true, gerarPin: () => '1' });
  igual('a janela não contou nada: a conta é a única que a chave alcança, e o número o único dela',
    [r.ok, r.waba, r.telefone], [true, 'W7', 'P1']);
  const d = M.de('GET', '/debug_token')[0];
  igual('a pergunta é feita com a chave de app (id|segredo), no servidor',
    [d.u.searchParams.get('input_token'), d.u.searchParams.get('access_token')], ['CHAVE-DO-SALAO', 'APP-ID|SEGREDO-DO-APP']);
}
{
  const M = metaDeMentira({ 'GET /oauth/access_token': TROCA_OK, 'GET /debug_token': escopos('W7', 'W8') });
  const r = await conectar(M.meta, { code: 'C', coexistencia: true, gerarPin: () => '1' });
  verdade('duas contas liberadas: não se adivinha', !r.ok && r.etapa === 'conta' && /mais de uma conta/.test(r.msg));
}
{
  const M = metaDeMentira({ 'GET /oauth/access_token': TROCA_OK, 'GET /debug_token': escopos() });
  const r = await conectar(M.meta, { code: 'C', coexistencia: true, gerarPin: () => '1' });
  verdade('nenhuma conta liberada: pede para ir até o fim da janela', !r.ok && r.etapa === 'conta' && /até o fim/.test(r.msg));
}
{
  const M = metaDeMentira({ 'GET /oauth/access_token': TROCA_OK, 'GET /W1/phone_numbers': [200, NUMEROS] });
  const r = await conectar(M.meta, { code: 'C', waba: 'W1', telefone: '', coexistencia: true, gerarPin: () => '1' });
  verdade('dois números na conta e a janela não disse qual: não se adivinha', !r.ok && r.etapa === 'numero');
}
{
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /W1/phone_numbers': [200, NUMEROS],
    'POST /W1/subscribed_apps': [200, { success: true }],
    'POST /P2/register': [200, { success: true }],
  });
  const r = await conectar(M.meta, { code: 'C', waba: 'W1', telefone: 'P2', coexistencia: false, gerarPin: () => '482913' });
  const reg = M.de('POST', '/P2/register')[0];
  igual('número novo (fora do celular): registrado na plataforma, com o PIN gerado',
    [r.ok, r.pin, reg && reg.corpo], [true, '482913', { messaging_product: 'whatsapp', pin: '482913' }]);
}
{
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /W1/phone_numbers': [200, NUMEROS],
    'POST /W1/subscribed_apps': [200, { success: true }],
    'POST /P2/register': [400, { error: { code: 133005, message: 'Two step verification PIN mismatch.' } }],
  });
  const r = await conectar(M.meta, { code: 'C', waba: 'W1', telefone: 'P2', coexistencia: false, gerarPin: () => '1' });
  verdade('o registro falhou: a etapa e uma explicação que diz o que fazer',
    !r.ok && r.etapa === 'registrar' && /duas etapas/.test(mensagemDaFalha(r)));
}
{
  const M = metaDeMentira({ 'GET /oauth/access_token': [400, { error: { code: 100, message: 'This authorization code has expired.' } }] });
  const r = await conectar(M.meta, { code: 'VELHO', waba: 'W1', telefone: 'P1', coexistencia: true, gerarPin: () => '1' });
  igual('código vencido: diz para conectar de novo, e não chega a perguntar mais nada',
    [r.ok, r.etapa, M.chamadas.length], [false, 'codigo', 1]);
  verdade('com uma frase em português', /Conectar de novo/.test(mensagemDaFalha(r)));
}
{
  const M = metaDeMentira({ 'GET /oauth/access_token': 'rede' });
  const r = await conectar(M.meta, { code: 'C', coexistencia: true, gerarPin: () => '1' });
  igual('a Meta fora do ar vira "rede", não explosão', [r.ok, r.codigo], [false, 'rede']);
}
{
  const M = metaDeMentira({
    'GET /oauth/access_token': TROCA_OK,
    'GET /W1/phone_numbers': [200, NUMEROS],
    'POST /W1/subscribed_apps': [403, { error: { code: 200, message: 'Permissions error' } }],
  });
  const r = await conectar(M.meta, { code: 'C', waba: 'W1', telefone: 'P1', coexistencia: true, gerarPin: () => '1' });
  verdade('sem permissão na conta: pede para marcar a conta do salão',
    !r.ok && r.etapa === 'assinar' && /marque a conta do salão/.test(mensagemDaFalha(r)));
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('5. Os modelos na conta do salão');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const criados = [];
  const M = metaDeMentira({
    'GET /W1/message_templates': [200, { data: [] }],
    'POST /W1/message_templates': (c) => { criados.push(c.corpo); return [200, { id: 'T' + criados.length, status: 'PENDING', category: 'UTILITY' }]; },
  });
  const s = await sincronizarModelos(M.meta, { waba: 'W1', token: 'CHAVE', restaurante: false });
  igual('conta vazia: cria os 11 da agenda, todos aguardando a Meta',
    [s.ok, s.criados.length, s.aguardando.length, s.aprovados.length, s.total], [true, 11, 11, 0, 11]);
  verdade('cada um com o texto do MODELOS.md e como Utilidade',
    criados.every(c => c.category === 'UTILITY' && c.language === 'pt_BR' && c.components[0].text === doMd.get(c.name)));
  verdade('com a chave do salão no cabeçalho', M.chamadas.every(c => c.auth === 'Bearer CHAVE'));
  igual('o resumo para a tela', resumoDosModelos(s), { total: 11, aprovados: 0, aguardando: 11, recusados: [] });
}
{
  const M = metaDeMentira({
    'GET /W1/message_templates': [200, { data: [] }],
    'POST /W1/message_templates': [200, { id: 'T', status: 'PENDING', category: 'UTILITY' }],
  });
  const s = await sincronizarModelos(M.meta, { waba: 'W1', token: 'CHAVE', restaurante: true });
  igual('o restaurante: 15', [s.criados.length, s.total], [15, 15]);
}
{
  const texto = n => MODELOS_DO_SALAO.find(m => m.nome === n).texto;
  const corpo = t => [{ type: 'BODY', text: t }];
  const pagina1 = { data: [
      { name: 'agendapro_confirmacao', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY', components: corpo(texto('agendapro_confirmacao')) },
      { name: 'agendapro_lembrete', language: 'pt_BR', status: 'APPROVED', category: 'MARKETING', components: corpo(texto('agendapro_lembrete')) },
      { name: 'agendapro_remarcado', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY', components: corpo('Olá {{1}}, remarcamos para {{2}}.') } ],
    paging: { cursors: { after: 'PAG2' }, next: 'https://graph.facebook.com/...' } };
  const pagina2 = { data: [
      { name: 'agendapro_crediario_compra', language: 'pt_BR', status: 'REJECTED', category: 'UTILITY', components: corpo(texto('agendapro_crediario_compra')) },
      { name: 'agendapro_pacote_agenda', language: 'pt_BR', status: 'PENDING', category: 'UTILITY', components: corpo(texto('agendapro_pacote_agenda')) },
      { name: 'agendapro_lembrete_pagamento', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: corpo('Hi {{1}}') } ] };
  const criados = [];
  const M = metaDeMentira({
    'GET /W1/message_templates': (c) => [200, c.u.searchParams.get('after') === 'PAG2' ? pagina2 : pagina1],
    'POST /W1/message_templates': (c) => {
      criados.push(c.corpo.name);
      return c.corpo.name === 'agendapro_crediario_atraso'
        ? [400, { error: { code: 100, message: 'Invalid parameter' } }]
        : [200, { id: 'T', status: 'PENDING', category: 'UTILITY' }];
    },
  });
  const s = await sincronizarModelos(M.meta, { waba: 'W1', token: 'CHAVE', restaurante: false });
  verdade('lê as duas páginas da Meta', M.de('GET', '/W1/message_templates').length === 2
    && M.de('GET', '/W1/message_templates')[1].u.searchParams.get('after') === 'PAG2');
  igual('vale só o aprovado como Utilidade e com o texto igual', s.aprovados, ['agendapro_confirmacao']);
  const motivo = n => (s.recusados.find(x => x.nome === n) || {}).motivo;
  igual('aprovado como Marketing não vale (custa ~8 vezes mais, na conta do salão)', motivo('agendapro_lembrete'), 'a Meta aprovou como marketing');
  igual('o mesmo nome com outro texto não vale (trocaria a data pelo horário)', motivo('agendapro_remarcado'), 'texto diferente do AgendaPro');
  igual('o recusado pela Meta fica de fora', motivo('agendapro_crediario_compra'), 'rejected');
  verdade('o que está em análise aguarda', s.aguardando.includes('agendapro_pacote_agenda'));
  verdade('os que já existem não são criados de novo',
    !criados.some(n => ['agendapro_confirmacao', 'agendapro_lembrete', 'agendapro_remarcado', 'agendapro_crediario_compra', 'agendapro_pacote_agenda'].includes(n)));
  verdade('o de outro idioma não conta: o em português é criado', criados.includes('agendapro_lembrete_pagamento'));
  igual('o que a Meta não aceitou cadastrar aparece para a tela, e o resto segue',
    resumoDosModelos(s).recusados.find(x => x.nome === 'agendapro_crediario_atraso'),
    { nome: 'agendapro_crediario_atraso', motivo: 'a Meta não aceitou o cadastro' });
}
{
  let criou = 0;
  const M = metaDeMentira({
    'GET /W1/message_templates': [200, { data: [] }],
    'POST /W1/message_templates': () => { criou++; return [401, { error: { code: 190, message: 'Error validating access token' } }]; },
  });
  const s = await sincronizarModelos(M.meta, { waba: 'W1', token: 'CHAVE', restaurante: false });
  igual('a chave caiu no meio: para na hora e diz o código', [s.ok, s.codigo, criou], [false, '190', 1]);
}
{
  const M = metaDeMentira({ 'GET /W1/message_templates': [400, { error: { code: 131031, message: 'Account locked' } }] });
  const s = await sincronizarModelos(M.meta, { waba: 'W1', token: 'CHAVE', restaurante: false });
  igual('a conta bloqueada: diz o código, sem criar nada', [s.ok, s.codigo, M.de('POST', '/W1/message_templates').length], [false, '131031', 0]);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('6. Por qual número sai cada mensagem');
/* ═══════════════════════════════════════════════════════════════════════════ */
const PADRAO = { phoneId: 'NUM-AGENDAPRO', token: 'CHAVE-AGENDAPRO', doSalao: false };
const SALAO = 'aaaaaaaa-0000-0000-0000-000000000001';
const novoMapa = () => mapaDeConexoes([
  { salao_id: SALAO, phone_number_id: 'NUM-SALAO', token: 'CHAVE-SALAO', modelos: ['agendapro_confirmacao', 'agendapro_lembrete'] },
  { salao_id: 'sem-chave', phone_number_id: 'X', token: '', modelos: ['agendapro_lembrete'] },
  null,
]);
{
  const c = novoMapa();
  igual('o mapa ignora linha incompleta', [...c.keys()], [SALAO]);
  const de = (modelo, salao = SALAO) => remetentePara({ salao_id: salao, modelo }, c, PADRAO);
  igual('modelo aprovado na conta do salão: sai pelo número do salão, com a chave dele',
    de('agendapro_lembrete'), { phoneId: 'NUM-SALAO', token: 'CHAVE-SALAO', doSalao: true });
  igual('modelo ainda não aprovado lá: pelo AgendaPro', de('agendapro_remarcado'), PADRAO);
  igual('aviso para a equipe: pelo AgendaPro', de('agendapro_agenda_hoje'), PADRAO);
  igual('mensagem antiga, sem modelo: pelo AgendaPro', de(null), PADRAO);
  igual('salão sem conexão: pelo AgendaPro', de('agendapro_lembrete', 'outro-salao'), PADRAO);
  igual('mapa vazio (banco sem o 65): tudo pelo AgendaPro', remetentePara({ salao_id: SALAO, modelo: 'agendapro_lembrete' }, mapaDeConexoes(null), PADRAO), PADRAO);
}
igual('o que cada erro diz',
  ['132015', '132001', '190', '131042', '368', '131026', 'rede', null, '1320150'].map(oQueOErroDiz),
  ['modelo', 'modelo', 'conexao', 'conexao', 'conexao', 'nada', 'nada', 'nada', 'nada']);

// O envio com a reserva: uma Meta de mentira para o worker.
function worker(respostas) {
  const envios = [], rpcs = [], avisos = [];
  const mandar = async (alvo, de) => {
    envios.push(de.phoneId);
    const x = respostas[de.phoneId];
    if (x === 'explode') throw new Error('socket hang up');
    return x;
  };
  const rpc = async (nome, args) => {
    rpcs.push([nome, args]);
    if (respostas.rpcFalha) throw new Error('banco fora');
    return null;
  };
  return { envios, rpcs, avisos, mandar, rpc, avisar: (...a) => avisos.push(a.join(' ')) };
}
const ALVO = { id: 'n1', salao_id: SALAO, modelo: 'agendapro_lembrete', destino: '5511999990000', variaveis: ['Maria'] };
const OK_SALAO = { ok: true, wamId: 'wamid.SALAO' };
const OK_AGENDAPRO = { ok: true, wamId: 'wamid.AGENDAPRO' };
{
  const c = novoMapa(); const w = worker({ 'NUM-SALAO': OK_SALAO });
  const { r, de } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('o número do salão funcionou: uma tentativa só, e nada no banco',
    [r.wamId, de.doSalao, w.envios, w.rpcs.length], ['wamid.SALAO', true, ['NUM-SALAO'], 0]);
}
{
  const c = novoMapa();
  const w = worker({ 'NUM-SALAO': { ok: false, codigo: '132015', msg: 'Template is paused' }, 'NUM-AGENDAPRO': OK_AGENDAPRO });
  const { r, de, caiu } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('modelo pausado na conta do salão: a mesma mensagem sai NA HORA pelo AgendaPro',
    [r.ok, r.wamId, de.doSalao, caiu, w.envios], [true, 'wamid.AGENDAPRO', false, 'modelo', ['NUM-SALAO', 'NUM-AGENDAPRO']]);
  igual('e o banco tira aquele modelo da lista do salão',
    w.rpcs, [['whatsapp_modelo_fora', { p_salao: SALAO, p_modelo: 'agendapro_lembrete' }]]);
  igual('e o log guarda o código que a Meta deu pelo número do salão (antes sumia)',
    w.avisos, ['o número do salão recusou (modelo), vai pelo AgendaPro 132015']);
  igual('nesta volta, o próximo lembrete já vai direto pelo AgendaPro',
    remetentePara(ALVO, c, PADRAO).doSalao, false);
  igual('e a confirmação continua pelo salão', remetentePara({ ...ALVO, modelo: 'agendapro_confirmacao' }, c, PADRAO).doSalao, true);
}
{
  const c = novoMapa();
  const w = worker({ 'NUM-SALAO': { ok: false, codigo: '131042', msg: 'Business eligibility payment issue' }, 'NUM-AGENDAPRO': OK_AGENDAPRO });
  const { r, caiu } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('cartão recusado na conta do salão: a mensagem sai na hora pelo AgendaPro', [r.wamId, caiu], ['wamid.AGENDAPRO', 'conexao']);
  igual('e o banco marca a conexão com o código e o motivo',
    w.rpcs, [['whatsapp_conexao_erro', { p_salao: SALAO, p_codigo: '131042', p_msg: 'Business eligibility payment issue' }]]);
  igual('nesta volta, nada mais sai pelo salão', c.has(SALAO), false);
  verdade('o log guarda o código da conexão caída, sem chave nem telefone',
    w.avisos.length === 1 && /131042/.test(w.avisos[0]) && !/CHAVE|5511|NUM-/.test(w.avisos[0]));
}
{
  const c = novoMapa();
  const w = worker({ 'NUM-SALAO': { ok: false, codigo: '131026', msg: 'Message undeliverable' }, 'NUM-AGENDAPRO': OK_AGENDAPRO });
  const { r, de } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('erro da cliente (número sem WhatsApp): não muda de número, porque falharia igual',
    [r.ok, r.codigo, de.doSalao, w.envios, w.rpcs.length], [false, '131026', true, ['NUM-SALAO'], 0]);
  igual('e a conexão continua valendo', remetentePara(ALVO, c, PADRAO).doSalao, true);
}
{
  const c = novoMapa(); const w = worker({ 'NUM-SALAO': 'explode', 'NUM-AGENDAPRO': OK_AGENDAPRO });
  const { r } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('a rede caiu no envio: vira "rede" (a fila tenta de novo), sem explodir o worker',
    [r.ok, r.codigo, w.envios.length], [false, 'rede', 1]);
}
{
  const c = novoMapa();
  const w = worker({ 'NUM-SALAO': { ok: false, codigo: '190', msg: 'token expired' }, 'NUM-AGENDAPRO': OK_AGENDAPRO, rpcFalha: true });
  const { r } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('o banco não respondeu ao marcar: a mensagem sai pelo AgendaPro mesmo assim, e o log avisa',
    [r.wamId, w.avisos.filter(a => /não marquei/.test(a)).length, c.has(SALAO)], ['wamid.AGENDAPRO', 1, false]);
  verdade('o aviso do log não leva chave nem telefone', !/CHAVE|5511/.test(w.avisos.join(' ')));
}
{
  const c = novoMapa();
  const w = worker({ 'NUM-SALAO': { ok: false, codigo: '190', msg: 'x' }, 'NUM-AGENDAPRO': { ok: false, codigo: '131026', msg: 'y' } });
  const { r, de } = await enviarPeloNumeroCerto(ALVO, { conexoes: c, padrao: PADRAO, ...w });
  igual('se pelo AgendaPro também falhar, vale essa falha (a fila tenta de novo)', [r.codigo, de.doSalao], ['131026', false]);
}
{
  const c = novoMapa(); const w = worker({ 'NUM-AGENDAPRO': { ok: false, codigo: '131026', msg: 'y' } });
  const { r, de } = await enviarPeloNumeroCerto({ ...ALVO, salao_id: 'outro' }, { conexoes: c, padrao: PADRAO, ...w });
  igual('salão sem conexão que falha: exatamente como antes (uma tentativa)', [r.codigo, de.doSalao, w.envios.length], ['131026', false, 1]);
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('7. A chave do salão nunca sai do servidor');
/* ═══════════════════════════════════════════════════════════════════════════ */
{
  const borda = ler('supabase/functions/conectar-whatsapp/index.ts');
  const respostas = [...borda.matchAll(/responder\(([\s\S]*?)\);/g)].map(x => x[1]);
  verdade('a borda responde em vários lugares (o teste está lendo o arquivo certo)', respostas.length >= 10);
  igual('nenhuma resposta da borda leva a chave nem o PIN', respostas.filter(t => /token|\.pin\b/.test(t)), []);
  const logs = [...borda.matchAll(/console\.(?:log|error|warn|info)\(([\s\S]*?)\);/g)].map(x => x[1]);
  igual('nenhum log da borda leva a chave, o PIN ou o código da Meta', logs.filter(t => /token|\.pin\b|\bcode\b/.test(t)), []);
  const worker = ler('supabase/functions/enviar-notificacoes/index.ts');
  const logsW = [...worker.matchAll(/console\.(?:log|error|warn|info)\(([\s\S]*?)\);/g)].map(x => x[1]);
  igual('nem os logs do worker', logsW.filter(t => /token|de\.phoneId|destino/.test(t)), []);
  const cfg = ler('config.js');
  const bloco = (cfg.match(/window\.AGENDAPRO\.whatsappDoSalao = \{([\s\S]*?)\};/) || [])[1] || '';
  verdade('no config.js, só o que é público: o ID do app e o da configuração',
    /appId:\s*'\d+'/.test(bloco) && /configId:\s*'\d+'/.test(bloco) && !/secret|segredo|token|chave/i.test(bloco.replace(/\/\/.*$/gm, '')));
}

/* ═══════════════════════════════════════════════════════════════════════════ */
secao('8. O servidor confere sozinho as aprovações da Meta');
/* ═══════════════════════════════════════════════════════════════════════════ */
/* O banco de mentira: `whatsapp_para_conferir` devolve a fila do teste, e as
   gravações ficam guardadas para o teste conferir o que foi gravado. */
function bancoDeMentira(fila, { semO67 = false } = {}) {
  const chamadas = [];
  const rpc = async (nome, args) => {
    chamadas.push([nome, args]);
    if (nome === 'whatsapp_para_conferir') {
      if (semO67) throw new Error('whatsapp_para_conferir: 404 {"code":"PGRST202"}');
      return fila;
    }
    return { conectado: true };
  };
  return { rpc, chamadas, gravou: () => chamadas.filter(c => c[0] === 'whatsapp_conferencia_gravar').map(c => c[1]) };
}
const NA_HORA = [{ salao_id: SALAO, waba_id: 'W1', token: 'CHAVE-DO-SALAO', restaurante: false }];
const aprovadosNaMeta = (lista, mudar = () => ({})) => [200, { data: lista.map(m => ({
  name: m.nome, language: 'pt_BR', status: 'APPROVED', category: 'UTILITY',
  components: [{ type: 'BODY', text: m.texto }], ...mudar(m) })) }];
const DA_AGENDA = modelosPara({ restaurante: false });
{
  const B = bancoDeMentira([]);
  const M = metaDeMentira({});
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('ninguém na hora: nada é perguntado à Meta', [r, M.chamadas.length, B.gravou().length], [null, 0, 0]);
}
{
  const B = bancoDeMentira(null, { semO67: true });
  const M = metaDeMentira({});
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('banco sem o 67: o worker segue como antes, sem explodir', [r, M.chamadas.length], [null, 0]);
}
{
  const B = bancoDeMentira(NA_HORA);
  const M = metaDeMentira({ 'GET /W1/message_templates': aprovadosNaMeta(DA_AGENDA) });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('a Meta aprovou as 11: o banco grava as 11, sem nenhuma em análise',
    B.gravou(), [{ p_salao: SALAO, p_waba: 'W1', p_modelos: DA_AGENDA.map(m => m.nome), p_pendentes: 0 }]);
  igual('e o resumo para o log', [r.ok, r.aprovados, r.aguardando, r.criados], [true, 11, 0, 0]);
  verdade('pergunta à Meta pela conta que o banco deu, com a chave do salão no cabeçalho',
    M.de('GET', '/W1/message_templates').length === 1 && M.chamadas.every(c => c.auth === 'Bearer CHAVE-DO-SALAO'));
  verdade('e a chave nunca na URL', M.chamadas.every(c => !c.u.toString().includes('CHAVE')));
  verdade('o resumo que vai para o log não leva a chave', !/CHAVE/.test(JSON.stringify(r)));
  verdade('a vez é pedida um salão por vez',
    B.chamadas[0][0] === 'whatsapp_para_conferir' && B.chamadas[0][1].p_limite === 1);
}
{
  const B = bancoDeMentira(NA_HORA);
  const emAnalise = ['agendapro_pacote_agenda', 'agendapro_crediario_atraso'];
  const M = metaDeMentira({ 'GET /W1/message_templates':
    aprovadosNaMeta(DA_AGENDA, m => emAnalise.includes(m.nome) ? { status: 'PENDING' } : {}) });
  await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('duas ainda em análise: valem as 9 aprovadas, e o banco sabe que faltam 2',
    [B.gravou()[0].p_modelos.length, B.gravou()[0].p_pendentes], [9, 2]);
}
{
  const B = bancoDeMentira(NA_HORA);
  const criados = [];
  const M = metaDeMentira({
    'GET /W1/message_templates': aprovadosNaMeta(DA_AGENDA.filter(m => m.nome !== 'agendapro_remarcado')),
    'POST /W1/message_templates': (c) => { criados.push(c.corpo.name); return [200, { id: 'T', status: 'PENDING', category: 'UTILITY' }]; },
  });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('a que sumiu da conta do salão é criada de novo, e fica em análise',
    [criados, r.criados, B.gravou()[0].p_modelos.length, B.gravou()[0].p_pendentes], [['agendapro_remarcado'], 1, 10, 1]);
}
{
  const B = bancoDeMentira([{ ...NA_HORA[0], restaurante: true }]);
  const M = metaDeMentira({ 'GET /W1/message_templates': aprovadosNaMeta(modelosPara({ restaurante: true })) });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('o restaurante confere os 15 (os de pedido também)', [r.aprovados, B.gravou()[0].p_modelos.length], [15, 15]);
}
{
  const B = bancoDeMentira(NA_HORA);
  const M = metaDeMentira({ 'GET /W1/message_templates': [401, { error: { code: 190, message: 'Error validating access token' } }] });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('a chave caiu (o dono tirou o acesso): o banco grava o erro, e tudo sai pelo AgendaPro',
    B.gravou(), [{ p_salao: SALAO, p_waba: 'W1', p_modelos: [], p_erro_codigo: '190', p_erro: 'Error validating access token' }]);
  igual('e o resumo diz que a conexão caiu', [r.ok, r.caiu, r.codigo], [false, true, '190']);
}
{
  const B = bancoDeMentira(NA_HORA);
  const M = metaDeMentira({ 'GET /W1/message_templates': 'rede' });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('a Meta não respondeu: nada muda no banco (tenta na próxima vez)', [B.gravou().length, r.ok, r.caiu], [0, false, false]);
}
{
  const B = bancoDeMentira(NA_HORA);
  const M = metaDeMentira({ 'GET /W1/message_templates': [500, { error: { code: 2, message: 'Service temporarily unavailable' } }] });
  const r = await conferirUmSalao({ rpc: B.rpc, meta: M.meta });
  igual('a Meta fora do ar: também não muda nada', [B.gravou().length, r.codigo], [0, '2']);
}
{
  const B = bancoDeMentira(NA_HORA);
  const quebrada = { modelosDaConta: async () => { throw new Error('quebrou'); } };
  const r = await conferirUmSalao({ rpc: B.rpc, meta: quebrada });
  igual('a conferência que explode não derruba o worker', [B.gravou().length, r.ok, r.codigo], [0, false, 'rede']);
}
{
  const conferir = ler('supabase/functions/enviar-notificacoes/conferir.js');
  verdade('a conferência do servidor é a MESMA do painel (importa o meta.js, não tem cópia)',
    /import \{[^}]*sincronizarModelos[^}]*\} from '\.\.\/conectar-whatsapp\/meta\.js';/.test(conferir)
    && !/message_templates/.test(conferir));
  const worker = ler('supabase/functions/enviar-notificacoes/index.ts');
  const fila = worker.indexOf("rpc('notificacao_proxima'");
  const conf = worker.indexOf('conferirUmSalao({');
  verdade('o worker confere DEPOIS da fila (as mensagens vêm antes)', fila > 0 && conf > fila);
  verdade('e só com folga no relógio', /if \(Date\.now\(\) < ate - \d[\d_]*\) \{\s*try \{\s*conferiu = await conferirUmSalao/.test(worker));
  verdade('sem a chave do app (listar e criar modelos usa a chave do salão)',
    /criarMeta\(\{ versao: META_VERSAO \}\)/.test(worker) && !/META_APP_SECRET/.test(worker.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '')));
}

console.log(`\n${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);
