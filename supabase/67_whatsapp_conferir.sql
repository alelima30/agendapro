-- ===========================================================================
-- 67_whatsapp_conferir.sql — o servidor confere sozinho os modelos do
-- WhatsApp do salão
--
-- O que aconteceu no Salão Megatop: a Meta aprovou as 11 mensagens na conta
-- do salão, e mesmo assim elas continuaram saindo pelo número do AgendaPro.
-- Até a manhã seguinte, quando o dono abriu Meu negócio → Notificações.
--
-- Porque quem perguntava à Meta "já aprovou?" era só o PAINEL: ao conectar,
-- ao abrir a aba (com a conexão esperando) e no botão Verificar agora. A Meta
-- costuma levar de minutos a um dia, e ninguém fica com a aba aberta esse
-- tempo todo. Sem alguém abrir a tela, a aprovação nunca chegava ao banco.
--
-- ── O QUE MUDA ──────────────────────────────────────────────────────────────
-- O worker das mensagens (enviar-notificacoes), que já acorda a cada 15
-- segundos, passa a conferir também uma conexão por volta, quando é a hora
-- dela. A conferência é a mesma do painel (conectar-whatsapp/meta.js): lê os
-- modelos na conta do salão, cria o que faltar, e vale só o aprovado como
-- Utilidade e com o texto igual ao nosso.
--
--   esperando a Meta ('aguardando')     a cada 10 minutos
--   ativa, com modelo ainda em análise  a cada 15 minutos
--   ativa, tudo aprovado                a cada 6 horas (pega um modelo que
--                                       a Meta pausou ou voltou a aprovar)
--   com erro ('erro')                   não confere: o dono conecta de novo
--
-- A chave da Meta continua só no servidor: estas funções são do service_role.
--
-- Pode rodar mais de uma vez.
-- ===========================================================================

-- Quando o servidor conferiu (ou começou a conferir) pela última vez. Fica
-- separado do `verificado_em`, que é o da última resposta boa da Meta.
alter table public.whatsapp_conexoes
  add column if not exists conferido_em timestamptz;

-- Quantos modelos a Meta ainda está analisando, na última conferência.
-- Nulo: ninguém conferiu pelo servidor ainda.
alter table public.whatsapp_conexoes
  add column if not exists pendentes smallint;

/* Quem está na hora de conferir. Já marca `conferido_em`, no mesmo passo:
   duas voltas do worker ao mesmo tempo não conferem o mesmo salão, e uma
   conferência que não terminou (a Meta não respondeu) espera a próxima vez,
   em vez de ser tentada de novo a cada 15 segundos.

   A conexão dos últimos 5 minutos fica com o painel: quem acabou de conectar
   está com a tela aberta, e a borda conectar-whatsapp está criando os modelos
   naquela hora. Duas conferências juntas tentariam criar o mesmo modelo duas
   vezes, e a tela mostraria como recusado o que só chegou em dobro. */
create or replace function public.whatsapp_para_conferir(p_limite int default 1)
returns table (salao_id uuid, waba_id text, token text, restaurante boolean)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with vez as (
    select c.salao_id
      from public.whatsapp_conexoes c
     where (c.conectado_em is null or c.conectado_em < now() - interval '5 minutes')
       and ((c.estado = 'aguardando'
             and (c.conferido_em is null or c.conferido_em < now() - interval '10 minutes'))
         or (c.estado = 'ativo'
             and (c.conferido_em is null
                  or c.conferido_em < now() - case when coalesce(c.pendentes, 1) > 0
                                                   then interval '15 minutes'
                                                   else interval '6 hours' end)))
     order by c.conferido_em nulls first, c.conectado_em
     limit greatest(1, least(coalesce(p_limite, 1), 5))
     for update of c skip locked
  )
  update public.whatsapp_conexoes c
     set conferido_em = now()
    from vez
   where c.salao_id = vez.salao_id
  returning c.salao_id, c.waba_id, c.token,
            exists (select 1 from public.saloes s
                     where s.id = c.salao_id and s.tipo = 'restaurante');
end $$;

/* O que a Meta respondeu na conferência do servidor. Grava pelo mesmo
   caminho do painel (`whatsapp_modelos_gravar`): com `p_erro`, é a conexão
   que caiu (a Meta recusou a chave) e nada mais sai pelo salão.

   `p_waba` é a conta que foi conferida. Se o dono desconectou ou trocou de
   número enquanto a Meta respondia, a resposta é de outra conta e não vale. */
create or replace function public.whatsapp_conferencia_gravar(
  p_salao uuid, p_waba text, p_modelos text[], p_pendentes int default null,
  p_erro_codigo text default null, p_erro text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.whatsapp_conexoes
                  where salao_id = p_salao and waba_id = p_waba
                    and estado in ('aguardando', 'ativo')) then
    return public.whatsapp_proprio_estado(p_salao);
  end if;
  perform public.whatsapp_modelos_gravar(p_salao, p_modelos, p_erro_codigo, p_erro);
  update public.whatsapp_conexoes
     set pendentes = case when nullif(btrim(coalesce(p_erro, '')), '') is null
                          then greatest(0, least(coalesce(p_pendentes, 0), 100))
                          else pendentes end
   where salao_id = p_salao;
  return public.whatsapp_proprio_estado(p_salao);
end $$;

revoke all on function public.whatsapp_para_conferir(int) from public, anon, authenticated;
revoke all on function public.whatsapp_conferencia_gravar(uuid, text, text[], int, text, text)
  from public, anon, authenticated;

/* ⚠ E de volta para quem precisa: o `revoke ... from public` tira o
   service_role junto (bordas.test.sql conta essa história). */
grant execute on function public.whatsapp_para_conferir(int) to service_role;
grant execute on function public.whatsapp_conferencia_gravar(uuid, text, text[], int, text, text)
  to service_role;

comment on function public.whatsapp_para_conferir(int) is
  'As conexões do WhatsApp do salão na hora de conferir os modelos na Meta, com a chave. Só service_role (o worker).';
