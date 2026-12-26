/* ===========================================================================
   AgendaPro — a conversa com a Graph API da Meta para conectar o WhatsApp
   do próprio salão (Cadastro Incorporado)

   JavaScript puro, sem nada do Deno: a borda (index.ts) importa este arquivo,
   e o tests/whatsapp-proprio.test.mjs também, com uma Meta de mentira no
   lugar do `fetch`. O que o teste prova é o que roda no servidor.

   ── A ORDEM, E POR QUE ELA ─────────────────────────────────────────────────
     1. O código que a janela da Meta devolveu vira a chave (vale ~30 s e
        serve uma vez: por isso é trocado aqui, no servidor, na hora).
     2. A conta e o número que o NAVEGADOR contou são conferidos NA META, com
        a chave: o número tem que estar na lista daquela conta. Ninguém
        conecta o número de outro salão mandando um id inventado.
     3. O app do AgendaPro passa a receber os avisos daquela conta
        (entregue, lido, falhou), que chegam no mesmo status-whatsapp.
     4. Número novo (fora do WhatsApp Business do celular) é registrado na
        plataforma, com um PIN de seis dígitos. O número que continua no
        celular (a "coexistência") não é registrado: ele já está.
     5. Os modelos: os que faltam são criados na conta do salão, e os que a
        Meta já aprovou (como Utilidade, com o texto igual ao nosso) passam a
        valer. É só por eles que o worker manda pelo número do salão.
   =========================================================================== */
import { modelosPara, pedidoDeCriacao, IDIOMA } from './modelos.js';

/* Os erros que querem dizer "a CONEXÃO caiu", e não um modelo só ou uma
   cliente só. A mesma lista do enviar-notificacoes/remetente.js (o teste
   confere que as duas andam juntas).
     190     a chave venceu ou foi desfeita (o dono tirou o acesso na Meta)
     10, 200 sem permissão para esta conta ou este número
     131031  a conta do WhatsApp Business foi bloqueada
     131042  problema com a forma de pagamento da conta
     131045  o número não está registrado direito
     133010  o número não está registrado na plataforma
     368     bloqueio temporário por política da Meta */
export const CONEXAO_CAIU = ['190', '10', '200', '131031', '131042', '131045', '133010', '368'];

export function criarMeta({ versao = 'v21.0', appId = '', appSecret = '', buscar = globalThis.fetch } = {}) {
  const base = `https://graph.facebook.com/${versao}`;

  async function chamar(caminho, { metodo = 'GET', token = '', corpo, consulta } = {}) {
    const url = new URL(base + caminho);
    for (const [k, v] of Object.entries(consulta || {})) url.searchParams.set(k, String(v));
    const opcoes = { method: metodo, headers: {} };
    if (token) opcoes.headers.Authorization = `Bearer ${token}`;
    if (corpo !== undefined) {
      opcoes.headers['Content-Type'] = 'application/json';
      opcoes.body = JSON.stringify(corpo);
    }
    let r;
    try { r = await buscar(url.toString(), opcoes); }
    catch (_) { return { ok: false, status: 0, dados: null, codigo: 'rede', msg: 'A Meta não respondeu.' }; }
    const dados = await r.json().catch(() => null);
    if (r.ok && !(dados && dados.error)) return { ok: true, status: r.status, dados };
    const erro = (dados && dados.error) || {};
    return {
      ok: false, status: r.status, dados,
      codigo: String(erro.code ?? r.status),
      msg: String(erro.error_user_msg || erro.message || 'A Meta recusou o pedido.').slice(0, 300),
    };
  }

  return {
    trocarCodigo: (code) => chamar('/oauth/access_token',
      { consulta: { client_id: appId, client_secret: appSecret, code } }),
    // As contas que a chave alcança: para quando a janela da Meta não contou.
    contasDaChave: (token) => chamar('/debug_token',
      { consulta: { input_token: token, access_token: `${appId}|${appSecret}` } }),
    numerosDaConta: (waba, token) => chamar(`/${waba}/phone_numbers`,
      { token, consulta: { fields: 'id,display_phone_number,verified_name' } }),
    assinarConta: (waba, token) => chamar(`/${waba}/subscribed_apps`, { metodo: 'POST', token }),
    sairDaConta: (waba, token) => chamar(`/${waba}/subscribed_apps`, { metodo: 'DELETE', token }),
    registrarNumero: (telefone, token, pin) => chamar(`/${telefone}/register`,
      { metodo: 'POST', token, corpo: { messaging_product: 'whatsapp', pin } }),
    modelosDaConta: (waba, token, depois) => chamar(`/${waba}/message_templates`, {
      token,
      consulta: { fields: 'name,status,category,language,components', limit: 100,
                  ...(depois ? { after: depois } : {}) } }),
    criarModelo: (waba, token, pedido) => chamar(`/${waba}/message_templates`,
      { metodo: 'POST', token, corpo: pedido }),
  };
}

/* ── 1 a 4: CONECTAR ─────────────────────────────────────────────────────── */
export async function conectar(meta, { code, waba, telefone, coexistencia, gerarPin }) {
  const t = await meta.trocarCodigo(code);
  const token = t.ok && t.dados && t.dados.access_token;
  if (!token) return falha('codigo', t);

  // A conta: a que a janela da Meta contou ao navegador; sem ela, a única que
  // a chave alcança. Mais de uma, não se adivinha.
  let conta = String(waba || '').trim();
  if (!conta) {
    const d = await meta.contasDaChave(token);
    if (!d.ok) return falha('conta', d);
    const alvos = new Set();
    for (const g of (d.dados && d.dados.data && d.dados.data.granular_scopes) || []) {
      if (g.scope === 'whatsapp_business_management' || g.scope === 'whatsapp_business_messaging') {
        for (const id of g.target_ids || []) alvos.add(String(id));
      }
    }
    if (alvos.size !== 1) {
      return { ok: false, etapa: 'conta', codigo: null,
        msg: alvos.size ? 'Você liberou mais de uma conta do WhatsApp. Conecte de novo e escolha só a do salão.'
                        : 'A Meta não devolveu a conta do WhatsApp. Conecte de novo e vá até o fim da janela.' };
    }
    conta = [...alvos][0];
  }

  // O número tem que ser DESTA conta. Não se acredita no navegador.
  const n = await meta.numerosDaConta(conta, token);
  if (!n.ok) return falha('numero', n);
  const numeros = (n.dados && n.dados.data) || [];
  const pedido = String(telefone || '').trim();
  const escolhido = pedido
    ? numeros.find((x) => String(x.id) === pedido)
    : (numeros.length === 1 ? numeros[0] : null);
  if (!escolhido) {
    return { ok: false, etapa: 'numero', codigo: null,
      msg: pedido ? 'Este número não é da conta do WhatsApp que você escolheu.'
                  : 'Não deu para saber qual número usar. Conecte de novo e escolha o número do salão.' };
  }

  const a = await meta.assinarConta(conta, token);
  if (!a.ok) return falha('assinar', a);

  let pin = null;
  if (!coexistencia) {
    pin = gerarPin();
    const r = await meta.registrarNumero(String(escolhido.id), token, pin);
    if (!r.ok) return falha('registrar', r);
  }

  return { ok: true, token, waba: conta, telefone: String(escolhido.id),
           numero: String(escolhido.display_phone_number || ''),
           nome: String(escolhido.verified_name || ''), pin };
}

function falha(etapa, r) {
  return { ok: false, etapa, codigo: r.codigo || null, msg: r.msg || 'A Meta recusou o pedido.' };
}

/* ── 5: OS MODELOS NA CONTA DO SALÃO ─────────────────────────────────────── */
async function todosOsModelos(meta, waba, token) {
  const lista = [];
  let depois = null;
  for (let pagina = 0; pagina < 20; pagina++) {
    const r = await meta.modelosDaConta(waba, token, depois);
    if (!r.ok) return r;
    lista.push(...((r.dados && r.dados.data) || []));
    const p = r.dados && r.dados.paging;
    depois = p && p.next && p.cursors && p.cursors.after ? p.cursors.after : null;
    if (!depois) break;
  }
  return { ok: true, lista };
}

/* Cria os que faltam e diz quais já valem. Vale o modelo que está APROVADO,
   como UTILIDADE (marketing custa ~8 vezes mais, na conta do salão) e com o
   texto IGUAL ao nosso: um modelo de mesmo nome cadastrado à mão, com outra
   ordem de variáveis, mandaria a data no lugar do horário. */
export async function sincronizarModelos(meta, { waba, token, restaurante }) {
  const queremos = modelosPara({ restaurante });
  const r = await todosOsModelos(meta, waba, token);
  if (!r.ok) return { ok: false, codigo: r.codigo, msg: r.msg };

  const naConta = new Map();
  for (const m of r.lista) if (m && m.language === IDIOMA) naConta.set(m.name, m);

  const criados = [], falhas = [];
  for (const m of queremos) {
    if (naConta.has(m.nome)) continue;
    const c = await meta.criarModelo(waba, token, pedidoDeCriacao(m));
    if (c.ok) {
      criados.push(m.nome);
      naConta.set(m.nome, { name: m.nome, language: IDIOMA, nosso: true,
        status: (c.dados && c.dados.status) || 'PENDING',
        category: (c.dados && c.dados.category) || 'UTILITY' });
    } else {
      if (CONEXAO_CAIU.includes(String(c.codigo))) return { ok: false, codigo: c.codigo, msg: c.msg };
      falhas.push({ nome: m.nome, codigo: c.codigo, msg: c.msg });
    }
  }

  const aprovados = [], aguardando = [], recusados = [];
  for (const m of queremos) {
    const x = naConta.get(m.nome);
    if (!x) continue;
    const status = String(x.status || '').toUpperCase();
    const categoria = String(x.category || '').toUpperCase();
    const corpo = (x.components || []).find((c) => String(c.type).toUpperCase() === 'BODY');
    if (!x.nosso && corpo && corpo.text !== m.texto) {
      recusados.push({ nome: m.nome, motivo: 'texto diferente do AgendaPro' });
    } else if (status === 'APPROVED' && categoria === 'UTILITY') {
      aprovados.push(m.nome);
    } else if (status === 'APPROVED') {
      recusados.push({ nome: m.nome, motivo: 'a Meta aprovou como ' + (categoria || 'outra categoria').toLowerCase() });
    } else if (status === 'PENDING' || status === 'IN_APPEAL') {
      aguardando.push(m.nome);
    } else {
      recusados.push({ nome: m.nome, motivo: (status || 'sem estado').toLowerCase() });
    }
  }
  return { ok: true, aprovados, aguardando, recusados, criados, falhas, total: queremos.length };
}

/* O resumo que vai para a tela: contagens e os nomes recusados. */
export function resumoDosModelos(s) {
  if (!s || !s.ok) return null;
  return { total: s.total, aprovados: s.aprovados.length, aguardando: s.aguardando.length,
           recusados: s.recusados.concat(s.falhas.map((f) => ({ nome: f.nome, motivo: 'a Meta não aceitou o cadastro' }))) };
}

/* O que a tela mostra quando algo dá errado. A mensagem crua da Meta vem em
   inglês e às vezes fala de coisa técnica; a etapa diz mais ao dono. */
export function mensagemDaFalha(r) {
  const cod = String(r.codigo || '');
  if (r.etapa === 'codigo') {
    return 'A Meta não confirmou a conexão (a janela pode ter demorado demais). Toque em Conectar de novo.';
  }
  if (cod === '190') return 'A Meta não reconheceu a autorização. Toque em Conectar de novo.';
  if (cod === '10' || cod === '200') {
    return 'O AgendaPro não recebeu permissão para esta conta do WhatsApp. Conecte de novo e marque a conta do salão.';
  }
  if (r.etapa === 'registrar') {
    return 'A Meta não registrou o número (' + (r.msg || 'sem detalhe') + '). Se ele já tem verificação em duas etapas, desligue no Gerenciador do WhatsApp e conecte de novo.';
  }
  if (r.codigo === null && r.msg) return r.msg;
  return 'A Meta recusou a conexão' + (cod ? ' (código ' + cod + ')' : '') + '. Tente de novo em alguns minutos.';
}
