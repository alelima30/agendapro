/* ===========================================================================
   AgendaPro — conectar o WhatsApp do PRÓPRIO salão (Cadastro Incorporado)
   Supabase Edge Function (Deno). Roda NO SERVIDOR, nunca no navegador.

   Chamada pelo painel, COM o token de sessão de quem clicou (a verificação de
   JWT fica LIGADA na publicação). Três pedidos:

     conectar     o código que a janela da Meta devolveu vira a chave do
                  número do salão; a conta e o número são conferidos na Meta;
                  os modelos são criados na conta do salão.
     verificar    pergunta à Meta quais modelos já foram aprovados (o painel
                  chama enquanto mostra "aguardando a Meta aprovar").
     desconectar  apaga a conexão; tudo volta a sair pelo número do AgendaPro.

   Quem pode: o dono e quem administra (o banco confere, em
   `whatsapp_conexao_da_borda`). A lógica com a Meta mora em `meta.js`, ao
   lado, que os testes rodam no Node com uma Meta de mentira.

   ── AS CREDENCIAIS QUE SÓ EXISTEM AQUI ─────────────────────────────────────
     META_APP_SECRET            o segredo do app da Meta (o mesmo que o
                                status-whatsapp usa para conferir a assinatura)
     SUPABASE_SERVICE_ROLE_KEY  passa por cima de TODO o RLS
   E a chave de cada salão, que a Meta devolve aqui, vai direto para o banco
   (tabela sem acesso pelo navegador) e nunca volta na resposta.

   META_APP_ID não é segredo (está no config.js do painel), mas a troca do
   código precisa dele aqui também. Sem a variável, vale o ID do app do
   AgendaPro, o mesmo do config.js: um segredo a menos para cadastrar. Sem o
   META_APP_SECRET, responde 503 e não faz nada.
   =========================================================================== */
import { criarMeta, conectar, sincronizarModelos, resumoDosModelos,
         mensagemDaFalha, CONEXAO_CAIU } from './meta.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY     = Deno.env.get('SUPABASE_ANON_KEY')!;
const APP_ID       = Deno.env.get('META_APP_ID') || '2013156989368071';
const APP_SECRET   = Deno.env.get('META_APP_SECRET') ?? '';
// A v21.0 sai do ar em janeiro de 2027. A v24.0 é de outubro de 2025, e a
// Meta mantém cada versão por uns dois anos.
const VERSAO       = Deno.env.get('WHATSAPP_API_VERSAO') || 'v24.0';

const CORS = {
  'Access-Control-Allow-Origin': Deno.env.get('PAINEL_ORIGEM') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const responder = (dados: unknown, status = 200) =>
  new Response(JSON.stringify(dados), {
    status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });

async function rpc(nome: string, args: unknown) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
    },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`${nome}: ${r.status} ${await r.text()}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

/* Quem está pedindo. Não decodifica o JWT: quem diz se ele vale é o servidor
   que o assinou. */
async function quemPediu(auth: string | null): Promise<string | null> {
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: auth },
  });
  if (!r.ok) return null;
  const u = await r.json();
  return u?.id ?? null;
}

// Seis dígitos, do gerador do sistema. Só para número novo (fora do celular).
function gerarPin(): string {
  const n = new Uint32Array(1);
  crypto.getRandomValues(n);
  return String(n[0] % 1_000_000).padStart(6, '0');
}

/* Grava o que a Meta disse dos modelos. Conexão caída vira estado de erro;
   falha passageira (rede, Meta fora do ar) não muda nada. */
async function gravarVerificacao(salaoId: string, s: Record<string, unknown>) {
  if (s.ok) {
    return rpc('whatsapp_modelos_gravar', { p_salao: salaoId, p_modelos: s.aprovados });
  }
  if (CONEXAO_CAIU.includes(String(s.codigo))) {
    return rpc('whatsapp_modelos_gravar', {
      p_salao: salaoId, p_modelos: [], p_erro_codigo: String(s.codigo),
      p_erro: String(s.msg ?? 'A Meta recusou a conexão.') });
  }
  return rpc('whatsapp_proprio_estado', { p_salao: salaoId });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return responder({ erro: 'method' }, 405);

  if (!APP_ID || !APP_SECRET) {
    console.error('conectar-whatsapp: faltam META_APP_ID e/ou META_APP_SECRET.');
    return responder({ erro: 'A conexão com o WhatsApp do salão ainda não foi '
      + 'ligada no servidor. Fale com o suporte.' }, 503);
  }

  try {
    const quem = await quemPediu(req.headers.get('Authorization'));
    if (!quem) return responder({ erro: 'Faça login de novo.' }, 401);

    const pedido = await req.json().catch(() => ({}));
    const salaoId = String(pedido.salaoId ?? '');
    const acao = String(pedido.acao ?? '');
    if (!salaoId) return responder({ erro: 'Faltou o salão.' }, 400);

    let info;
    try {
      info = await rpc('whatsapp_conexao_da_borda', { p_salao: salaoId, p_quem: quem });
    } catch (_) {
      return responder({ erro: 'Só o dono ou quem administra o salão conecta o WhatsApp.' }, 403);
    }

    const meta = criarMeta({ versao: VERSAO, appId: APP_ID, appSecret: APP_SECRET });

    if (acao === 'conectar') {
      const code = String(pedido.code ?? '');
      if (!code) return responder({ erro: 'A janela da Meta não devolveu a autorização.' }, 400);

      // deno-lint-ignore no-explicit-any
      const r: any = await conectar(meta, {
        code, waba: pedido.waba, telefone: pedido.telefone,
        coexistencia: pedido.coexistencia === true, gerarPin,
      });
      if (!r.ok) {
        // A etapa e o código, nunca a chave, o número ou a resposta inteira.
        console.error('conectar-whatsapp: a Meta recusou', r.etapa, r.codigo ?? '');
        return responder({ erro: mensagemDaFalha(r) }, 502);
      }

      try {
        await rpc('whatsapp_conexao_gravar', {
          p_salao: salaoId, p_quem: quem, p_waba: r.waba, p_telefone: r.telefone,
          p_numero: r.numero, p_nome: r.nome, p_token: r.token, p_pin: r.pin });
      } catch (e) {
        const outro = String(e).includes('outro salão');
        console.error('conectar-whatsapp: não gravou', outro ? 'número de outro salão' : 'erro do banco');
        return responder({ erro: outro
          ? 'Este número já está conectado a outro salão do AgendaPro.'
          : 'Não consegui guardar a conexão. Tente de novo.' }, 409);
      }

      // deno-lint-ignore no-explicit-any
      const s: any = await sincronizarModelos(meta, { waba: r.waba, token: r.token, restaurante: info.restaurante });
      const estado = await gravarVerificacao(salaoId, s);
      console.log('conectar-whatsapp', JSON.stringify({ acao, ok: true,
        modelos: s.ok ? { aprovados: s.aprovados.length, criados: s.criados.length } : s.codigo }));
      return responder({ ok: true, estado, modelos: resumoDosModelos(s) });
    }

    if (acao === 'verificar') {
      const c = info.conexao;
      if (!c) return responder({ ok: true, estado: { conectado: false } });
      // deno-lint-ignore no-explicit-any
      const s: any = await sincronizarModelos(meta, { waba: c.waba_id, token: c.token, restaurante: info.restaurante });
      const estado = await gravarVerificacao(salaoId, s);
      return responder({ ok: true, estado, modelos: resumoDosModelos(s) });
    }

    if (acao === 'desconectar') {
      const c = info.conexao;
      // Parar de receber os avisos daquela conta. Se a Meta não responder, a
      // conexão sai do mesmo jeito: o que importa é parar de mandar por ela.
      if (c) await meta.sairDaConta(c.waba_id, c.token).catch(() => null);
      const estado = await rpc('whatsapp_conexao_apagar', { p_salao: salaoId, p_quem: quem });
      console.log('conectar-whatsapp', JSON.stringify({ acao, ok: true }));
      return responder({ ok: true, estado });
    }

    return responder({ erro: 'Pedido desconhecido.' }, 400);
  } catch (e) {
    console.error('conectar-whatsapp falhou:', String((e as Error).message).slice(0, 200));
    return responder({ erro: 'Não consegui falar com a Meta agora. Tente de novo.' }, 500);
  }
});
