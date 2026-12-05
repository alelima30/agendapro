-- ===========================================================================
-- AgendaPro — o suporte por chamado (64_chamados.sql)
--
-- O dono pediu o Suporte "que nem o PediHub": um chamado dentro do sistema,
-- no lugar do WhatsApp.
--   1. o salão abre (com a tela e o aparelho), e a conversa começa;
--   2. quem vê: a gestão vê todos; o resto da equipe, só os seus; outro
--      salão, quem não é da casa e a CLIENTE do link, nada;
--   3. a plataforma vê todos, lê, responde e fecha; o modo suporte não abre
--      chamado em nome do salão;
--   4. a resposta acende o sino de quem não leu, e toca no celular de quem abriu;
--   5. o salão responde de novo (reabre) e dá por resolvido;
--   6. os limites: textos, assunto e o freio de 10 chamados por dia.
-- ===========================================================================
\set ON_ERROR_STOP on
insert into auth.users (id) values ('a6400000-0000-0000-0000-00000000000a'),
  ('a6400000-0000-0000-0000-00000000000b'), ('a6400000-0000-0000-0000-00000000000c'),
  ('a6400000-0000-0000-0000-00000000000d'), ('a6400000-0000-0000-0000-00000000000e'),
  ('a6400000-0000-0000-0000-00000000000f');
insert into public.perfis (id, nome, telefone, super_admin) values
  ('a6400000-0000-0000-0000-00000000000a', 'Dona 64', '+5511964000001', false),
  ('a6400000-0000-0000-0000-00000000000b', 'Recepção 64', '+5511964000002', false),
  ('a6400000-0000-0000-0000-00000000000c', 'Profissional 64', '+5511964000003', false),
  ('a6400000-0000-0000-0000-00000000000d', 'Dono de Fora', '+5511964000004', false),
  ('a6400000-0000-0000-0000-00000000000e', 'Plataforma 64', '+5511964000005', true),
  ('a6400000-0000-0000-0000-00000000000f', 'Cliente 64', '+5511964000006', false)
on conflict (id) do update set nome = excluded.nome, telefone = excluded.telefone, super_admin = excluded.super_admin;
insert into public.saloes (id, slug, nome, status, fuso, cfg) values
  ('56400000-0000-0000-0000-00000000000a', 'salao-64', 'Salão do 64', 'ativo', 'America/Sao_Paulo', '{}'),
  ('56400000-0000-0000-0000-00000000000b', 'barbearia-64', 'Barbearia de Fora', 'ativo', 'America/Sao_Paulo', '{}');
insert into public.vinculos (perfil_id, salao_id, papel, status) values
  ('a6400000-0000-0000-0000-00000000000a', '56400000-0000-0000-0000-00000000000a', 'dono', 'ativo'),
  ('a6400000-0000-0000-0000-00000000000b', '56400000-0000-0000-0000-00000000000a', 'recepcao', 'ativo'),
  ('a6400000-0000-0000-0000-00000000000c', '56400000-0000-0000-0000-00000000000a', 'profissional', 'ativo'),
  ('a6400000-0000-0000-0000-00000000000d', '56400000-0000-0000-0000-00000000000b', 'dono', 'ativo'),
  -- A cliente que marca pelo link também tem vínculo com o salão.
  ('a6400000-0000-0000-0000-00000000000f', '56400000-0000-0000-0000-00000000000a', 'cliente', 'ativo');
-- A recepção ligou os avisos no celular.
insert into public.push_aparelhos (salao_id, perfil_id, endpoint, p256dh, auth, rotulo) values
  ('56400000-0000-0000-0000-00000000000a', 'a6400000-0000-0000-0000-00000000000b',
   'https://push.exemplo/recepcao64', repeat('k', 40), repeat('a', 16), 'Celular · Chrome');

grant usage on schema auth to anon, authenticated;
create or replace function t_como(p_quem uuid, p_sql text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_quem::text, ''), true);
  if p_quem is null then set local role anon; else set local role authenticated; end if;
  execute p_sql into r;
  reset role;
  return r;
end $$;
-- Quem, pela letra: a dona, b recepção, c profissional, d dono de fora,
-- e plataforma, f cliente do link.
create or replace function t_q(p text) returns uuid language sql as $$
  select ('a6400000-0000-0000-0000-00000000000' || p)::uuid $$;
create or replace function t_erro(p_quem text, p_sql text) returns text language plpgsql as $$
begin
  perform t_como(t_q(p_quem), p_sql);
  return null;
exception when others then
  return sqlerrm;
end $$;
create temp table t_ids (nome text primary key, id uuid);
grant all on t_ids to authenticated, anon;

\echo ''
\echo '1. O salão abre o chamado'
insert into t_ids select 'recepcao', (t_como(t_q('b'), $q$select public.abrir_chamado(
  '56400000-0000-0000-0000-00000000000a', '  O link não abre  ',
  'A cliente diz que o link de agendamento não abre.', 'Agenda', 'Celular Android · Chrome')$q$) ->> 'id')::uuid;
insert into t_ids select 'prof', (t_como(t_q('c'), $q$select public.abrir_chamado(
  '56400000-0000-0000-0000-00000000000a', 'Comissão errada', 'A comissão do mês não bate.', 'Comissões', null)$q$) ->> 'id')::uuid;
select t_verdade('a recepção abriu o chamado dela', (select id from t_ids where nome = 'recepcao') is not null);
select t_texto('o assunto fica sem os espaços das pontas',
  (select assunto from public.chamados where id = (select id from t_ids where nome = 'recepcao')), 'O link não abre');
select t_texto('e guarda a tela e o aparelho',
  (select tela || ' | ' || aparelho from public.chamados where id = (select id from t_ids where nome = 'recepcao')),
  'Agenda | Celular Android · Chrome');
select t_texto('começa esperando o suporte',
  (select status from public.chamados where id = (select id from t_ids where nome = 'recepcao')), 'aberto');
select t_texto('a primeira mensagem é do salão, com o nome de quem escreveu',
  (select de || ' · ' || autor_nome || ' · ' || texto from public.chamado_mensagens
    where chamado_id = (select id from t_ids where nome = 'recepcao')),
  'salao · Recepção 64 · A cliente diz que o link de agendamento não abre.');
select t_verdade('cada chamado ganha um número',
  (select count(distinct numero) from public.chamados where salao_id = '56400000-0000-0000-0000-00000000000a') = 2);

\echo ''
\echo '2. Quem vê o quê'
select t_igual('a dona vê os 2 chamados da casa',
  jsonb_array_length(t_como(t_q('a'), $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$)), 2);
select t_igual('a recepção vê só o dela',
  jsonb_array_length(t_como(t_q('b'), $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$)), 1);
select t_texto('e é o do link',
  t_como(t_q('b'), $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$) -> 0 ->> 'assunto',
  'O link não abre');
select t_texto('a profissional não abre o chamado da recepção',
  t_erro('c', format('select public.ver_chamado(%L)', (select id from t_ids where nome = 'recepcao'))),
  'Este chamado não é seu, ou não existe mais.');
select t_texto('o dono de outro salão não lista os chamados desta casa',
  t_erro('d', $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$),
  'Só a equipe do salão vê os chamados dele.');
select t_texto('nem abre um deles',
  t_erro('d', format('select public.ver_chamado(%L)', (select id from t_ids where nome = 'recepcao'))),
  'Este chamado não é seu, ou não existe mais.');
select t_texto('nem escreve nele',
  t_erro('d', format('select public.responder_chamado(%L, %L)', (select id from t_ids where nome = 'recepcao'), 'oi')),
  'Este chamado não é seu, ou não existe mais.');
select t_texto('nem abre chamado em nome desta casa',
  t_erro('d', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'Teste', 'Teste de fora')$q$),
  'Só a equipe do salão abre chamado. No modo suporte, responda pelo painel da plataforma.');
select t_texto('a cliente do link (vínculo de cliente) não abre chamado em nome do salão',
  t_erro('f', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'Teste', 'Pela cliente')$q$),
  'Só a equipe do salão abre chamado. No modo suporte, responda pelo painel da plataforma.');
select t_texto('nem lista os chamados do salão',
  t_erro('f', $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$),
  'Só a equipe do salão vê os chamados dele.');
select t_texto('nem escreve num deles',
  t_erro('f', format('select public.responder_chamado(%L, %L)', (select id from t_ids where nome = 'recepcao'), 'oi')),
  'Este chamado não é seu, ou não existe mais.');
select t_igual('e o sino dela não conta chamado nenhum',
  (t_como(t_q('f'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 0);
select t_verdade('sem login, nada', recusado($q$select t_como(null,
  'select public.chamados_do_salao(''56400000-0000-0000-0000-00000000000a'')')$q$));
select t_verdade('as tabelas não se leem direto', recusado($q$select t_como(t_q('a'),
  'select to_jsonb(count(*)) from public.chamados')$q$));
select t_verdade('nem as mensagens', recusado($q$select t_como(t_q('a'),
  'select to_jsonb(count(*)) from public.chamado_mensagens')$q$));
select t_texto('quem não é da plataforma não lista os chamados de todos',
  t_erro('a', 'select public.chamados_plataforma()'), 'Só a plataforma vê os chamados de suporte.');
select t_texto('nem responde como suporte',
  t_erro('a', format('select public.responder_chamado_plataforma(%L, %L)', (select id from t_ids where nome = 'recepcao'), 'oi')),
  'Só a plataforma responde os chamados.');

\echo ''
\echo '3. A plataforma lê, responde e fecha'
-- Contados só os deste salão: no banco da bancada há chamados de outras voltas.
select t_igual('a plataforma vê os 2 chamados',
  (select count(*) from jsonb_array_elements(t_como(t_q('e'), 'select public.chamados_plataforma()')) x
    where x ->> 'salaoId' = '56400000-0000-0000-0000-00000000000a'), 2);
select t_verdade('com o salão e a mensagem nova marcada',
  (select bool_and((x ->> 'novo')::boolean and x ->> 'salao' = 'Salão do 64')
     from jsonb_array_elements(t_como(t_q('e'), 'select public.chamados_plataforma()')) x
    where x ->> 'salaoId' = '56400000-0000-0000-0000-00000000000a'));
select t_texto('o modo suporte não abre chamado em nome do salão',
  t_erro('e', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'Teste', 'Pela plataforma')$q$),
  'Só a equipe do salão abre chamado. No modo suporte, responda pelo painel da plataforma.');
select t_igual('ao abrir, a conversa vem inteira',
  jsonb_array_length(t_como(t_q('e'), format('select public.ver_chamado_plataforma(%L)',
    (select id from t_ids where nome = 'recepcao'))) -> 'mensagens'), 1);
select t_falso('e deixa de ser novidade para o suporte',
  (select (x ->> 'novo')::boolean from jsonb_array_elements(t_como(t_q('e'), 'select public.chamados_plataforma()')) x
    where (x ->> 'id')::uuid = (select id from t_ids where nome = 'recepcao')));
select t_texto('o suporte responde',
  t_como(t_q('e'), format('select public.responder_chamado_plataforma(%L, %L)',
    (select id from t_ids where nome = 'recepcao'), 'Peça para a cliente abrir o link no navegador do celular.')) ->> 'status',
  'respondido');
select t_texto('a resposta sai como "Suporte AgendaPro"',
  (select autor_nome from public.chamado_mensagens
    where chamado_id = (select id from t_ids where nome = 'recepcao') and de = 'suporte'), 'Suporte AgendaPro');
select t_igual('e toca no celular de quem abriu (a recepção ligou os avisos)',
  (select count(*) from public.push_fila where salao_id = '56400000-0000-0000-0000-00000000000a'
      and titulo = 'O suporte respondeu' and corpo like 'Chamado #%: O link não abre'
      and url = './app.html#suporte'), 1);

\echo ''
\echo '4. O sino de quem não leu'
select t_igual('o sino da recepção acende com a resposta',
  (t_como(t_q('b'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 1);
select t_igual('o da dona também (ela vê todos os chamados)',
  (t_como(t_q('a'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 1);
select t_igual('o da profissional não (o chamado não é dela)',
  (t_como(t_q('c'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 0);
select t_igual('o de quem é de fora, zero, sem erro',
  (t_como(t_q('d'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 0);
select t_verdade('na lista da recepção, o chamado vem com "resposta nova"',
  (t_como(t_q('b'), $q$select public.chamados_do_salao('56400000-0000-0000-0000-00000000000a')$q$) -> 0 ->> 'novo')::boolean);
select t_igual('a recepção abre e lê as 2 mensagens',
  jsonb_array_length(t_como(t_q('b'), format('select public.ver_chamado(%L)',
    (select id from t_ids where nome = 'recepcao'))) -> 'mensagens'), 2);
select t_igual('e o sino dela apaga',
  (t_como(t_q('b'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 0);
select t_igual('o da dona continua aceso até ela ler',
  (t_como(t_q('a'), $q$select to_jsonb(public.chamados_no_sino('56400000-0000-0000-0000-00000000000a'))$q$))::int, 1);

\echo ''
\echo '5. O salão responde, reabre e dá por resolvido'
select t_texto('a recepção escreve de novo: volta a esperar o suporte',
  t_como(t_q('b'), format('select public.responder_chamado(%L, %L)',
    (select id from t_ids where nome = 'recepcao'), 'Ainda não abriu.')) ->> 'status', 'aberto');
select t_verdade('e a plataforma vê a mensagem nova',
  (select (x ->> 'novo')::boolean from jsonb_array_elements(t_como(t_q('e'), 'select public.chamados_plataforma()')) x
    where (x ->> 'id')::uuid = (select id from t_ids where nome = 'recepcao')));
select t_texto('o suporte responde e já fecha',
  t_como(t_q('e'), format('select public.responder_chamado_plataforma(%L, %L, true)',
    (select id from t_ids where nome = 'recepcao'), 'Resolvido pelo modo suporte.')) ->> 'status', 'fechado');
select t_texto('o salão escreve num fechado: reabre',
  t_como(t_q('b'), format('select public.responder_chamado(%L, %L)',
    (select id from t_ids where nome = 'recepcao'), 'Voltou a falhar.')) ->> 'status', 'aberto');
select t_verdade('e o fechado_em é limpo',
  (select fechado_em is null from public.chamados where id = (select id from t_ids where nome = 'recepcao')));
select t_texto('a recepção dá por resolvido',
  t_como(t_q('b'), format('select public.fechar_chamado(%L)', (select id from t_ids where nome = 'recepcao'))) ->> 'status',
  'fechado');
select t_texto('a dona fecha o da profissional (a gestão pode)',
  t_como(t_q('a'), format('select public.fechar_chamado(%L)', (select id from t_ids where nome = 'prof'))) ->> 'status',
  'fechado');
select t_texto('a plataforma fecha um chamado sem responder',
  t_como(t_q('e'), format('select public.fechar_chamado_plataforma(%L)', (select id from t_ids where nome = 'prof'))) ->> 'status',
  'fechado');
select t_igual('a conversa da recepção tem as 5 mensagens, na ordem',
  (select count(*) from public.chamado_mensagens where chamado_id = (select id from t_ids where nome = 'recepcao')), 5);

\echo ''
\echo '6. Os limites'
select t_texto('assunto curto demais',
  t_erro('a', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'oi', 'Um texto qualquer')$q$),
  'Escreva o assunto em poucas palavras (de 3 a 120 letras).');
select t_texto('sem contar o que aconteceu',
  t_erro('a', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'Dúvida', '  ')$q$),
  'Conte o que aconteceu (até 4.000 letras).');
select t_texto('texto grande demais',
  t_erro('a', format('select public.abrir_chamado(%L, %L, %L)', '56400000-0000-0000-0000-00000000000a', 'Dúvida', repeat('x', 4001))),
  'Conte o que aconteceu (até 4.000 letras).');
select t_texto('resposta vazia',
  t_erro('b', format('select public.responder_chamado(%L, %L)', (select id from t_ids where nome = 'recepcao'), '   ')),
  'Escreva a mensagem (até 4.000 letras).');
insert into t_ids select 'tela', (t_como(t_q('a'), format('select public.abrir_chamado(%L, %L, %L, %L)',
  '56400000-0000-0000-0000-00000000000a', 'Tela longa', 'Teste da tela', repeat('t', 300))) ->> 'id')::uuid;
select t_texto('a tela gigante é cortada, não recusada',
  (select length(tela)::text from public.chamados where id = (select id from t_ids where nome = 'tela')), '80');
do $$ begin
  for i in 1..7 loop
    perform t_como('a6400000-0000-0000-0000-00000000000a'::uuid, format('select public.abrir_chamado(%L, %L, %L)',
      '56400000-0000-0000-0000-00000000000a', 'Chamado ' || i, 'Teste do freio'));
  end loop;
end $$;
select t_texto('o 11º chamado do dia é freado',
  t_erro('a', $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000a', 'Mais um', 'Teste do freio')$q$),
  'Muitos chamados abertos hoje. Escreva no chamado que já está aberto.');
select t_verdade('o outro salão não é afetado pelo freio deste',
  (t_como(t_q('d'), $q$select public.abrir_chamado('56400000-0000-0000-0000-00000000000b', 'Dúvida', 'Do outro')$q$) ->> 'ok')::boolean);
