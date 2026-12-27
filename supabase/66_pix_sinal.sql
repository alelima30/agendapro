-- ===========================================================================
-- 66_pix_sinal.sql — o sinal pago por Pix na conta do Mercado Pago do salão
--
-- O pedido: "tem como conectar a conta do Mercado Pago e receber direto no
-- app?". Hoje o sinal (09_cliente.sql, 1e) é pago para a chave Pix do salão:
-- a cliente manda o comprovante pelo WhatsApp e o dono confirma à mão.
--
-- Com o Mercado Pago conectado:
--   · o dono toca em "Conectar Mercado Pago" no painel, entra na conta dele e
--     autoriza o AgendaPro. A borda (mp-salao) guarda a credencial AQUI;
--   · quem marca pelo link e tem sinal vê o QR do Pix na hora, gerado NA
--     CONTA DO SALÃO: o dinheiro cai direto lá, sem passar pelo AgendaPro;
--   · pagou, o horário se confirma sozinho, pelo MESMO caminho de quando o
--     dono toca em Confirmar: o status muda, o gatilho do 09 marca o sinal e
--     a mensagem de confirmação sai (29). No salão que confirma à mão, ou com
--     a cliente marcada para confirmar, o sinal fica pago e a decisão
--     continua com o dono — a mesma regra do `agendar()`;
--   · não pagou no prazo, o horário volta a ficar livre, como sempre
--     (`liberar_sinais_vencidos`, que este arquivo não toca).
-- Quem não conecta continua com a chave Pix e o comprovante, como hoje. E a
-- chave continua obrigatória para ter sinal (`sinal_do_salao`, intocada): é
-- para ela que a cliente manda se o Pix automático falhar.
--
-- ── ⚠ AS CREDENCIAIS NUNCA CHEGAM AO NAVEGADOR ─────────────────────────────
-- As três tabelas não têm política de RLS nem grant para anon/authenticated:
-- só as funções daqui (security definer) e a borda (service_role) leem. O
-- painel pergunta por `mp_conta_ver()`, que devolve "conectado desde" e os
-- quatro últimos dígitos da conta, nunca a credencial.
--
-- ── ⚠ O QUE NUNCA SE ACREDITA ─────────────────────────────────────────────
-- O aviso do Mercado Pago chega sem assinatura que dê para conferir: o
-- pagamento é da conta DO SALÃO. A borda busca o pagamento lá, com a
-- credencial do salão, e só chama `sinal_pix_confirmar()` se ele está
-- APROVADO e é DESTE Pix — e aqui o valor é conferido de novo.
--
-- ── O PRAZO ────────────────────────────────────────────────────────────────
-- O Mercado Pago pede no mínimo 30 minutos de validade para o Pix. Quando
-- falta menos que isso para o prazo do sinal (o prazo de 30 minutos, ou um
-- horário marcado para daqui a pouco), o Pix vale 31 minutos e o horário
-- fica reservado até ele vencer, mais 2 minutos de folga: o horário NUNCA é
-- liberado enquanto o Pix ainda pode ser pago. E é um Pix por horário, para
-- sempre — abrir de novo devolve o mesmo, e não estica o prazo outra vez.
--
-- Pode rodar mais de uma vez.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1) A conta do Mercado Pago de cada salão
-- ---------------------------------------------------------------------------
create table if not exists public.mp_contas (
  salao_id      uuid primary key references public.saloes(id) on delete cascade,
  -- O número da conta no Mercado Pago. A tela mostra só os 4 últimos.
  mp_user_id    text not null,
  -- A credencial que o Mercado Pago devolveu na autorização. Vale 180 dias;
  -- a borda renova sozinha com o refresh_token, faltando uma semana.
  access_token  text not null,
  refresh_token text,
  public_key    text,
  expira_em     timestamptz,
  conectado_por uuid references public.perfis(id) on delete set null,
  conectado_em  timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.mp_contas enable row level security;
revoke all on table public.mp_contas from public, anon, authenticated;
comment on table public.mp_contas is
  'A conta do Mercado Pago do salão (66_pix_sinal). Sem RLS aberto: só a borda lê. A credencial nunca vai ao navegador.';

/* A autorização em andamento. O `state` do OAuth é o que liga a volta do
   Mercado Pago ao salão e a quem tocou em Conectar — e é aleatório, de uso
   único e vale 15 minutos: uma volta forjada não conecta conta nenhuma. */
create table if not exists public.mp_conexoes (
  estado    text primary key,
  salao_id  uuid not null references public.saloes(id) on delete cascade,
  perfil_id uuid not null references public.perfis(id) on delete cascade,
  criado_em timestamptz not null default now()
);
alter table public.mp_conexoes enable row level security;
revoke all on table public.mp_conexoes from public, anon, authenticated;

/* O Pix de cada sinal. Um por horário (ou um para os dois de "eu e mais
   alguém", que são pagos juntos). O copia-e-cola e o QR ficam guardados:
   abrir de novo mostra o mesmo Pix, e não cria outro. */
create table if not exists public.sinal_pix (
  id              uuid primary key default gen_random_uuid(),
  salao_id        uuid not null references public.saloes(id) on delete cascade,
  agendamentos    uuid[] not null,
  valor           numeric(10,2) not null check (valor > 0),
  expira_em       timestamptz not null,
  mp_pagamento_id text,
  copia_cola      text,
  qr              text,
  pago_em         timestamptz,
  valor_pago      numeric(10,2),
  /* Pagou, mas o horário já não existia (a cliente desmarcou, o salão
     cancelou). O dinheiro está na conta do salão: o painel mostra, para o
     dono devolver pelo Mercado Pago ou marcar outro horário. */
  sem_horario     boolean not null default false,
  criado_em       timestamptz not null default now()
);
create index if not exists ix_sinal_pix_salao on public.sinal_pix (salao_id, criado_em desc);
create index if not exists ix_sinal_pix_agend on public.sinal_pix using gin (agendamentos);
alter table public.sinal_pix enable row level security;
revoke all on table public.sinal_pix from public, anon, authenticated;
comment on table public.sinal_pix is
  'O Pix do sinal, gerado na conta do Mercado Pago do salão (66_pix_sinal). Só a borda e as funções daqui leem.';

-- ---------------------------------------------------------------------------
-- 2) Quem conecta: o dono e quem administra
--
-- Sem o modo suporte (is_super): a conta que RECEBE o dinheiro do salão é
-- decisão de quem responde por ele — a plataforma olhando o painel não
-- conecta, não vê e não desconecta. A mesma regra do WhatsApp do salão (65).
-- ---------------------------------------------------------------------------
create or replace function public.mp_salao_pode(p_salao uuid, p_quem uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_quem is not null and exists (
    select 1 from public.vinculos v
     where v.perfil_id = p_quem and v.salao_id = p_salao
       and v.status = 'ativo' and v.papel in ('dono','admin'))
$$;

/* Para o painel: conectado desde quando, o final da conta e os últimos Pix
   recebidos. Nunca a credencial. */
create or replace function public.mp_conta_ver(p_salao uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c public.mp_contas%rowtype;
begin
  if not public.mp_salao_pode(p_salao, auth.uid()) then
    raise exception 'Só o dono ou quem administra o salão vê a conta do Mercado Pago.'
      using errcode = 'insufficient_privilege';
  end if;
  select * into c from public.mp_contas where salao_id = p_salao;
  return jsonb_build_object(
    'conectado', c.salao_id is not null,
    'desde',     c.conectado_em,
    'conta',     case when c.salao_id is not null then right(c.mp_user_id, 4) end,
    'recebidos', coalesce((
      select jsonb_agg(r.x order by r.pago_em desc) from (
        select p.pago_em, jsonb_build_object(
                 'pagoEm',     p.pago_em,
                 'valor',      p.valor_pago,
                 'semHorario', p.sem_horario,
                 'cliente',    (select cl.nome from public.agendamentos a
                                  join public.clientes cl on cl.id = a.cliente_id
                                 where a.id = p.agendamentos[1]),
                 'inicio',     (select min(a.inicio) from public.agendamentos a
                                 where a.id = any(p.agendamentos))) as x
          from public.sinal_pix p
         where p.salao_id = p_salao and p.pago_em is not null
         order by p.pago_em desc
         limit 10) r), '[]'::jsonb));
end $$;

/* Desconectar: apaga a credencial. O link volta para a chave Pix e o
   comprovante na hora. Um Pix já aberto ainda pode ser pago na conta do
   salão — só não confirma sozinho: o dono vê no Mercado Pago e confirma. */
create or replace function public.mp_desconectar(p_salao uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.mp_salao_pode(p_salao, auth.uid()) then
    raise exception 'Só o dono ou quem administra o salão desconecta o Mercado Pago.'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.mp_contas where salao_id = p_salao;
end $$;

-- ---------------------------------------------------------------------------
-- 3) A conexão (OAuth), pela borda
-- ---------------------------------------------------------------------------

/* O dono tocou em Conectar: a borda tirou o uuid dele do token de sessão e
   pede um `state` novo. Devolve o `state`, que vai no endereço do Mercado
   Pago e volta na resposta. */
create or replace function public.mp_conexao_iniciar(p_salao uuid, p_quem uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_estado text;
begin
  if not public.mp_salao_pode(p_salao, p_quem) then
    raise exception 'Só o dono ou quem administra o salão conecta o Mercado Pago.'
      using errcode = 'insufficient_privilege';
  end if;
  delete from public.mp_conexoes where criado_em < now() - interval '1 day';
  v_estado := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.mp_conexoes (estado, salao_id, perfil_id) values (v_estado, p_salao, p_quem);
  return v_estado;
end $$;

/* A volta do Mercado Pago: a borda trocou o código pela credencial. O
   `state` é gasto aqui (uso único) e tem de ter menos de 15 minutos; quem
   começou tem de continuar na gestão do salão. Conectar de novo (outra
   conta, ou a mesma) troca a credencial. Devolve o salão. */
create or replace function public.mp_conexao_concluir(
  p_estado text, p_user_id text, p_access text, p_refresh text,
  p_public_key text, p_expira_em timestamptz)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_salao uuid; v_perfil uuid;
begin
  delete from public.mp_conexoes
   where estado = p_estado and criado_em > now() - interval '15 minutes'
  returning salao_id, perfil_id into v_salao, v_perfil;
  if v_salao is null then
    raise exception 'A conexão expirou. Toque em Conectar Mercado Pago de novo.'
      using errcode = 'check_violation';
  end if;
  if not public.mp_salao_pode(v_salao, v_perfil) then
    raise exception 'Só o dono ou quem administra o salão conecta o Mercado Pago.'
      using errcode = 'insufficient_privilege';
  end if;
  if nullif(btrim(coalesce(p_user_id, '')), '') is null
     or nullif(btrim(coalesce(p_access, '')), '') is null then
    raise exception 'O Mercado Pago não devolveu a credencial.' using errcode = 'check_violation';
  end if;
  insert into public.mp_contas (salao_id, mp_user_id, access_token, refresh_token, public_key,
                                expira_em, conectado_por, conectado_em, atualizado_em)
  values (v_salao, btrim(p_user_id), p_access, p_refresh, p_public_key,
          p_expira_em, v_perfil, now(), now())
  on conflict (salao_id) do update
     set mp_user_id = excluded.mp_user_id, access_token = excluded.access_token,
         refresh_token = excluded.refresh_token, public_key = excluded.public_key,
         expira_em = excluded.expira_em, conectado_por = excluded.conectado_por,
         conectado_em = now(), atualizado_em = now();
  return v_salao;
end $$;

-- A credencial renovada pela borda (faltando uma semana para vencer).
create or replace function public.mp_token_atualizar(
  p_salao uuid, p_access text, p_refresh text, p_expira_em timestamptz)
returns void language plpgsql security definer set search_path = public as $$
begin
  if nullif(btrim(coalesce(p_access, '')), '') is null then return; end if;
  update public.mp_contas
     set access_token = p_access, refresh_token = coalesce(p_refresh, refresh_token),
         expira_em = p_expira_em, atualizado_em = now()
   where salao_id = p_salao;
end $$;

-- ---------------------------------------------------------------------------
-- 4) O link: este salão recebe o sinal por Pix automático?
--
-- Só sim ou não — a página decide entre o QR e a chave Pix com o
-- comprovante. Não é dado sensível: quem marca vê o QR de qualquer jeito.
-- ---------------------------------------------------------------------------
create or replace function public.pix_automatico(p_salao uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.mp_contas where salao_id = p_salao)
$$;

-- ---------------------------------------------------------------------------
-- 5) O Pix do sinal, pela borda
-- ---------------------------------------------------------------------------

/* O que a borda precisa de um Pix: o valor, o prazo, o que já foi gerado, e
   a credencial do salão. Só para dentro: as funções abaixo devolvem isto à
   borda, e a borda nunca repassa a credencial ao navegador. */
create or replace function public.sinal_pix_json(p_pix uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id',            p.id,
    'salao',         p.salao_id,
    'valor',         p.valor,
    'expiraEm',      p.expira_em,
    'mpPagamentoId', p.mp_pagamento_id,
    'copiaCola',     p.copia_cola,
    'qr',            p.qr,
    'pagoEm',        p.pago_em,
    'semHorario',    p.sem_horario,
    'casa',          s.nome,
    'nome',          (select cl.nome from public.agendamentos a
                       join public.clientes cl on cl.id = a.cliente_id
                      where a.id = p.agendamentos[1]),
    'conta', case when c.salao_id is null then null else jsonb_build_object(
               'access',   c.access_token,
               'refresh',  c.refresh_token,
               'expiraEm', c.expira_em) end)
    from public.sinal_pix p
    join public.saloes s on s.id = p.salao_id
    left join public.mp_contas c on c.salao_id = p.salao_id
   where p.id = p_pix
$$;

/* A cliente quer pagar: os horários são achados pelos SEGREDOS dela (os
   mesmos de "Meus horários"), até quatro de uma vez — "eu e mais alguém"
   paga os dois sinais num Pix só.

   Já existe Pix para algum deles? Devolve ESSE, pago, aberto ou vencido:
   um Pix por horário, para sempre. Senão, abre um para os que ainda esperam
   o sinal dentro do prazo — e estica o prazo do horário até o Pix vencer
   (mais 2 minutos), para o horário nunca ser liberado com o Pix ainda
   pagável.

   Sem Pix a abrir, diz por quê: `semConta` (o salão não conectou),
   `pago` (já pago, por aqui ou pelo dono), `vencido` (o prazo passou e o
   horário foi liberado) ou nada disso (desmarcado, ou sem sinal). */
create or replace function public.sinal_pix_abrir(p_tokens uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ids    uuid[];
  v_salao  uuid;
  v_saloes int;
  v_pix    uuid;
  v_pend   uuid[];
  v_valor  numeric(10,2);
  v_ate    timestamptz;
  v_expira timestamptz;
begin
  if p_tokens is null or cardinality(p_tokens) = 0 or cardinality(p_tokens) > 4 then
    return null;
  end if;
  select array_agg(a.id order by a.inicio, a.id), count(distinct a.salao_id), min(a.salao_id::text)::uuid
    into v_ids, v_saloes, v_salao
    from public.agendamentos a
   where a.gerenciar_token = any(p_tokens) and a.arquivado_em is null;
  if v_ids is null then return null; end if;
  if v_saloes > 1 then
    raise exception 'Horários de salões diferentes não são pagos juntos.' using errcode = 'check_violation';
  end if;

  /* A trava: dois toques (ou duas abas) ao mesmo tempo esperam um pelo
     outro aqui, e o segundo encontra o Pix que o primeiro abriu. */
  perform 1 from public.agendamentos where id = any(v_ids) order by id for update;

  select x.id into v_pix from public.sinal_pix x
   where x.agendamentos && v_ids order by x.criado_em desc limit 1;
  if v_pix is not null then return public.sinal_pix_json(v_pix); end if;

  if not exists (select 1 from public.mp_contas where salao_id = v_salao) then
    return jsonb_build_object('semConta', true);
  end if;

  select array_agg(a.id order by a.inicio, a.id), sum(a.sinal_exigido - a.sinal_pago), min(a.sinal_ate)
    into v_pend, v_valor, v_ate
    from public.agendamentos a
   where a.id = any(v_ids) and a.status = 'pendente'
     and coalesce(a.sinal_exigido, 0) > coalesce(a.sinal_pago, 0)
     and (a.sinal_ate is null or a.sinal_ate > now());

  if v_pend is null or coalesce(v_valor, 0) <= 0 then
    return jsonb_build_object(
      'semPix',  true,
      'pago',    not exists (select 1 from public.agendamentos a
                              where a.id = any(v_ids)
                                and (coalesce(a.sinal_exigido, 0) <= 0
                                     or coalesce(a.sinal_pago, 0) < a.sinal_exigido)),
      'vencido', exists (select 1 from public.agendamentos a
                          where a.id = any(v_ids) and a.status = 'cancelado'
                            and coalesce(a.cancelado_motivo, '') = 'sinal não pago no prazo'));
  end if;

  v_expira := greatest(v_ate, now() + interval '31 minutes');
  insert into public.sinal_pix (salao_id, agendamentos, valor, expira_em)
  values (v_salao, v_pend, v_valor, v_expira)
  returning id into v_pix;
  update public.agendamentos
     set sinal_ate = greatest(coalesce(sinal_ate, v_expira), v_expira + interval '2 minutes')
   where id = any(v_pend);
  return public.sinal_pix_json(v_pix);
end $$;

-- O aviso do Mercado Pago chega pelo id do Pix (o endereço do aviso leva).
create or replace function public.sinal_pix_ler(p_pix uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select public.sinal_pix_json(p_pix)
$$;

/* O Pix gerado no Mercado Pago: o número do pagamento, o copia-e-cola e o QR
   (a imagem em base64, que o Mercado Pago manda pronta). Só enquanto não foi
   pago; QR grande demais não é guardado — o copia-e-cola basta. */
create or replace function public.sinal_pix_anotar(
  p_pix uuid, p_mp_id text, p_copia_cola text, p_qr text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.sinal_pix
     set mp_pagamento_id = nullif(btrim(coalesce(p_mp_id, '')), ''),
         copia_cola = left(nullif(btrim(coalesce(p_copia_cola, '')), ''), 2000),
         qr = case when length(coalesce(p_qr, '')) between 1 and 60000 then p_qr end
   where id = p_pix and pago_em is null;
end $$;

/* PAGOU. A borda já conferiu no Mercado Pago que o pagamento está aprovado e
   é deste Pix; aqui o valor é conferido de novo, e cada horário recebe o
   sinal:
     · pendente: o sinal fica pago e, se o salão confirma sozinho e a cliente
       não está marcada para confirmar, o horário se confirma — o mesmo
       `update` de status do botão Confirmar, com os mesmos gatilhos (a
       mensagem de confirmação sai pelo 29). Se algum gatilho recusar a
       confirmação, o sinal fica pago mesmo assim e o horário espera o dono;
     · já confirmado (o dono foi mais rápido): só o registro do pagamento;
     · desmarcado, faltou ou arquivado: o Pix fica marcado `sem_horario`,
       para o painel mostrar ao dono.
   Pago duas vezes (o aviso e a tela ao mesmo tempo) não faz nada na
   segunda. */
create or replace function public.sinal_pix_confirmar(p_pix uuid, p_mp_id text, p_valor numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p      public.sinal_pix%rowtype;
  a      record;
  v_auto boolean;
  v_sem  boolean := false;
  v_ref  text;
begin
  select * into p from public.sinal_pix where id = p_pix for update;
  if p.id is null then
    raise exception 'Pix do sinal não encontrado.' using errcode = 'no_data_found';
  end if;
  if p.pago_em is not null then
    return jsonb_build_object('pago', true, 'semHorario', p.sem_horario);
  end if;
  if p_valor is null or abs(p_valor - p.valor) > 0.01 then
    raise exception 'O valor pago não confere com o sinal.' using errcode = 'check_violation';
  end if;

  v_ref  := 'mercadopago:' || coalesce(nullif(btrim(coalesce(p_mp_id, '')), ''), p.mp_pagamento_id, '?');
  v_auto := public.confirma_automatico(p.salao_id);

  for a in
    select ag.id, ag.status, ag.cliente_id, ag.arquivado_em, cl.telefone
      from public.agendamentos ag
      join public.clientes cl on cl.id = ag.cliente_id
     where ag.id = any(p.agendamentos)
     order by ag.inicio, ag.id
       for update of ag
  loop
    if a.arquivado_em is not null or a.status in ('cancelado', 'faltou') then
      v_sem := true;
    elsif a.status = 'pendente' then
      begin
        update public.agendamentos
           set sinal_pago = sinal_exigido, sinal_ref = v_ref,
               status = case when v_auto
                              and not public.cliente_exige_confirmacao(p.salao_id, a.cliente_id, a.telefone)
                             then 'confirmado' else status end
         where id = a.id;
      exception when others then
        update public.agendamentos
           set sinal_pago = sinal_exigido, sinal_ref = v_ref
         where id = a.id;
      end;
    else
      update public.agendamentos
         set sinal_pago = greatest(sinal_pago, sinal_exigido), sinal_ref = coalesce(sinal_ref, v_ref)
       where id = a.id;
    end if;
  end loop;

  update public.sinal_pix
     set pago_em = now(), valor_pago = round(p_valor, 2),
         mp_pagamento_id = coalesce(nullif(btrim(coalesce(p_mp_id, '')), ''), mp_pagamento_id),
         sem_horario = v_sem
   where id = p.id;
  return jsonb_build_object('pago', true, 'semHorario', v_sem);
end $$;

-- ---------------------------------------------------------------------------
-- 6) Quem chama o quê
--
-- `revoke ... from public` tira também o service_role, que recebe o execute
-- pelo `public`: por isso a devolução explícita logo abaixo.
-- ---------------------------------------------------------------------------
revoke all on function public.mp_salao_pode(uuid, uuid)        from public, anon, authenticated;
revoke all on function public.mp_conta_ver(uuid)               from public, anon;
revoke all on function public.mp_desconectar(uuid)             from public, anon;
revoke all on function public.mp_conexao_iniciar(uuid, uuid)   from public, anon, authenticated;
revoke all on function public.mp_conexao_concluir(text, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.mp_token_atualizar(uuid, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.pix_automatico(uuid)             from public;
revoke all on function public.sinal_pix_json(uuid)             from public, anon, authenticated;
revoke all on function public.sinal_pix_abrir(uuid[])          from public, anon, authenticated;
revoke all on function public.sinal_pix_ler(uuid)              from public, anon, authenticated;
revoke all on function public.sinal_pix_anotar(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.sinal_pix_confirmar(uuid, text, numeric) from public, anon, authenticated;

grant execute on function public.mp_conta_ver(uuid)    to authenticated;
grant execute on function public.mp_desconectar(uuid)  to authenticated;
grant execute on function public.pix_automatico(uuid)  to anon, authenticated, service_role;
grant execute on function public.mp_conexao_iniciar(uuid, uuid) to service_role;
grant execute on function public.mp_conexao_concluir(text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.mp_token_atualizar(uuid, text, text, timestamptz) to service_role;
grant execute on function public.sinal_pix_abrir(uuid[])  to service_role;
grant execute on function public.sinal_pix_ler(uuid)      to service_role;
grant execute on function public.sinal_pix_anotar(uuid, text, text, text) to service_role;
grant execute on function public.sinal_pix_confirmar(uuid, text, numeric) to service_role;
