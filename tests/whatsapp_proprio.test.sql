-- ===========================================================================
-- AgendaPro — o WhatsApp do próprio salão (65_whatsapp_proprio.sql)
--
--   1. a chave não sai: a tabela é fechada e as funções da borda são só do
--      service_role;
--   2. quem vê o estado no painel: o dono e quem administra, mais ninguém;
--   3. gravar a conexão: só a gestão, com conta, número e chave; um número
--      manda por um salão só; conectar de novo recomeça os modelos;
--   4. o estado nunca traz a chave;
--   5. os modelos: com algum aprovado, ativo; sem nenhum, aguardando; erro da
--      Meta, erro (sem apagar a lista);
--   6. o worker: só salão ativo e com modelo entra; modelo recusado sai da
--      lista; conexão caída para tudo;
--   7. a borda: o que ela lê (com a chave) só para a gestão; a pizzaria sabe
--      que é restaurante;
--   8. desconectar: só a gestão;
--   9. a franquia: o que saiu pelo número do salão não conta.
-- ===========================================================================
\set ON_ERROR_STOP on

insert into auth.users (id) values
  ('a6500000-0000-0000-0000-00000000000a'),  -- Ana  — dona do Salão Próprio
  ('b6500000-0000-0000-0000-00000000000b'),  -- Rita — recepção
  ('d6500000-0000-0000-0000-00000000000d'),  -- Gil  — administra
  ('c6500000-0000-0000-0000-00000000000c'),  -- Ju   — profissional
  ('e6500000-0000-0000-0000-00000000000e'),  -- Eva  — dona do salão vizinho
  ('f6500000-0000-0000-0000-00000000000f');  -- Lia  — dona da pizzaria
insert into public.perfis (id, nome, telefone) values
  ('a6500000-0000-0000-0000-00000000000a', 'Ana',  '+5511965000001'),
  ('b6500000-0000-0000-0000-00000000000b', 'Rita', '+5511965000002'),
  ('d6500000-0000-0000-0000-00000000000d', 'Gil',  '+5511965000003'),
  ('c6500000-0000-0000-0000-00000000000c', 'Ju',   '+5511965000004'),
  ('e6500000-0000-0000-0000-00000000000e', 'Eva',  '+5511965000005'),
  ('f6500000-0000-0000-0000-00000000000f', 'Lia',  '+5511965000006')
on conflict (id) do update set nome = excluded.nome;

insert into public.saloes (id, slug, nome, status, fuso, cfg, tipo) values
  ('65000000-0000-0000-0000-00000000000a', 'proprio-a', 'Salão Próprio',  'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('65000000-0000-0000-0000-00000000000b', 'proprio-b', 'Salão Vizinho',  'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('65000000-0000-0000-0000-00000000000c', 'proprio-c', 'Pizzaria da Lia', 'ativo', 'America/Sao_Paulo', '{}', 'restaurante');
insert into public.assinaturas (salao_id, plano, status) values
  ('65000000-0000-0000-0000-00000000000a', 'time', 'ativa'),
  ('65000000-0000-0000-0000-00000000000b', 'time', 'ativa'),
  ('65000000-0000-0000-0000-00000000000c', 'time', 'ativa');
insert into public.vinculos (perfil_id, salao_id, papel) values
  ('a6500000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-00000000000a', 'dono'),
  ('b6500000-0000-0000-0000-00000000000b', '65000000-0000-0000-0000-00000000000a', 'recepcao'),
  ('d6500000-0000-0000-0000-00000000000d', '65000000-0000-0000-0000-00000000000a', 'admin'),
  ('c6500000-0000-0000-0000-00000000000c', '65000000-0000-0000-0000-00000000000a', 'profissional'),
  ('e6500000-0000-0000-0000-00000000000e', '65000000-0000-0000-0000-00000000000b', 'dono'),
  ('f6500000-0000-0000-0000-00000000000f', '65000000-0000-0000-0000-00000000000c', 'dono');
grant usage on schema auth to anon, authenticated;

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

-- O painel perguntando o estado, como a pessoa.
create or replace function t_ver(p_quem uuid, p_salao uuid) returns text
language sql as $$
  select t_como(p_quem, format($q$select public.whatsapp_proprio_ver('%s')::text$q$, p_salao))
$$;

-- A borda gravando, como ela grava (service_role, com o uuid de quem pediu).
create or replace function t_gravar(p_salao uuid, p_quem uuid, p_waba text, p_tel text,
                                    p_token text, p_pin text default null) returns text
language plpgsql as $$
declare r text;
begin
  begin
    r := public.whatsapp_conexao_gravar(p_salao, p_quem, p_waba, p_tel,
           '+55 11 3' || right(btrim(coalesce(p_tel, '')), 3) || '-0000', 'Salão de Teste', p_token, p_pin)::text;
  exception when others then
    return 'ERRO: ' || sqlerrm;
  end;
  return r;
end $$;

create or replace function t_conexao(p_salao uuid) returns public.whatsapp_conexoes
language sql as $$ select * from public.whatsapp_conexoes where salao_id = p_salao $$;

-- ===========================================================================
\echo ''
\echo '1. A chave não sai'
-- ===========================================================================
do $$
declare f text;
begin
  perform t_verdade('a tabela das conexões não abre para quem tem login',
    not has_table_privilege('authenticated', 'public.whatsapp_conexoes', 'select'));
  perform t_verdade('nem para visitante',
    not has_table_privilege('anon', 'public.whatsapp_conexoes', 'select'));
  perform t_verdade('ninguém de fora grava nela',
    not has_table_privilege('authenticated', 'public.whatsapp_conexoes', 'insert')
    and not has_table_privilege('authenticated', 'public.whatsapp_conexoes', 'update')
    and not has_table_privilege('authenticated', 'public.whatsapp_conexoes', 'delete'));
  perform t_verdade('e a tabela tem RLS ligado',
    (select relrowsecurity from pg_class where oid = 'public.whatsapp_conexoes'::regclass));

  foreach f in array array[
    'public.whatsapp_conexao_da_borda(uuid,uuid)',
    'public.whatsapp_conexao_gravar(uuid,uuid,text,text,text,text,text,text)',
    'public.whatsapp_modelos_gravar(uuid,text[],text,text)',
    'public.whatsapp_conexao_apagar(uuid,uuid)',
    'public.whatsapp_remetentes()',
    'public.whatsapp_modelo_fora(uuid,text)',
    'public.whatsapp_conexao_erro(uuid,text,text)',
    'public.notificacao_pelo_salao(uuid,text)',
    'public.whatsapp_proprio_estado(uuid)',
    'public.whatsapp_proprio_pode(uuid,uuid)'] loop
    perform t_verdade(f || ' não roda para quem tem login',
      not has_function_privilege('authenticated', f, 'execute'));
    perform t_verdade(f || ' nem para visitante',
      not has_function_privilege('anon', f, 'execute'));
  end loop;

  perform t_verdade('o painel pergunta o estado (quem tem login)',
    has_function_privilege('authenticated', 'public.whatsapp_proprio_ver(uuid)', 'execute'));
  perform t_verdade('visitante não pergunta',
    not has_function_privilege('anon', 'public.whatsapp_proprio_ver(uuid)', 'execute'));
  perform t_verdade('a franquia continua fechada para o navegador',
    not has_function_privilege('authenticated', 'public.mensagens_no_mes(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.crediario_mensagens_no_mes(uuid)', 'execute'));

  perform t_verdade('ler a tabela pela API, com login, é recusado',
    t_como('a6500000-0000-0000-0000-00000000000a',
      'select count(*)::text from public.whatsapp_conexoes') like 'ERRO: permission denied%');
  perform t_verdade('chamar a função do worker pela API é recusado',
    t_como('a6500000-0000-0000-0000-00000000000a',
      'select count(*)::text from public.whatsapp_remetentes()') like 'ERRO: permission denied%');
end $$;

-- ===========================================================================
\echo ''
\echo '2. Quem vê o estado no painel'
-- ===========================================================================
do $$
declare e text;
begin
  perform t_texto('a dona, sem nada conectado, vê "não conectado"',
    t_ver('a6500000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-00000000000a'),
    '{"conectado": false}');
  perform t_texto('quem administra também vê',
    t_ver('d6500000-0000-0000-0000-00000000000d', '65000000-0000-0000-0000-00000000000a'),
    '{"conectado": false}');
  e := t_ver('b6500000-0000-0000-0000-00000000000b', '65000000-0000-0000-0000-00000000000a');
  perform t_verdade('a recepção não vê — ' || e, e like 'ERRO: Só o dono ou quem administra%');
  e := t_ver('c6500000-0000-0000-0000-00000000000c', '65000000-0000-0000-0000-00000000000a');
  perform t_verdade('a profissional não vê', e like 'ERRO: Só o dono ou quem administra%');
  e := t_ver('e6500000-0000-0000-0000-00000000000e', '65000000-0000-0000-0000-00000000000a');
  perform t_verdade('a dona do salão vizinho não vê o deste', e like 'ERRO: Só o dono ou quem administra%');
  e := t_ver(null, '65000000-0000-0000-0000-00000000000a');
  perform t_verdade('visitante nem chama', e like 'ERRO: permission denied%');
end $$;

-- ===========================================================================
\echo ''
\echo '3. Gravar a conexão'
-- ===========================================================================
do $$
declare e text; c public.whatsapp_conexoes;
begin
  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'b6500000-0000-0000-0000-00000000000b',
                'waba-a', '1001', 'chave-secreta-a');
  perform t_verdade('a recepção não conecta — ' || e, e like 'ERRO: Só o dono ou quem administra%');
  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'e6500000-0000-0000-0000-00000000000e',
                'waba-a', '1001', 'chave-secreta-a');
  perform t_verdade('a dona do vizinho não conecta este', e like 'ERRO: Só o dono ou quem administra%');
  e := t_gravar('65000000-0000-0000-0000-00000000000a', null, 'waba-a', '1001', 'chave-secreta-a');
  perform t_verdade('sem saber quem pediu, não conecta', e like 'ERRO: Só o dono ou quem administra%');
  perform t_igual('e nada foi gravado', (select count(*) from public.whatsapp_conexoes), 0);

  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'a6500000-0000-0000-0000-00000000000a',
                'waba-a', '1001', '   ');
  perform t_verdade('sem a chave da Meta, não grava', e like 'ERRO: Faltou a conta, o número ou a chave%');
  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'a6500000-0000-0000-0000-00000000000a',
                '', '1001', 'chave-secreta-a');
  perform t_verdade('sem a conta, não grava', e like 'ERRO: Faltou a conta, o número ou a chave%');
  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'a6500000-0000-0000-0000-00000000000a',
                'waba-a', null, 'chave-secreta-a');
  perform t_verdade('sem o número, não grava', e like 'ERRO: Faltou a conta, o número ou a chave%');

  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'a6500000-0000-0000-0000-00000000000a',
                ' waba-a ', ' 1001 ', 'chave-secreta-a');
  perform t_texto('a dona conecta: fica aguardando os modelos', e::jsonb->>'estado', 'aguardando');
  perform t_texto('com o número para a tela', e::jsonb->>'numero', '+55 11 3001-0000');
  perform t_texto('e nenhum modelo valendo ainda', e::jsonb->>'modelos', '0');
  c := t_conexao('65000000-0000-0000-0000-00000000000a');
  perform t_texto('a conta e o número são gravados sem espaço', c.waba_id || '/' || c.phone_number_id, 'waba-a/1001');
  perform t_texto('quem conectou fica registrado', c.conectado_por::text, 'a6500000-0000-0000-0000-00000000000a');
  perform t_verdade('sem PIN, porque o número continua no celular (coexistência)', c.pin is null);

  e := t_gravar('65000000-0000-0000-0000-00000000000b', 'e6500000-0000-0000-0000-00000000000e',
                'waba-b', '1001', 'chave-secreta-b');
  perform t_verdade('o mesmo número não conecta em outro salão — ' || e,
    e like 'ERRO: Este número já está conectado a outro salão%');
  perform t_texto('e o salão de origem continua com ele',
    (t_conexao('65000000-0000-0000-0000-00000000000a')).phone_number_id, '1001');

  -- Já com modelos valendo, conectar de novo (outro número) recomeça a conta.
  update public.whatsapp_conexoes set modelos = '{agendapro_lembrete}', estado = 'ativo'
   where salao_id = '65000000-0000-0000-0000-00000000000a';
  e := t_gravar('65000000-0000-0000-0000-00000000000a', 'd6500000-0000-0000-0000-00000000000d',
                'waba-a2', '1002', 'chave-secreta-a2', '123456');
  c := t_conexao('65000000-0000-0000-0000-00000000000a');
  perform t_texto('quem administra também conecta, e conectar de novo troca o número',
    c.phone_number_id, '1002');
  perform t_texto('e recomeça os modelos (até verificar, sai tudo pelo AgendaPro)',
    c.estado || '/' || cardinality(c.modelos), 'aguardando/0');
  perform t_texto('número novo registrado pela borda guarda o PIN', c.pin, '123456');
  perform t_igual('continua uma conexão só por salão',
    (select count(*) from public.whatsapp_conexoes where salao_id = '65000000-0000-0000-0000-00000000000a'), 1);

  e := t_gravar('65000000-0000-0000-0000-00000000000b', 'e6500000-0000-0000-0000-00000000000e',
                'waba-b', '1001', 'chave-secreta-b');
  perform t_texto('o número que ficou livre pode ir para o vizinho', e::jsonb->>'estado', 'aguardando');
end $$;

-- ===========================================================================
\echo ''
\echo '4. O estado nunca traz a chave'
-- ===========================================================================
do $$
declare e text;
begin
  e := t_ver('a6500000-0000-0000-0000-00000000000a', '65000000-0000-0000-0000-00000000000a');
  perform t_texto('a dona vê conectado', e::jsonb->>'conectado', 'true');
  perform t_verdade('sem a chave — ' || e, position('chave-secreta' in e) = 0);
  perform t_verdade('sem campo de chave', not (e::jsonb ? 'token'));
  perform t_verdade('sem a conta da Meta', not (e::jsonb ? 'waba_id') and position('waba-a2' in e) = 0);
  perform t_verdade('sem o PIN', not (e::jsonb ? 'pin') and position('123456' in e) = 0);
  perform t_verdade('com o número e o nome que a cliente vê',
    e::jsonb->>'numero' = '+55 11 3002-0000' and e::jsonb->>'nome' = 'Salão de Teste');
  e := public.whatsapp_proprio_estado('65000000-0000-0000-0000-00000000000a')::text;
  perform t_verdade('nem a função que a borda devolve à tela traz a chave', position('chave-secreta' in e) = 0);
end $$;

-- ===========================================================================
\echo ''
\echo '5. Os modelos'
-- ===========================================================================
do $$
declare e text; c public.whatsapp_conexoes;
begin
  e := public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000a',
         array['agendapro_confirmacao', 'agendapro_lembrete'])::text;
  perform t_texto('com modelos aprovados, a conexão fica ativa', e::jsonb->>'estado', 'ativo');
  perform t_texto('e conta quantos valem', e::jsonb->>'modelos', '2');
  c := t_conexao('65000000-0000-0000-0000-00000000000a');
  perform t_verdade('e marca a hora da verificação', c.verificado_em is not null);

  e := public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000b', array[]::text[])::text;
  perform t_texto('sem nenhum aprovado ainda, aguarda', e::jsonb->>'estado', 'aguardando');
  e := public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000b', null)::text;
  perform t_texto('lista vazia (nula) também aguarda', e::jsonb->>'estado', 'aguardando');

  e := public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000a',
         array['agendapro_remarcado'], '190', 'A chave venceu.')::text;
  c := t_conexao('65000000-0000-0000-0000-00000000000a');
  perform t_texto('a Meta recusou a chave: erro, com o código', c.estado || '/' || c.erro_codigo, 'erro/190');
  perform t_texto('a lista de antes não é trocada pela do erro',
    array_to_string(c.modelos, ','), 'agendapro_confirmacao,agendapro_lembrete');
  perform t_texto('e a tela recebe o motivo', e::jsonb->>'erro', 'A chave venceu.');

  e := public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000a',
         array['agendapro_confirmacao', 'agendapro_lembrete'])::text;
  c := t_conexao('65000000-0000-0000-0000-00000000000a');
  perform t_texto('verificar de novo, sem erro, limpa o erro',
    c.estado || '/' || coalesce(c.erro_codigo, '-') || '/' || coalesce(c.erro, '-'), 'ativo/-/-');
end $$;

-- ===========================================================================
\echo ''
\echo '6. O que o worker lê'
-- ===========================================================================
do $$
begin
  perform t_igual('só o salão ativo e com modelo manda pelo próprio número',
    (select count(*) from public.whatsapp_remetentes()), 1);
  perform t_texto('é o Salão Próprio, com o número e a chave dele',
    (select r.salao_id || '/' || r.phone_number_id || '/' || r.token from public.whatsapp_remetentes() r),
    '65000000-0000-0000-0000-00000000000a/1002/chave-secreta-a2');

  perform public.whatsapp_modelo_fora('65000000-0000-0000-0000-00000000000a', 'agendapro_lembrete');
  perform t_texto('o modelo que a Meta recusou sai da lista; o outro fica',
    (select array_to_string(modelos, ',') || '/' || estado from public.whatsapp_conexoes
      where salao_id = '65000000-0000-0000-0000-00000000000a'), 'agendapro_confirmacao/ativo');
  perform public.whatsapp_modelo_fora('65000000-0000-0000-0000-00000000000a', 'agendapro_confirmacao');
  perform t_texto('sem nenhum modelo, volta a aguardar (tudo pelo AgendaPro)',
    (select cardinality(modelos) || '/' || estado from public.whatsapp_conexoes
      where salao_id = '65000000-0000-0000-0000-00000000000a'), '0/aguardando');
  perform t_igual('e sai da lista do worker', (select count(*) from public.whatsapp_remetentes()), 0);

  perform public.whatsapp_modelos_gravar('65000000-0000-0000-0000-00000000000a', array['agendapro_confirmacao']);
  perform public.whatsapp_conexao_erro('65000000-0000-0000-0000-00000000000a', '131042', '');
  perform t_texto('a conexão caiu (cartão recusado): erro, com o código e um motivo',
    (select estado || '/' || erro_codigo || '/' || erro from public.whatsapp_conexoes
      where salao_id = '65000000-0000-0000-0000-00000000000a'),
    'erro/131042/A Meta recusou o envio pelo número do salão.');
  perform t_igual('conexão caída não manda nada pelo salão', (select count(*) from public.whatsapp_remetentes()), 0);
  perform public.whatsapp_modelo_fora('65000000-0000-0000-0000-00000000000a', 'agendapro_confirmacao');
  perform t_texto('modelo recusado com a conexão em erro não "conserta" o estado',
    (select estado from public.whatsapp_conexoes where salao_id = '65000000-0000-0000-0000-00000000000a'), 'erro');
end $$;

-- ===========================================================================
\echo ''
\echo '7. O que a borda lê'
-- ===========================================================================
do $$
declare e text;
begin
  e := public.whatsapp_conexao_da_borda('65000000-0000-0000-0000-00000000000a',
         'a6500000-0000-0000-0000-00000000000a')::text;
  perform t_texto('para a dona, a borda recebe a chave (para verificar e desconectar)',
    e::jsonb#>>'{conexao,token}', 'chave-secreta-a2');
  perform t_texto('e a conta na Meta', e::jsonb#>>'{conexao,waba_id}', 'waba-a2');
  perform t_texto('salão não é restaurante', e::jsonb->>'restaurante', 'false');

  begin
    perform public.whatsapp_conexao_da_borda('65000000-0000-0000-0000-00000000000a',
              'b6500000-0000-0000-0000-00000000000b');
    perform t_verdade('a recepção não faz a borda ler a chave', false);
  exception when insufficient_privilege then
    perform t_verdade('a recepção não faz a borda ler a chave', true);
  end;
  begin
    perform public.whatsapp_conexao_da_borda('65000000-0000-0000-0000-00000000000a', null);
    perform t_verdade('sem saber quem pediu, também não', false);
  exception when insufficient_privilege then
    perform t_verdade('sem saber quem pediu, também não', true);
  end;

  e := public.whatsapp_conexao_da_borda('65000000-0000-0000-0000-00000000000c',
         'f6500000-0000-0000-0000-00000000000f')::text;
  perform t_texto('a pizzaria sabe que é restaurante (para criar os modelos de pedido)',
    e::jsonb->>'restaurante', 'true');
  perform t_verdade('e, sem conexão, a borda recebe nula', (e::jsonb->'conexao') = 'null'::jsonb);
end $$;

-- ===========================================================================
\echo ''
\echo '8. Desconectar'
-- ===========================================================================
do $$
declare e text;
begin
  begin
    perform public.whatsapp_conexao_apagar('65000000-0000-0000-0000-00000000000a',
              'c6500000-0000-0000-0000-00000000000c');
    perform t_verdade('a profissional não desconecta', false);
  exception when insufficient_privilege then
    perform t_verdade('a profissional não desconecta', true);
  end;
  perform t_igual('e a conexão continua lá',
    (select count(*) from public.whatsapp_conexoes where salao_id = '65000000-0000-0000-0000-00000000000a'), 1);

  e := public.whatsapp_conexao_apagar('65000000-0000-0000-0000-00000000000a',
         'd6500000-0000-0000-0000-00000000000d')::text;
  perform t_texto('quem administra desconecta', e, '{"conectado": false}');
  perform t_igual('e a chave vai embora junto',
    (select count(*) from public.whatsapp_conexoes where salao_id = '65000000-0000-0000-0000-00000000000a'), 0);
  perform t_igual('o vizinho não é afetado',
    (select count(*) from public.whatsapp_conexoes where salao_id = '65000000-0000-0000-0000-00000000000b'), 1);
end $$;

-- ===========================================================================
\echo ''
\echo '9. A franquia não conta o que saiu pelo número do salão'
-- ===========================================================================
insert into public.notificacoes (id, salao_id, tipo, destino, quando, corpo, chave, status, enviado_em) values
  ('65900000-0000-0000-0000-000000000001', '65000000-0000-0000-0000-00000000000b', 'lembrete',
   '11965001001', now(), 'x', 'proprio:1', 'enviado', now()),
  ('65900000-0000-0000-0000-000000000002', '65000000-0000-0000-0000-00000000000b', 'confirmacao',
   '11965001002', now(), 'x', 'proprio:2', 'entregue', now()),
  ('65900000-0000-0000-0000-000000000003', '65000000-0000-0000-0000-00000000000b', 'crediario_compra',
   '11965001003', now(), 'x', 'proprio:3', 'lido', now()),
  ('65900000-0000-0000-0000-000000000004', '65000000-0000-0000-0000-00000000000b', 'crediario_atraso',
   '11965001004', now(), 'x', 'proprio:4', 'enviado', now());
do $$
begin
  perform t_igual('antes: as duas da agenda contam',
    public.mensagens_no_mes('65000000-0000-0000-0000-00000000000b'), 2);
  perform t_igual('e as duas do crediário contam no crediário',
    public.crediario_mensagens_no_mes('65000000-0000-0000-0000-00000000000b'), 2);

  perform public.notificacao_pelo_salao('65900000-0000-0000-0000-000000000001', ' 1001 ');
  perform public.notificacao_pelo_salao('65900000-0000-0000-0000-000000000003', '1001');
  perform t_texto('a que saiu pelo salão guarda o número de onde saiu',
    (select remetente from public.notificacoes where id = '65900000-0000-0000-0000-000000000001'), '1001');
  perform t_igual('a do salão sai da franquia da agenda',
    public.mensagens_no_mes('65000000-0000-0000-0000-00000000000b'), 1);
  perform t_igual('e da do crediário',
    public.crediario_mensagens_no_mes('65000000-0000-0000-0000-00000000000b'), 1);

  perform public.notificacao_pelo_salao('65900000-0000-0000-0000-000000000002', '   ');
  perform t_verdade('número em branco não marca nada (continua do AgendaPro)',
    (select remetente from public.notificacoes where id = '65900000-0000-0000-0000-000000000002') is null);
  perform t_igual('e continua contando', public.mensagens_no_mes('65000000-0000-0000-0000-00000000000b'), 1);
end $$;
