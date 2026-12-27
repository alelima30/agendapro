-- ===========================================================================
-- AgendaPro — o sinal por Pix na conta do Mercado Pago do salão (66_pix_sinal)
--
--   1. a credencial não sai: as tabelas são fechadas e as funções da borda
--      são só do service_role;
--   2. conectar: só o dono e quem administra (nem o modo suporte); o `state`
--      é de uso único e vale 15 minutos; quem saiu da gestão não termina;
--   3. o painel vê "conectado", o final da conta e nunca a credencial;
--   4. o link sabe se o salão recebe por Pix automático;
--   5. abrir o Pix: só com conta, só o sinal que falta, um Pix por horário,
--      "eu e mais alguém" num Pix só, e o horário reservado enquanto o Pix
--      pode ser pago;
--   6. pagar: valor conferido, o horário se confirma pelo caminho do botão
--      Confirmar, duas vezes não faz nada, o salão que confirma à mão
--      continua decidindo, e o Pix de horário desmarcado aparece para o dono;
--   7. a credencial renovada e o desconectar.
-- ===========================================================================
\set ON_ERROR_STOP on

insert into auth.users (id) values
  ('a6600000-0000-0000-0000-00000000000a'),  -- Ana  — dona do Studio Pix
  ('b6600000-0000-0000-0000-00000000000b'),  -- Rita — recepção
  ('d6600000-0000-0000-0000-00000000000d'),  -- Gil  — administra
  ('c6600000-0000-0000-0000-00000000000c'),  -- Ju   — profissional
  ('e6600000-0000-0000-0000-00000000000e'),  -- Eva  — dona do salão vizinho
  ('f6600000-0000-0000-0000-00000000000f');  -- Sol  — suporte da plataforma
insert into public.perfis (id, nome, telefone) values
  ('a6600000-0000-0000-0000-00000000000a', 'Ana',  '+5511966000001'),
  ('b6600000-0000-0000-0000-00000000000b', 'Rita', '+5511966000002'),
  ('d6600000-0000-0000-0000-00000000000d', 'Gil',  '+5511966000003'),
  ('c6600000-0000-0000-0000-00000000000c', 'Ju',   '+5511966000004'),
  ('e6600000-0000-0000-0000-00000000000e', 'Eva',  '+5511966000005'),
  ('f6600000-0000-0000-0000-00000000000f', 'Sol',  '+5511966000006')
on conflict (id) do update set nome = excluded.nome;
update public.perfis set super_admin = true where id = 'f6600000-0000-0000-0000-00000000000f';

-- 1: confirma sozinho, sinal de 10%, prazo 1 hora.  2: confirma à mão.
-- 3: prazo de 30 minutos.  4: o vizinho, que não conecta.
insert into public.saloes (id, slug, nome, tipo, status, fuso, whatsapp, cfg) values
  ('66000000-1111-0000-0000-000000000001', 'pix-auto', 'Studio Pix', 'salao', 'ativo',
   'America/Sao_Paulo', '11988887777',
   '{"diasLiberados": 30, "pagamentos": {"formas": ["pix"], "pix": "pix@studiopix.com.br",
     "sinal": {"tipo": "pct", "valor": 10, "prazoMin": 60}}}'),
  ('66000000-1111-0000-0000-000000000002', 'pix-mao', 'Salão Confirma à Mão', 'salao', 'ativo',
   'America/Sao_Paulo', null,
   '{"diasLiberados": 30, "confirmaAuto": false, "pagamentos": {"formas": ["pix"], "pix": "pix@amao.com",
     "sinal": {"tipo": "fixo", "valor": 20, "prazoMin": 60}}}'),
  ('66000000-1111-0000-0000-000000000003', 'pix-30', 'Barbearia Meia Hora', 'salao', 'ativo',
   'America/Sao_Paulo', null,
   '{"diasLiberados": 30, "pagamentos": {"formas": ["pix"], "pix": "pix@meiahora.com",
     "sinal": {"tipo": "fixo", "valor": 15, "prazoMin": 30}}}'),
  ('66000000-1111-0000-0000-000000000004', 'pix-vizinho', 'Salão Vizinho', 'salao', 'ativo',
   'America/Sao_Paulo', null,
   '{"diasLiberados": 30, "pagamentos": {"formas": ["pix"], "pix": "pix@vizinho.com",
     "sinal": {"tipo": "pct", "valor": 50, "prazoMin": 60}}}');
insert into public.assinaturas (salao_id, plano, status)
  select id, 'time', 'ativa' from public.saloes where slug like 'pix-%';
insert into public.vinculos (perfil_id, salao_id, papel) values
  ('a6600000-0000-0000-0000-00000000000a', '66000000-1111-0000-0000-000000000001', 'dono'),
  ('b6600000-0000-0000-0000-00000000000b', '66000000-1111-0000-0000-000000000001', 'recepcao'),
  ('d6600000-0000-0000-0000-00000000000d', '66000000-1111-0000-0000-000000000001', 'admin'),
  ('c6600000-0000-0000-0000-00000000000c', '66000000-1111-0000-0000-000000000001', 'profissional'),
  ('a6600000-0000-0000-0000-00000000000a', '66000000-1111-0000-0000-000000000002', 'dono'),
  ('a6600000-0000-0000-0000-00000000000a', '66000000-1111-0000-0000-000000000003', 'dono'),
  ('e6600000-0000-0000-0000-00000000000e', '66000000-1111-0000-0000-000000000004', 'dono');
grant usage on schema auth to anon, authenticated;

insert into public.profissionais (id, salao_id, nome, ativo, aceita_online)
  select ('66000000-2222-0000-0000-00000000000' || right(id::text, 1))::uuid, id, 'Bia', true, true
    from public.saloes where slug like 'pix-%';
insert into public.servicos (id, salao_id, nome, duracao_min, intervalo_min, preco, ativo, aceita_online)
  select ('66000000-3333-0000-0000-00000000000' || right(id::text, 1))::uuid, id, 'Escova', 30, 0, 50, true, true
    from public.saloes where slug like 'pix-%';
insert into public.jornadas (profissional_id, dia_semana, inicio, fim)
  select p.id, d, '08:00', '20:00' from public.profissionais p, generate_series(0, 6) d
   where p.salao_id in (select id from public.saloes where slug like 'pix-%');

create or replace function vaga_p(p_salao int, p_n int) returns timestamptz
language sql stable as $f$
  select h from public.horarios_livres(('66000000-2222-0000-0000-00000000000' || p_salao)::uuid,
                                       (now() at time zone 'America/Sao_Paulo')::date + 3,
                                       array[('66000000-3333-0000-0000-00000000000' || p_salao)::uuid]) h
   order by h offset p_n - 1 limit 1
$f$;
create or replace function marcar_p(p_salao int, p_n int, p_nome text, p_tel text)
returns table (id uuid, token uuid) language sql as $f$
  select a.id, a.token from public.agendar(('66000000-2222-0000-0000-00000000000' || p_salao)::uuid,
    vaga_p(p_salao, p_n), array[('66000000-3333-0000-0000-00000000000' || p_salao)::uuid],
    p_nome, p_tel) a
$f$;
create or replace function ag(p_id uuid) returns public.agendamentos language sql as $f$
  select * from public.agendamentos where id = p_id
$f$;

create or replace function t_como(p_quem uuid, p_sql text) returns text
language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_quem::text, ''), true);
  perform set_config('role', case when p_quem is null then 'anon' else 'authenticated' end, true);
  begin
    execute p_sql into r;
  exception when others then
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claim.sub', '', true);
    return 'ERRO: ' || sqlerrm;
  end;
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return coalesce(r, '');
end $$;

-- A borda, como ela chama: service_role.
create or replace function t_borda(p_sql text) returns text
language plpgsql as $$
declare r text;
begin
  perform set_config('role', 'service_role', true);
  begin
    execute p_sql into r;
  exception when others then
    perform set_config('role', 'postgres', true);
    return 'ERRO: ' || sqlerrm;
  end;
  perform set_config('role', 'postgres', true);
  return coalesce(r, '');
end $$;

create or replace function t_ver(p_quem uuid, p_salao int) returns text
language sql as $$
  select t_como(p_quem, format($q$select public.mp_conta_ver('66000000-1111-0000-0000-00000000000%s')::text$q$, p_salao))
$$;
create or replace function t_iniciar(p_quem uuid, p_salao int) returns text
language sql as $$
  select t_borda(format($q$select public.mp_conexao_iniciar('66000000-1111-0000-0000-00000000000%s', %L)$q$,
                        p_salao, p_quem))
$$;
create or replace function t_concluir(p_estado text, p_user text, p_access text) returns text
language sql as $$
  select t_borda(format($q$select public.mp_conexao_concluir(%L, %L, %L, 'TG-refresh', 'APP_USR-pk',
                                    now() + interval '180 days')::text$q$, p_estado, p_user, p_access))
$$;
create or replace function t_abrir(p_tokens uuid[]) returns jsonb
language plpgsql as $$
declare r text;
begin
  r := t_borda(format($q$select public.sinal_pix_abrir(%L::uuid[])::text$q$, p_tokens));
  if r like 'ERRO:%' then return jsonb_build_object('erro', r); end if;
  return nullif(r, '')::jsonb;
end $$;
create or replace function t_confirmar(p_pix uuid, p_mp text, p_valor numeric) returns text
language sql as $$
  select t_borda(format($q$select public.sinal_pix_confirmar(%L, %L, %s)::text$q$, p_pix, p_mp, p_valor))
$$;
create or replace function pix_de(p_id uuid) returns public.sinal_pix language sql as $f$
  select * from public.sinal_pix where id = p_id
$f$;

-- ===========================================================================
\echo ''
\echo '1. A credencial não sai'
-- ===========================================================================
select t_falso('anon e logado não leem as contas, as conexões nem os Pix',
  has_table_privilege('anon', 'public.mp_contas', 'select')
  or has_table_privilege('authenticated', 'public.mp_contas', 'select')
  or has_table_privilege('authenticated', 'public.mp_conexoes', 'select')
  or has_table_privilege('anon', 'public.sinal_pix', 'select')
  or has_table_privilege('authenticated', 'public.sinal_pix', 'select')
  or has_table_privilege('authenticated', 'public.sinal_pix', 'update'));
select t_falso('nem executam as funções da borda',
  has_function_privilege('anon', 'public.sinal_pix_abrir(uuid[])', 'execute')
  or has_function_privilege('authenticated', 'public.sinal_pix_abrir(uuid[])', 'execute')
  or has_function_privilege('authenticated', 'public.sinal_pix_confirmar(uuid, text, numeric)', 'execute')
  or has_function_privilege('authenticated', 'public.sinal_pix_anotar(uuid, text, text, text)', 'execute')
  or has_function_privilege('authenticated', 'public.sinal_pix_ler(uuid)', 'execute')
  or has_function_privilege('authenticated', 'public.sinal_pix_json(uuid)', 'execute')
  or has_function_privilege('authenticated', 'public.mp_conexao_iniciar(uuid, uuid)', 'execute')
  or has_function_privilege('authenticated', 'public.mp_conexao_concluir(text, text, text, text, text, timestamptz)', 'execute')
  or has_function_privilege('authenticated', 'public.mp_token_atualizar(uuid, text, text, timestamptz)', 'execute'));
select t_verdade('a borda (service_role) executa as dela',
  has_function_privilege('service_role', 'public.sinal_pix_abrir(uuid[])', 'execute')
  and has_function_privilege('service_role', 'public.sinal_pix_confirmar(uuid, text, numeric)', 'execute')
  and has_function_privilege('service_role', 'public.mp_conexao_concluir(text, text, text, text, text, timestamptz)', 'execute'));
select t_verdade('o painel (logado) pergunta o estado e desconecta; o anon, não',
  has_function_privilege('authenticated', 'public.mp_conta_ver(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.mp_desconectar(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.mp_conta_ver(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.mp_desconectar(uuid)', 'execute'));

-- ===========================================================================
\echo ''
\echo '2. Conectar: só a gestão'
-- ===========================================================================
select t_verdade('a recepção não conecta',
  t_iniciar('b6600000-0000-0000-0000-00000000000b', 1) like 'ERRO:%Só o dono%');
select t_verdade('quem atende não conecta',
  t_iniciar('c6600000-0000-0000-0000-00000000000c', 1) like 'ERRO:%');
select t_verdade('a dona do vizinho não conecta no salão dos outros',
  t_iniciar('e6600000-0000-0000-0000-00000000000e', 1) like 'ERRO:%');
select t_verdade('nem o suporte da plataforma: a conta que recebe é decisão do salão',
  t_iniciar('f6600000-0000-0000-0000-00000000000f', 1) like 'ERRO:%');
select t_verdade('sem quem pediu, nada', t_iniciar(null, 1) like 'ERRO:%');

create temporary table e1 as select t_iniciar('a6600000-0000-0000-0000-00000000000a', 1) as estado;
select t_igual('a dona começa: um state de 64 letras, aleatório', length((select estado from e1))::bigint, 64);
select t_verdade('quem administra também começa',
  length(t_iniciar('d6600000-0000-0000-0000-00000000000d', 1)) = 64);

select t_verdade('state que não existe não conecta nada',
  t_concluir('nao-existe', '123456789', 'APP_USR-x') like 'ERRO:%expirou%');
select t_verdade('resposta do Mercado Pago sem credencial é recusada',
  t_concluir((select estado from e1), '123456789', '') like 'ERRO:%credencial%');
select t_falso('e nada foi gravado', exists (select 1 from public.mp_contas));

create temporary table e2 as select t_iniciar('a6600000-0000-0000-0000-00000000000a', 1) as estado;
update public.mp_conexoes set criado_em = now() - interval '16 minutes' where estado = (select estado from e2);
select t_verdade('state de mais de 15 minutos expira',
  t_concluir((select estado from e2), '123456789', 'APP_USR-tok-1') like 'ERRO:%expirou%');

create temporary table e3 as select t_iniciar('d6600000-0000-0000-0000-00000000000d', 1) as estado;
update public.vinculos set status = 'bloqueado'
 where perfil_id = 'd6600000-0000-0000-0000-00000000000d' and salao_id = '66000000-1111-0000-0000-000000000001';
select t_verdade('quem saiu da gestão no meio do caminho não termina a conexão',
  t_concluir((select estado from e3), '123456789', 'APP_USR-tok-1') like 'ERRO:%Só o dono%');
update public.vinculos set status = 'ativo'
 where perfil_id = 'd6600000-0000-0000-0000-00000000000d' and salao_id = '66000000-1111-0000-0000-000000000001';

select t_texto('a volta certa conecta, e diz de qual salão',
  t_concluir((select estado from e1), '123456789', 'APP_USR-tok-1'), '66000000-1111-0000-0000-000000000001');
select t_verdade('o state é de uso único: a mesma volta de novo não conecta',
  t_concluir((select estado from e1), '999999999', 'APP_USR-outra') like 'ERRO:%expirou%');
select t_texto('a credencial fica guardada no banco',
  (select access_token from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'), 'APP_USR-tok-1');
select t_texto('com quem conectou',
  (select conectado_por::text from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'),
  'a6600000-0000-0000-0000-00000000000a');

-- Os outros dois salões da Ana também conectam (os testes de pagamento usam).
create temporary table e5 as select t_iniciar('a6600000-0000-0000-0000-00000000000a', 2) as estado;
select t_concluir((select estado from e5), '222222222', 'APP_USR-tok-2');
create temporary table e6 as select t_iniciar('a6600000-0000-0000-0000-00000000000a', 3) as estado;
select t_concluir((select estado from e6), '333333333', 'APP_USR-tok-3');

-- ===========================================================================
\echo ''
\echo '3. O painel vê o estado, nunca a credencial'
-- ===========================================================================
select t_texto('a dona vê: conectado',
  (t_ver('a6600000-0000-0000-0000-00000000000a', 1)::jsonb)->>'conectado', 'true');
select t_texto('com o final da conta', (t_ver('a6600000-0000-0000-0000-00000000000a', 1)::jsonb)->>'conta', '6789');
select t_falso('e sem a credencial em lugar nenhum da resposta',
  t_ver('a6600000-0000-0000-0000-00000000000a', 1) like '%APP_USR%'
  or t_ver('a6600000-0000-0000-0000-00000000000a', 1) like '%TG-refresh%');
select t_texto('quem administra também vê',
  (t_ver('d6600000-0000-0000-0000-00000000000d', 1)::jsonb)->>'conectado', 'true');
select t_verdade('a recepção não vê', t_ver('b6600000-0000-0000-0000-00000000000b', 1) like 'ERRO:%');
select t_verdade('quem atende não vê', t_ver('c6600000-0000-0000-0000-00000000000c', 1) like 'ERRO:%');
select t_verdade('o suporte não vê', t_ver('f6600000-0000-0000-0000-00000000000f', 1) like 'ERRO:%');
select t_texto('o vizinho, que não conectou, vê: não conectado',
  (t_ver('e6600000-0000-0000-0000-00000000000e', 4)::jsonb)->>'conectado', 'false');

-- ===========================================================================
\echo ''
\echo '4. O link sabe se o salão recebe por Pix automático'
-- ===========================================================================
select t_texto('o salão conectado: sim',
  t_como(null, $q$select public.pix_automatico('66000000-1111-0000-0000-000000000001')::text$q$), 'true');
select t_texto('o vizinho: não',
  t_como(null, $q$select public.pix_automatico('66000000-1111-0000-0000-000000000004')::text$q$), 'false');

-- ===========================================================================
\echo ''
\echo '5. Abrir o Pix do sinal'
-- ===========================================================================
create temporary table b1 as select * from marcar_p(1, 1, 'Bia Lima', '11911120001');
select t_texto('o horário com sinal nasce pendente (como sempre)', (ag((select id from b1))).status, 'pendente');
create temporary table ate1 as select (ag((select id from b1))).sinal_ate as antes;

create temporary table p1 as select t_abrir(array[(select token from b1)]) as r;
select t_verdade('abre um Pix', ((select r from p1)->>'id') is not null);
select t_texto('do valor do sinal que o banco calculou (10% de R$ 50)', (select r from p1)->>'valor', '5.00');
select t_texto('com a credencial do salão, para a borda gerar o Pix na conta dele',
  (select r from p1)->'conta'->>'access', 'APP_USR-tok-1');
select t_texto('o nome de quem paga, para o Pix', (select r from p1)->>'nome', 'Bia Lima');
select t_verdade('o Pix vence no prazo do sinal (falta mais de 30 minutos)',
  ((select r from p1)->>'expiraEm')::timestamptz = (select antes from ate1));
select t_verdade('e o horário fica reservado 2 minutos além do Pix (a folga do aviso)',
  (ag((select id from b1))).sinal_ate = (select antes from ate1) + interval '2 minutes');

create temporary table p1b as select t_abrir(array[(select token from b1)]) as r;
select t_texto('abrir de novo devolve o MESMO Pix', (select r from p1b)->>'id', (select r from p1)->>'id');
select t_verdade('e não estica o prazo outra vez',
  (ag((select id from b1))).sinal_ate = (select antes from ate1) + interval '2 minutes');
select t_igual('um Pix só para o horário',
  (select count(*) from public.sinal_pix where (select id from b1) = any(agendamentos)), 1);

create temporary table b2 as select * from marcar_p(3, 1, 'Caio Reis', '11911120002');
create temporary table p2 as select t_abrir(array[(select token from b2)]) as r;
select t_verdade('prazo de 30 minutos: o Pix vale 31 (o Mercado Pago pede no mínimo 30)',
  ((select r from p2)->>'expiraEm')::timestamptz between now() + interval '30 minutes 50 seconds'
                                                     and now() + interval '31 minutes 10 seconds');
select t_verdade('e o horário fica reservado até o Pix vencer, mais a folga',
  (ag((select id from b2))).sinal_ate = ((select r from p2)->>'expiraEm')::timestamptz + interval '2 minutes');

-- "Eu e mais alguém": dois horários, um Pix.
create temporary table b3 as select * from marcar_p(1, 3, 'Duda Melo', '11911120003');
create temporary table b4 as select * from marcar_p(1, 4, 'Duda Melo', '11911120003');
create temporary table p3 as select t_abrir(array[(select token from b3), (select token from b4)]) as r;
select t_texto('os dois sinais num Pix só', (select r from p3)->>'valor', '10.00');
select t_igual('um Pix para os dois horários',
  (select cardinality(agendamentos) from public.sinal_pix where id = ((select r from p3)->>'id')::uuid)::bigint, 2);
select t_texto('e "Como pagar o sinal" de um deles devolve o mesmo Pix',
  t_abrir(array[(select token from b4)])->>'id', (select r from p3)->>'id');

-- Sem conta, sem Pix.
create temporary table b5 as select * from marcar_p(4, 1, 'Eva Dias', '11911120005');
select t_texto('salão sem Mercado Pago: semConta (o link fica na chave e no comprovante)',
  t_abrir(array[(select token from b5)])->>'semConta', 'true');
select t_igual('e nenhum Pix é aberto',
  (select count(*) from public.sinal_pix where (select id from b5) = any(agendamentos)), 0);

-- Já pago pelo dono (comprovante pela chave): nada a pagar.
create temporary table b6 as select * from marcar_p(1, 6, 'Fê Souza', '11911120006');
update public.agendamentos set status = 'confirmado' where id = (select id from b6);
select t_texto('o dono já confirmou: não abre Pix, e diz que está pago',
  t_abrir(array[(select token from b6)])->>'pago', 'true');

-- Vencido e liberado.
create temporary table b7 as select * from marcar_p(1, 8, 'Gi Melo', '11911120007');
update public.agendamentos set sinal_ate = now() - interval '1 minute' where id = (select id from b7);
select public.liberar_sinais_vencidos();
select t_texto('o prazo passou e o horário foi liberado: não abre Pix, e diz que venceu',
  t_abrir(array[(select token from b7)])->>'vencido', 'true');

select t_verdade('segredo que não existe: nada',
  t_abrir(array['00000000-0000-0000-0000-000000000000'::uuid]) is null);
select t_verdade('mais de quatro de uma vez: nada',
  t_abrir(array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()]) is null);
select t_verdade('horários de salões diferentes não são pagos juntos',
  t_abrir(array[(select token from b1), (select token from b5)])->>'erro' like 'ERRO:%diferentes%');

-- ===========================================================================
\echo ''
\echo '6. Pagou'
-- ===========================================================================
select t_borda(format($q$select public.sinal_pix_anotar(%L, '90000001', '00020126pix-copia-e-cola', 'iVBORw0K')::text$q$,
                      (select r from p1)->>'id'));
select t_texto('o copia-e-cola fica guardado', (pix_de(((select r from p1)->>'id')::uuid)).copia_cola, '00020126pix-copia-e-cola');
select t_texto('e o número do pagamento no Mercado Pago', (pix_de(((select r from p1)->>'id')::uuid)).mp_pagamento_id, '90000001');
select t_borda(format($q$select public.sinal_pix_anotar(%L, '90000002', 'x', %L)::text$q$,
                      (select r from p2)->>'id', repeat('A', 60001)));
select t_verdade('QR grande demais não é guardado (o copia-e-cola basta)',
  (pix_de(((select r from p2)->>'id')::uuid)).qr is null);

select t_verdade('valor diferente do sinal é recusado',
  t_confirmar(((select r from p1)->>'id')::uuid, '90000001', 4.00) like 'ERRO:%não confere%');
select t_texto('e o horário continua esperando', (ag((select id from b1))).status, 'pendente');

select t_texto('o valor certo paga', t_confirmar(((select r from p1)->>'id')::uuid, '90000001', 5.00)::jsonb->>'pago', 'true');
select t_texto('o salão confirma sozinho: o horário se confirma', (ag((select id from b1))).status, 'confirmado');
select t_texto('com o sinal pago', (ag((select id from b1))).sinal_pago::text, '5.00');
select t_texto('e de onde veio', (ag((select id from b1))).sinal_ref, 'mercadopago:90000001');
select t_verdade('o Pix fica pago', (pix_de(((select r from p1)->>'id')::uuid)).pago_em is not null);
select t_texto('pagar de novo (o aviso e a tela juntos) não faz nada',
  t_confirmar(((select r from p1)->>'id')::uuid, '90000001', 5.00)::jsonb->>'pago', 'true');
select t_verdade('e a tela que abre de novo vê pago', t_abrir(array[(select token from b1)])->>'pagoEm' is not null);

select t_texto('os dois de "eu e mais alguém" num pagamento só',
  t_confirmar(((select r from p3)->>'id')::uuid, '90000003', 10.00)::jsonb->>'pago', 'true');
select t_verdade('os dois horários confirmados',
  (ag((select id from b3))).status = 'confirmado' and (ag((select id from b4))).status = 'confirmado');

-- O salão que confirma à mão continua decidindo.
create temporary table b8 as select * from marcar_p(2, 1, 'Helô Prado', '11911120008');
create temporary table p8 as select t_abrir(array[(select token from b8)]) as r;
select t_confirmar(((select r from p8)->>'id')::uuid, '90000008', 20.00);
select t_texto('salão que confirma à mão: o sinal fica pago', (ag((select id from b8))).sinal_pago::text, '20.00');
select t_texto('mas o horário espera o dono', (ag((select id from b8))).status, 'pendente');
update public.agendamentos set sinal_ate = now() - interval '1 minute' where id = (select id from b8);
select public.liberar_sinais_vencidos();
select t_texto('e não é liberado por prazo: o sinal está pago', (ag((select id from b8))).status, 'pendente');

-- A cliente marcada para confirmar, num salão que confirma sozinho.
create temporary table b9 as select * from marcar_p(1, 10, 'Ivo Ramos', '11911120009');
update public.clientes set exige_confirmacao = true
 where id = (ag((select id from b9))).cliente_id;
create temporary table p9 as select t_abrir(array[(select token from b9)]) as r;
select t_confirmar(((select r from p9)->>'id')::uuid, '90000009', 5.00);
select t_texto('a cliente marcada para confirmar: o sinal paga, o dono decide',
  (ag((select id from b9))).status || ' ' || (ag((select id from b9))).sinal_pago, 'pendente 5.00');

-- Desmarcou antes de pagar o Pix aberto.
create temporary table b10 as select * from marcar_p(1, 12, 'Juca Lima', '11911120010');
create temporary table p10 as select t_abrir(array[(select token from b10)]) as r;
update public.agendamentos set status = 'cancelado', cancelado_motivo = 'cancelado pela cliente'
 where id = (select id from b10);
select t_texto('pagou o Pix de um horário desmarcado: o Pix fica pago, marcado sem horário',
  t_confirmar(((select r from p10)->>'id')::uuid, '90000010', 5.00)::jsonb->>'semHorario', 'true');
select t_texto('e o horário continua desmarcado (nada volta sozinho)', (ag((select id from b10))).status, 'cancelado');

select t_igual('o painel lista os Pix recebidos',
  jsonb_array_length((t_ver('a6600000-0000-0000-0000-00000000000a', 1)::jsonb)->'recebidos')::bigint, 4);
select t_verdade('e mostra ao dono o que foi pago sem horário',
  exists (select 1 from jsonb_array_elements((t_ver('a6600000-0000-0000-0000-00000000000a', 1)::jsonb)->'recebidos') x
           where x->>'cliente' = 'Juca Lima' and x->>'semHorario' = 'true'));

-- ===========================================================================
\echo ''
\echo '7. A credencial renovada, e desconectar'
-- ===========================================================================
select t_borda($q$select public.mp_token_atualizar('66000000-1111-0000-0000-000000000001', 'APP_USR-novo', null,
                                                    now() + interval '180 days')::text$q$);
select t_texto('renovada: a credencial nova vale',
  (select access_token from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'), 'APP_USR-novo');
select t_texto('e o refresh_token antigo continua, quando o Mercado Pago não manda outro',
  (select refresh_token from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'), 'TG-refresh');
select t_borda($q$select public.mp_token_atualizar('66000000-1111-0000-0000-000000000001', '', null, null)::text$q$);
select t_texto('renovação vazia não apaga a credencial',
  (select access_token from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'), 'APP_USR-novo');

select t_verdade('a recepção não desconecta',
  t_como('b6600000-0000-0000-0000-00000000000b',
         $q$select public.mp_desconectar('66000000-1111-0000-0000-000000000001')::text$q$) like 'ERRO:%');
select t_verdade('o suporte não desconecta',
  t_como('f6600000-0000-0000-0000-00000000000f',
         $q$select public.mp_desconectar('66000000-1111-0000-0000-000000000001')::text$q$) like 'ERRO:%');
select t_como('a6600000-0000-0000-0000-00000000000a',
              $q$select public.mp_desconectar('66000000-1111-0000-0000-000000000001')::text$q$);
select t_falso('a dona desconecta: a credencial é apagada',
  exists (select 1 from public.mp_contas where salao_id = '66000000-1111-0000-0000-000000000001'));
select t_texto('e o link volta para a chave Pix',
  public.pix_automatico('66000000-1111-0000-0000-000000000001')::text, 'false');
select t_igual('os Pix recebidos continuam no histórico',
  jsonb_array_length((t_ver('a6600000-0000-0000-0000-00000000000a', 1)::jsonb)->'recebidos')::bigint, 4);
create temporary table b11 as select * from marcar_p(1, 14, 'Lia Rocha', '11911120011');
select t_texto('horário novo depois de desconectar: sem Pix automático',
  t_abrir(array[(select token from b11)])->>'semConta', 'true');
