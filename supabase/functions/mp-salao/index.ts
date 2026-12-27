/* ===========================================================================
   AgendaPro — o Mercado Pago do PRÓPRIO salão (66_pix_sinal.sql)
   Supabase Edge Function (Deno). Roda NO SERVIDOR, nunca no navegador.

   Quatro portas, uma função (o endereço de volta do Mercado Pago é um só):

     POST { acao: 'conectar', salaoId }   o painel, COM o token de sessão do
                                          dono: devolve o endereço do Mercado
                                          Pago para ele entrar e autorizar.
     GET  ?code=…&state=…                 a volta do Mercado Pago: grava a
                                          credencial e manda de volta ao painel.
     POST { acao: 'criar'|'status', tokens }  o link da cliente: o Pix do
                                          sinal (QR e copia-e-cola) e "já pagou?".
     POST ?aviso=<id do Pix>              o aviso do Mercado Pago (webhook).

   Publicada SEM verificação de JWT, de propósito: o Mercado Pago volta e
   avisa sem token do Supabase, e a cliente do link não tem login. Quem guarda
   cada porta está aqui dentro e no banco:
     · conectar: o token de sessão é conferido no próprio Supabase, e o banco
       (`mp_conexao_iniciar`) só deixa o dono e quem administra;
     · a volta: o `state` é aleatório, de uso único e vale 15 minutos;
     · o Pix: só com o segredo do horário, o mesmo de "Meus horários";
     · o aviso: nunca é acreditado — o pagamento é buscado no Mercado Pago,
       com a credencial do salão (mp.js).

   A lógica com o Mercado Pago mora em `mp.js`, ao lado, que os testes rodam
   no Node com um Mercado Pago de mentira.

   ── AS CREDENCIAIS QUE SÓ EXISTEM AQUI ─────────────────────────────────────
     MP_CLIENT_ID, MP_CLIENT_SECRET  a aplicação do AgendaPro no Mercado Pago
     MP_PAGADOR_EMAIL                o e-mail que vai como "pagador" no Pix
                                     (o Mercado Pago exige um)
     SUPABASE_SERVICE_ROLE_KEY       passa por cima de TODO o RLS
   E a credencial de cada salão, que o Mercado Pago devolve aqui, vai direto
   para o banco (tabela sem acesso pelo navegador) e nunca volta na resposta.
   Sem as três primeiras, responde 503 e não faz nada.
   =========================================================================== */
import { conectarInicio, conectarVolta, pixDoSinal, aviso } from './mp.js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY     = Deno.env.get('SUPABASE_ANON_KEY')!;
const AQUI         = `${SUPABASE_URL}/functions/v1/mp-salao`;

const CORS = {
  'Access-Control-Allow-Origin': Deno.env.get('PAINEL_ORIGEM') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

const ctx = {
  fetch, rpc,
  env: {
    clientId:     Deno.env.get('MP_CLIENT_ID') ?? '',
    clientSecret: Deno.env.get('MP_CLIENT_SECRET') ?? '',
    pagadorEmail: Deno.env.get('MP_PAGADOR_EMAIL') ?? '',
    redirectUri:  AQUI,
    painelUrl:    Deno.env.get('PAINEL_URL') || 'https://www.agendaprogestao.com.br/app.html',
    avisoUrl:     (id: string) => `${AQUI}?aviso=${encodeURIComponent(id)}`,
  },
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const url = new URL(req.url);

  try {
    // A volta do Mercado Pago, no navegador do dono.
    if (req.method === 'GET') {
      if (!url.searchParams.get('state') && !url.searchParams.get('error')) {
        return responder({ erro: 'method' }, 405);
      }
      const r = await conectarVolta(ctx, url.searchParams);
      return new Response(null, { status: 302, headers: { ...CORS, Location: r.redirect } });
    }
    if (req.method !== 'POST') return responder({ erro: 'method' }, 405);

    const corpo = await req.json().catch(() => ({}));

    // O aviso do Mercado Pago.
    const avisoDe = url.searchParams.get('aviso');
    if (avisoDe) {
      const r = await aviso(ctx, avisoDe, corpo, url.searchParams);
      return responder(r.corpo, r.status);
    }

    if (corpo.acao === 'conectar') {
      const quem = await quemPediu(req.headers.get('Authorization'));
      if (!quem) return responder({ erro: 'Faça login de novo.' }, 401);
      const r = await conectarInicio(ctx, String(corpo.salaoId ?? ''), quem);
      return responder(r.corpo, r.status);
    }

    if (corpo.acao === 'criar' || corpo.acao === 'status') {
      const r = await pixDoSinal(ctx, corpo);
      return responder(r.corpo, r.status);
    }
    return responder({ erro: 'Pedido inválido.' }, 400);
  } catch (e) {
    // O que deu errado vai para o log; para a tela, só "tente de novo".
    console.error('mp-salao:', (e as Error).message);
    return responder({ erro: 'Não consegui falar com o Mercado Pago agora. Tente de novo em instantes.' }, 500);
  }
});
