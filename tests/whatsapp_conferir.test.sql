-- ===========================================================================
-- AgendaPro — o servidor confere sozinho os modelos do WhatsApp do salão
-- (67_whatsapp_conferir.sql)
--
--   1. fechado: as duas funções são só do worker (service_role);
--   2. quem está na hora: esperando a Meta a cada 10 minutos, ativo com
--      mensagem em análise a cada 15, ativo com tudo aprovado a cada 6 horas;
--      a conexão com erro e a que acabou de conectar ficam de fora;
--   3. a vez fica marcada: a volta seguinte não confere o mesmo salão, e o
--      worker nunca pega mais de 5 de uma vez;
--   4. gravar o que a Meta disse: aprovou, ativo; nenhum aprovado,
--      aguardando; a conexão caiu, erro (sem apagar a lista);
--   5. a resposta que chega tarde: conta trocada, desconectada ou com erro
--      no meio do caminho não volta a valer.
-- ===========================================================================
\set ON_ERROR_STOP on

insert into auth.users (id) values
  ('a6700000-0000-0000-0000-00000000000a'),
  ('f6700000-0000-0000-0000-00000000000f');
insert into public.perfis (id, nome, telefone) values
  ('a6700000-0000-0000-0000-00000000000a', 'Ana', '+5511967000001'),
  ('f6700000-0000-0000-0000-00000000000f', 'Lia', '+5511967000002')
on conflict (id) do update set nome = excluded.nome;

insert into public.saloes (id, slug, nome, status, fuso, cfg, tipo) values
  ('67000000-0000-0000-0000-00000000000a', 'conferir-a', 'Salão Esperando',  'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-00000000000b', 'conferir-b', 'Salão Novo',       'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-00000000000c', 'conferir-c', 'Salão com Erro',   'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-00000000000d', 'conferir-d', 'Salão Aprovado',   'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-00000000000e', 'conferir-e', 'Salão em Análise', 'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-00000000000f', 'conferir-f', 'Pizzaria da Lia',  'ativo', 'America/Sao_Paulo', '{}', 'restaurante'),
  -- Três a mais, para a fila passar do teto de 5 por vez.
  ('67000000-0000-0000-0000-000000000001', 'conferir-1', 'Salão Um',   'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-000000000002', 'conferir-2', 'Salão Dois', 'ativo', 'America/Sao_Paulo', '{}', 'salao'),
  ('67000000-0000-0000-0000-000000000003', 'conferir-3', 'Salão Três', 'ativo', 'America/Sao_Paulo', '{}', 'salao');
insert into public.vinculos (perfil_id, salao_id, papel) values
  ('a6700000-0000-0000-0000-00000000000a', '67000000-0000-0000-0000-00000000000a', 'dono'),
  ('f6700000-0000-0000-0000-00000000000f', '67000000-0000-0000-0000-00000000000f', 'dono');

/* As conexões, como a borda deixaria. Tudo com hora no passado: o teste diz
   quanto tempo faz, em vez de esperar o relógio. */
insert into public.whatsapp_conexoes
  (salao_id, waba_id, phone_number_id, token, estado, modelos, conectado_em, conferido_em, pendentes)
values
  ('67000000-0000-0000-0000-00000000000a', 'WABA-A', 'TEL-A', 'CHAVE-A', 'aguardando', '{}',
   now() - interval '1 hour', null, null),
  ('67000000-0000-0000-0000-00000000000b', 'WABA-B', 'TEL-B', 'CHAVE-B', 'aguardando', '{}',
   now() - interval '1 minute', null, null),
  ('67000000-0000-0000-0000-00000000000c', 'WABA-C', 'TEL-C', 'CHAVE-C', 'erro', '{agendapro_lembrete}',
   now() - interval '3 days', now() - interval '2 days', 0),
  ('67000000-0000-0000-0000-00000000000d', 'WABA-D', 'TEL-D', 'CHAVE-D', 'ativo', '{agendapro_lembrete}',
   now() - interval '3 days', now() - interval '1 hour', 0),
  ('67000000-0000-0000-0000-00000000000e', 'WABA-E', 'TEL-E', 'CHAVE-E', 'ativo', '{agendapro_lembrete}',
   now() - interval '3 days', now() - interval '5 minutes', 2),
  ('67000000-0000-0000-0000-00000000000f', 'WABA-F', 'TEL-F', 'CHAVE-F', 'aguardando', '{}',
   now() - interval '2 hours', now() - interval '5 minutes', null),
  -- Os três a mais acabaram de ser conferidos: só entram na hora do teto.
  ('67000000-0000-0000-0000-000000000001', 'WABA-1', 'TEL-1', 'CHAVE-1', 'aguardando', '{}',
   now() - interval '1 hour', now(), null),
  ('67000000-0000-0000-0000-000000000002', 'WABA-2', 'TEL-2', 'CHAVE-2', 'aguardando', '{}',
   now() - interval '1 hour', now(), null),
  ('67000000-0000-0000-0000-000000000003', 'WABA-3', 'TEL-3', 'CHAVE-3', 'aguardando', '{}',
   now() - interval '1 hour', now(), null);

-- Os salões que o worker pegaria agora (todos, de lote em lote, até não
-- sobrar ninguém), em ordem, sem gastar a vez de ninguém: no fim, desfaz.
create or replace function t_na_hora() returns text
language plpgsql as $$
declare r text := ''; lote text; voltas int := 0;
begin
  begin
    loop
      -- Sem a vez marcada, a fila nunca esvazia: o teste reprova em vez de travar.
      voltas := voltas + 1;
      if voltas > 20 then r := 'sem fim (a vez não fica marcada)'; exit; end if;
      select string_agg(right(salao_id::text, 1), ',') into lote
        from public.whatsapp_para_conferir(5);
      exit when lote is null;
      r := r || case when r = '' then '' else ',' end || lote;
    end loop;
    raise exception 'desfaz' using errcode = 'P0001';
  exception when raise_exception then
    return coalesce((select string_agg(x, ',' order by x)
                       from unnest(string_to_array(nullif(r, ''), ',')) x), '');
  end;
end $$;

create or replace function t_cx(p_letra text) returns public.whatsapp_conexoes
language sql as $$
  select * from public.whatsapp_conexoes
   where salao_id = ('67000000-0000-0000-0000-00000000000' || p_letra)::uuid
$$;

-- ===========================================================================
\echo ''
\echo '1. Só o worker'
-- ===========================================================================
do $$
declare f text;
begin
  foreach f in array array[
    'public.whatsapp_para_conferir(int)',
    'public.whatsapp_conferencia_gravar(uuid,text,text[],int,text,text)'] loop
    perform t_verdade(f || ' não roda para quem tem login',
      not has_function_privilege('authenticated', f, 'execute'));
    perform t_verdade(f || ' nem para visitante',
      not has_function_privilege('anon', f, 'execute'));
    perform t_verdade(f || ' roda para o worker (service_role)',
      has_function_privilege('service_role', f, 'execute'));
  end loop;
  perform t_verdade('a tabela continua fechada para quem tem login (a chave está nela)',
    not has_table_privilege('authenticated', 'public.whatsapp_conexoes', 'select'));
end $$;

-- ===========================================================================
\echo ''
\echo '2. Quem está na hora'
-- ===========================================================================
do $$
begin
  /* a: esperando a Meta, nunca conferido → sim
     b: conectou há 1 minuto (o painel está cuidando) → não
     c: com erro → não (o dono conecta de novo)
     d: ativo, tudo aprovado, conferido há 1 hora → não (a cada 6 horas)
     e: ativo, 2 em análise, conferido há 5 minutos → não (a cada 15)
     f: esperando, conferido há 5 minutos → não (a cada 10) */
  perform t_texto('agora: só o que espera a Meta e nunca foi conferido', t_na_hora(), 'a');

  update public.whatsapp_conexoes set conectado_em = now() - interval '6 minutes'
   where salao_id = '67000000-0000-0000-0000-00000000000b';
  perform t_texto('passados 5 minutos da conexão, o novo entra', t_na_hora(), 'a,b');

  update public.whatsapp_conexoes set conferido_em = now() - interval '11 minutes'
   where salao_id = '67000000-0000-0000-0000-00000000000f';
  perform t_texto('esperando a Meta, de novo depois de 10 minutos', t_na_hora(), 'a,b,f');

  update public.whatsapp_conexoes set conferido_em = now() - interval '16 minutes'
   where salao_id = '67000000-0000-0000-0000-00000000000e';
  perform t_texto('ativo com mensagem em análise, de novo depois de 15 minutos', t_na_hora(), 'a,b,e,f');

  update public.whatsapp_conexoes set conferido_em = now() - interval '5 hours'
   where salao_id = '67000000-0000-0000-0000-00000000000d';
  perform t_texto('ativo com tudo aprovado: 5 horas ainda não', t_na_hora(), 'a,b,e,f');
  update public.whatsapp_conexoes set conferido_em = now() - interval '7 hours'
   where salao_id = '67000000-0000-0000-0000-00000000000d';
  perform t_texto('e depois de 6 horas, sim (pega o modelo que a Meta pausou)', t_na_hora(), 'a,b,d,e,f');

  update public.whatsapp_conexoes set conferido_em = null
   where salao_id = '67000000-0000-0000-0000-00000000000c';
  perform t_texto('a conexão com erro nunca entra, nem sem conferência nenhuma', t_na_hora(), 'a,b,d,e,f');

  update public.whatsapp_conexoes set pendentes = null, conferido_em = now() - interval '20 minutes'
   where salao_id = '67000000-0000-0000-0000-00000000000d';
  perform t_texto('ativo que o servidor nunca conferiu vai no ritmo de 15 minutos', t_na_hora(), 'a,b,d,e,f');
end $$;

-- ===========================================================================
\echo ''
\echo '3. A vez fica marcada'
-- ===========================================================================
do $$
declare v record; n int;
begin
  select * into v from public.whatsapp_para_conferir(1);
  perform t_texto('o primeiro da fila é o que nunca foi conferido', right(v.salao_id::text, 1), 'a');
  perform t_texto('vem com a conta', v.waba_id, 'WABA-A');
  perform t_texto('e com a chave (o worker precisa dela para perguntar à Meta)', v.token, 'CHAVE-A');
  perform t_verdade('e diz que é salão', v.restaurante = false);
  perform t_verdade('a vez ficou marcada no banco',
    (t_cx('a')).conferido_em > now() - interval '1 minute');
  perform t_texto('a volta seguinte não confere o mesmo salão', t_na_hora(), 'b,d,e,f');

  update public.whatsapp_conexoes set conferido_em = null
   where salao_id in ('67000000-0000-0000-0000-000000000001', '67000000-0000-0000-0000-000000000002',
                      '67000000-0000-0000-0000-000000000003');
  perform t_texto('com mais três na hora, a fila tem 7', t_na_hora(), '1,2,3,b,d,e,f');
  select count(*) into n from public.whatsapp_para_conferir(100);
  perform t_igual('pedir 100 de uma vez pega no máximo 5', n, 5);
  perform t_texto('primeiro os nunca conferidos, depois os conferidos há mais tempo', t_na_hora(), 'e,f');
  perform count(*) from public.whatsapp_para_conferir(5);
  perform t_texto('e depois disso não sobra ninguém na hora', t_na_hora(), '');

  update public.whatsapp_conexoes set conferido_em = null
   where salao_id = '67000000-0000-0000-0000-00000000000f';
  select * into v from public.whatsapp_para_conferir(1);
  perform t_verdade('a pizzaria vem marcada como restaurante (os modelos de pedido)', v.restaurante);
end $$;

-- ===========================================================================
\echo ''
\echo '4. Gravar o que a Meta disse'
-- ===========================================================================
do $$
declare e jsonb;
begin
  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000a', 'WABA-A',
         array['agendapro_confirmacao', 'agendapro_lembrete'], 3);
  perform t_texto('a Meta aprovou: a conexão fica ativa', e->>'estado', 'ativo');
  perform t_igual('com os aprovados', cardinality((t_cx('a')).modelos), 2);
  perform t_igual('e guarda quantos ainda estão em análise', (t_cx('a')).pendentes::int, 3);
  perform t_verdade('e a hora da resposta', (t_cx('a')).verificado_em > now() - interval '1 minute');
  perform t_verdade('o estado que volta não traz a chave', not (e ? 'token'));
  perform t_verdade('e já sai pelo número do salão',
    exists (select 1 from public.whatsapp_remetentes()
             where salao_id = '67000000-0000-0000-0000-00000000000a'));

  perform public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000a', 'WABA-A',
         array[]::text[], -4);
  perform t_texto('a Meta pausou todos: volta a esperar (e tudo sai pelo AgendaPro)',
    (t_cx('a')).estado, 'aguardando');
  perform t_igual('número de pendentes negativo vira zero', (t_cx('a')).pendentes::int, 0);
  perform t_verdade('e nada sai pelo salão',
    not exists (select 1 from public.whatsapp_remetentes()
                 where salao_id = '67000000-0000-0000-0000-00000000000a'));

  perform public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000d', 'WABA-D',
         array['agendapro_lembrete'], 5000);
  perform t_igual('número de pendentes absurdo fica em 100', (t_cx('d')).pendentes::int, 100);

  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000d', 'WABA-D',
         array[]::text[], 0, '190', 'Error validating access token');
  perform t_texto('a conexão caiu (a Meta recusou a chave): estado de erro', e->>'estado', 'erro');
  perform t_texto('com o código, para a tela explicar', (t_cx('d')).erro_codigo, '190');
  perform t_igual('a lista de aprovados não se apaga', cardinality((t_cx('d')).modelos), 1);
  perform t_igual('nem a conta dos pendentes', (t_cx('d')).pendentes::int, 100);
  perform t_verdade('e nada mais sai pelo salão',
    not exists (select 1 from public.whatsapp_remetentes()
                 where salao_id = '67000000-0000-0000-0000-00000000000d'));
end $$;

-- ===========================================================================
\echo ''
\echo '5. A resposta que chega tarde'
-- ===========================================================================
do $$
declare e jsonb;
begin
  -- O dono trocou de número enquanto a Meta respondia.
  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000e', 'WABA-VELHA',
         array['agendapro_confirmacao', 'agendapro_lembrete', 'agendapro_remarcado'], 0);
  perform t_igual('resposta de outra conta não muda os modelos', cardinality((t_cx('e')).modelos), 1);
  perform t_igual('nem os pendentes', (t_cx('e')).pendentes::int, 2);
  perform t_texto('e devolve o estado de agora', e->>'estado', 'ativo');

  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000e', 'WABA-VELHA',
         array[]::text[], 0, '190', 'token velho');
  perform t_texto('nem derruba a conexão nova com o erro da velha', (t_cx('e')).estado, 'ativo');

  -- A conexão caiu no envio (o remetente.js marcou) enquanto a Meta respondia.
  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000c', 'WABA-C',
         array['agendapro_confirmacao'], 0);
  perform t_texto('conexão com erro não volta a valer pela conferência (o dono conecta de novo)',
    (t_cx('c')).estado, 'erro');

  -- O dono desconectou.
  delete from public.whatsapp_conexoes where salao_id = '67000000-0000-0000-0000-00000000000b';
  e := public.whatsapp_conferencia_gravar('67000000-0000-0000-0000-00000000000b', 'WABA-B',
         array['agendapro_confirmacao'], 0);
  perform t_verdade('desconectado no meio do caminho: nada é recriado',
    not exists (select 1 from public.whatsapp_conexoes
                 where salao_id = '67000000-0000-0000-0000-00000000000b'));
  perform t_texto('e o estado diz desconectado', e->>'conectado', 'false');
end $$;
