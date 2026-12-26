-- ===========================================================================
-- 65_whatsapp_proprio.sql — as mensagens saindo pelo WhatsApp do PRÓPRIO salão
--
-- O pedido: "se consegue sair o WhatsApp automático pelo WhatsApp do salão".
--
-- Hoje toda mensagem automática sai do número do AgendaPro, um só para todos
-- os salões (por isso o nome da casa vai no texto). O caminho oficial para
-- sair do número do salão é o Cadastro Incorporado da Meta: o dono toca em
-- "Conectar meu WhatsApp" no painel, entra na conta dele na Meta, escolhe o
-- número do WhatsApp Business do salão, e a Meta devolve ao AgendaPro uma
-- chave para mandar mensagem por aquele número. O celular do salão continua
-- funcionando como sempre.
--
-- ── O QUE ESTE ARQUIVO GUARDA ───────────────────────────────────────────────
-- A conexão de cada salão: a conta na Meta (WABA), o número, a chave e os
-- modelos de mensagem que a Meta já aprovou NA CONTA DO SALÃO (cada conta
-- tem os seus; os do AgendaPro não valem lá).
--
-- ── ⚠ A CHAVE NUNCA CHEGA AO NAVEGADOR ──────────────────────────────────────
-- A tabela não tem política de RLS nenhuma e não tem grant para anon nem
-- authenticated: só as funções de borda (service_role) leem. O painel pergunta
-- por `whatsapp_proprio_ver()`, que devolve o número e o estado, nunca a chave.
--
-- ── O QUE SAI POR ONDE ──────────────────────────────────────────────────────
-- Quem decide é o worker (enviar-notificacoes), mensagem por mensagem: sai
-- pelo número do salão a mensagem cujo modelo está aprovado na conta dele.
-- O resto sai pelo número do AgendaPro, como sempre. Os avisos para a equipe
-- (resumo do dia, horário novo, lembrete do salão) nunca são criados na conta
-- do salão e continuam pelo AgendaPro: quem recebe é o próprio salão.
--
-- E se o número do salão falhar (a Meta desconectou, recusou o cartão,
-- pausou um modelo), a conexão é marcada e a próxima tentativa sai pelo
-- AgendaPro. A cliente não fica sem o lembrete por causa da conexão.
--
-- ── A FRANQUIA ──────────────────────────────────────────────────────────────
-- A mensagem que sai pelo número do salão a Meta cobra NO CARTÃO DO SALÃO,
-- não no do AgendaPro. Por isso ela não conta nas mensagens do plano
-- (`mensagens_no_mes`). O plano continua decidindo se o salão tem mensagem
-- automática: o Básico, que não tem, não passa a ter por conectar um número.
--
-- Pode rodar mais de uma vez.
-- ===========================================================================

create table if not exists public.whatsapp_conexoes (
  salao_id        uuid primary key references public.saloes(id) on delete cascade,
  -- A conta do WhatsApp Business do salão na Meta, e o número dentro dela.
  waba_id         text not null,
  phone_number_id text not null unique,
  -- Para a tela: "+55 11 91234-5678" e o nome que a cliente vê no topo.
  numero          text,
  nome_exibido    text,
  -- A chave que a Meta devolveu no Cadastro Incorporado. Só a borda lê.
  token           text not null,
  -- O PIN da verificação em duas etapas, quando o número foi registrado pela
  -- borda (número novo, fora do celular). Sem ele, registrar de novo falha.
  pin             text,
  -- Os modelos aprovados, e de Utilidade, NA CONTA DO SALÃO.
  modelos         text[] not null default '{}',
  estado          text not null default 'aguardando'
                  check (estado in ('aguardando','ativo','erro')),
  erro_codigo     text,
  erro            text,
  conectado_por   uuid references public.perfis(id) on delete set null,
  conectado_em    timestamptz not null default now(),
  verificado_em   timestamptz
);

alter table public.whatsapp_conexoes enable row level security;
revoke all on table public.whatsapp_conexoes from public, anon, authenticated;

comment on table public.whatsapp_conexoes is
  'O WhatsApp do próprio salão (Cadastro Incorporado da Meta). Sem RLS aberto: só a borda lê. A chave nunca vai ao navegador.';

-- Por onde a mensagem saiu. Nulo: pelo número do AgendaPro, como sempre.
alter table public.notificacoes add column if not exists remetente text;
comment on column public.notificacoes.remetente is
  'O número (phone_number_id) do próprio salão, quando a mensagem saiu por ele. Nulo: saiu pelo número do AgendaPro.';

/* Quem pode conectar e desconectar: o dono e quem administra. As mesmas duas
   funções que mexem no cartão da assinatura: a Meta cobra as mensagens no
   cartão do salão, e isso é decisão de quem responde pelo dinheiro. */
create or replace function public.whatsapp_proprio_pode(p_salao uuid, p_quem uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_quem is not null and exists (
    select 1 from public.vinculos v
     where v.perfil_id = p_quem and v.salao_id = p_salao
       and v.status = 'ativo' and v.papel in ('dono','admin'))
$$;

/* O estado, como a tela mostra. Sem a chave, sem a conta: o número, o nome,
   o estado e quantos modelos já estão valendo. */
create or replace function public.whatsapp_proprio_estado(p_salao uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when c.salao_id is null then jsonb_build_object('conectado', false)
         else jsonb_build_object(
           'conectado', true,
           'numero', c.numero,
           'nome', c.nome_exibido,
           'estado', c.estado,
           'erro_codigo', c.erro_codigo,
           'erro', c.erro,
           'modelos', cardinality(c.modelos),
           'conectado_em', c.conectado_em,
           'verificado_em', c.verificado_em) end
    from (select 1) um
    left join public.whatsapp_conexoes c on c.salao_id = p_salao
$$;

-- Para o painel. Só a gestão do salão pergunta.
create or replace function public.whatsapp_proprio_ver(p_salao uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.whatsapp_proprio_pode(p_salao, auth.uid()) then
    raise exception 'Só o dono ou quem administra o salão vê a conexão do WhatsApp.'
      using errcode = 'insufficient_privilege';
  end if;
  return public.whatsapp_proprio_estado(p_salao);
end $$;

/* O que a borda precisa para conectar, verificar e desconectar. Aqui vai a
   chave: esta função é só do service_role, e só responde depois de conferir
   que quem pediu (o uuid que a borda tirou do token de sessão) é da gestão. */
create or replace function public.whatsapp_conexao_da_borda(p_salao uuid, p_quem uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.whatsapp_conexoes%rowtype; v_tipo text;
begin
  if not public.whatsapp_proprio_pode(p_salao, p_quem) then
    raise exception 'Só o dono ou quem administra o salão conecta o WhatsApp.'
      using errcode = 'insufficient_privilege';
  end if;
  select tipo into v_tipo from public.saloes where id = p_salao;
  select * into v from public.whatsapp_conexoes where salao_id = p_salao;
  return jsonb_build_object(
    'restaurante', coalesce(v_tipo = 'restaurante', false),
    'conexao', case when v.salao_id is null then null else jsonb_build_object(
      'waba_id', v.waba_id,
      'phone_number_id', v.phone_number_id,
      'token', v.token,
      'numero', v.numero,
      'estado', v.estado,
      'modelos', to_jsonb(v.modelos)) end);
end $$;

/* Gravar a conexão, depois de a borda trocar o código da Meta pela chave e
   conferir na Meta que o número é mesmo daquela conta. Conectar de novo
   (outro número, ou o mesmo depois de um erro) recomeça a verificação dos
   modelos: até ela rodar, tudo sai pelo AgendaPro. */
create or replace function public.whatsapp_conexao_gravar(
  p_salao uuid, p_quem uuid, p_waba text, p_telefone text,
  p_numero text, p_nome text, p_token text, p_pin text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.whatsapp_proprio_pode(p_salao, p_quem) then
    raise exception 'Só o dono ou quem administra o salão conecta o WhatsApp.'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_waba), '') = '' or coalesce(btrim(p_telefone), '') = ''
     or coalesce(btrim(p_token), '') = '' then
    raise exception 'Faltou a conta, o número ou a chave da Meta.'
      using errcode = 'check_violation';
  end if;
  -- Um número manda por um salão só: duas casas com o mesmo número fariam a
  -- cliente de uma receber o lembrete com o nome da outra.
  if exists (select 1 from public.whatsapp_conexoes
              where phone_number_id = btrim(p_telefone) and salao_id <> p_salao) then
    raise exception 'Este número já está conectado a outro salão do AgendaPro.'
      using errcode = 'unique_violation';
  end if;

  insert into public.whatsapp_conexoes as c
    (salao_id, waba_id, phone_number_id, numero, nome_exibido, token, pin,
     modelos, estado, erro_codigo, erro, conectado_por, conectado_em, verificado_em)
  values
    (p_salao, btrim(p_waba), btrim(p_telefone), nullif(btrim(p_numero), ''),
     nullif(btrim(p_nome), ''), p_token, nullif(btrim(coalesce(p_pin, '')), ''),
     '{}', 'aguardando', null, null, p_quem, now(), null)
  on conflict (salao_id) do update
     set waba_id = excluded.waba_id,
         phone_number_id = excluded.phone_number_id,
         numero = excluded.numero,
         nome_exibido = excluded.nome_exibido,
         token = excluded.token,
         pin = excluded.pin,
         modelos = '{}', estado = 'aguardando',
         erro_codigo = null, erro = null,
         conectado_por = excluded.conectado_por,
         conectado_em = now(), verificado_em = null;

  return public.whatsapp_proprio_estado(p_salao);
end $$;

/* O resultado da verificação dos modelos na conta do salão. `p_erro` é a
   própria conexão quebrada (a Meta recusou a chave): aí nada sai pelo salão. */
create or replace function public.whatsapp_modelos_gravar(
  p_salao uuid, p_modelos text[],
  p_erro_codigo text default null, p_erro text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_erro text := nullif(btrim(coalesce(p_erro, '')), '');
        v_mod text[] := coalesce(p_modelos, '{}');
begin
  update public.whatsapp_conexoes
     set modelos = case when v_erro is null then v_mod else modelos end,
         erro_codigo = case when v_erro is null then null else nullif(btrim(coalesce(p_erro_codigo, '')), '') end,
         erro = left(v_erro, 300),
         estado = case when v_erro is not null then 'erro'
                       when cardinality(v_mod) > 0 then 'ativo'
                       else 'aguardando' end,
         verificado_em = now()
   where salao_id = p_salao;
  return public.whatsapp_proprio_estado(p_salao);
end $$;

create or replace function public.whatsapp_conexao_apagar(p_salao uuid, p_quem uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.whatsapp_proprio_pode(p_salao, p_quem) then
    raise exception 'Só o dono ou quem administra o salão desconecta o WhatsApp.'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.whatsapp_conexoes where salao_id = p_salao;
  return public.whatsapp_proprio_estado(p_salao);
end $$;

/* ── O QUE O WORKER LÊ E ESCREVE ─────────────────────────────────────────────
   Os salões que mandam pelo próprio número agora: conexão sem erro e com ao
   menos um modelo aprovado. Uma leitura por volta do worker. */
create or replace function public.whatsapp_remetentes()
returns table (salao_id uuid, phone_number_id text, token text, modelos text[])
language sql stable security definer set search_path = public as $$
  select c.salao_id, c.phone_number_id, c.token, c.modelos
    from public.whatsapp_conexoes c
   where c.estado = 'ativo' and cardinality(c.modelos) > 0
$$;

/* A Meta recusou UM modelo na conta do salão (pausado, apagado, texto que
   não bate): ele sai da lista, e aquela mensagem passa a sair pelo AgendaPro.
   Os outros modelos continuam pelo salão. */
create or replace function public.whatsapp_modelo_fora(p_salao uuid, p_modelo text)
returns void language sql security definer set search_path = public as $$
  update public.whatsapp_conexoes
     set modelos = array_remove(modelos, p_modelo),
         estado = case when estado = 'ativo'
                        and cardinality(array_remove(modelos, p_modelo)) = 0
                       then 'aguardando' else estado end
   where salao_id = p_salao;
$$;

/* A Meta recusou a CONEXÃO (chave desfeita, conta bloqueada, cartão recusado):
   nada mais sai pelo salão até o dono conectar de novo. O painel mostra. */
create or replace function public.whatsapp_conexao_erro(p_salao uuid, p_codigo text, p_msg text)
returns void language sql security definer set search_path = public as $$
  update public.whatsapp_conexoes
     set estado = 'erro',
         erro_codigo = nullif(btrim(coalesce(p_codigo, '')), ''),
         erro = left(coalesce(nullif(btrim(coalesce(p_msg, '')), ''), 'A Meta recusou o envio pelo número do salão.'), 300)
   where salao_id = p_salao;
$$;

/* A mensagem saiu pelo número do salão. O worker chama logo antes de dizer
   'enviado', e é isto que a tira da conta da franquia. */
create or replace function public.notificacao_pelo_salao(p_id uuid, p_remetente text)
returns void language sql security definer set search_path = public as $$
  update public.notificacoes
     set remetente = nullif(btrim(coalesce(p_remetente, '')), '')
   where id = p_id;
$$;

/* ── A FRANQUIA SEM AS DO NÚMERO DO SALÃO ────────────────────────────────────
   As duas contas do 52_mensagens_novas.sql, iguais, com uma linha a mais:
   `n.remetente is null`. Quem paga a que saiu pelo salão é o salão. */
create or replace function public.mensagens_no_mes(p_salao uuid)
returns int language sql stable security definer set search_path = public as $$
  with mes as (select c.ini from public.ciclo_mensagens(p_salao) c)
  select ((select count(*)
             from public.notificacoes n, mes
            where n.salao_id = p_salao
              and n.status in ('enviado','entregue','lido')
              and n.enviado_em >= mes.ini
              and n.tipo not like 'crediario%'
              and n.remetente is null)
        + (select count(*)
             from public.campanha_destinatarios d, mes
            where d.salao_id = p_salao
              and d.status = 'enviado'
              and d.enviado_em >= mes.ini))::int
$$;

create or replace function public.crediario_mensagens_no_mes(p_salao uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int
    from public.notificacoes n, public.ciclo_mensagens(p_salao) c
   where n.salao_id = p_salao
     and n.status in ('enviado','entregue','lido')
     and n.enviado_em >= c.ini
     and n.tipo like 'crediario%'
     and n.remetente is null
$$;

revoke all on function public.whatsapp_proprio_pode(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_proprio_estado(uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_proprio_ver(uuid) from public, anon;
revoke all on function public.whatsapp_conexao_da_borda(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_conexao_gravar(uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated;
revoke all on function public.whatsapp_modelos_gravar(uuid, text[], text, text) from public, anon, authenticated;
revoke all on function public.whatsapp_conexao_apagar(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_remetentes() from public, anon, authenticated;
revoke all on function public.whatsapp_modelo_fora(uuid, text) from public, anon, authenticated;
revoke all on function public.whatsapp_conexao_erro(uuid, text, text) from public, anon, authenticated;
revoke all on function public.notificacao_pelo_salao(uuid, text) from public, anon, authenticated;
revoke all on function public.mensagens_no_mes(uuid) from public, anon, authenticated;
revoke all on function public.crediario_mensagens_no_mes(uuid) from public, anon, authenticated;

/* ⚠ E de volta para quem precisa: o `revoke ... from public` tira o service_role
   junto (bordas.test.sql conta essa história). */
grant execute on function public.whatsapp_proprio_ver(uuid) to authenticated;
grant execute on function public.whatsapp_conexao_da_borda(uuid, uuid) to service_role;
grant execute on function public.whatsapp_conexao_gravar(uuid, uuid, text, text, text, text, text, text) to service_role;
grant execute on function public.whatsapp_proprio_estado(uuid) to service_role;
grant execute on function public.whatsapp_modelos_gravar(uuid, text[], text, text) to service_role;
grant execute on function public.whatsapp_conexao_apagar(uuid, uuid) to service_role;
grant execute on function public.whatsapp_remetentes() to service_role;
grant execute on function public.whatsapp_modelo_fora(uuid, text) to service_role;
grant execute on function public.whatsapp_conexao_erro(uuid, text, text) to service_role;
grant execute on function public.notificacao_pelo_salao(uuid, text) to service_role;
grant execute on function public.mensagens_no_mes(uuid) to service_role;

comment on function public.whatsapp_proprio_ver(uuid) is
  'A conexão do WhatsApp do próprio salão, para o painel: número, nome e estado. Nunca a chave.';
comment on function public.whatsapp_remetentes() is
  'Os salões que mandam pelo próprio número agora, com a chave e os modelos aprovados. Só service_role (o worker).';
