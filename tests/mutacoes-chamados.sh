#!/usr/bin/env bash
# ===========================================================================
#  Quebrar de propósito o suporte por chamado (64_chamados.sql, o painel e
#  o admin). Uma regra por vez.
#
#    bash tests/bancada/subir.sh        (noutro terminal)
#    bash tests/mutacoes-chamados.sh
#
#  Cada mutação que sobreviver é um jeito de o chamado vazar para quem não
#  devia (a cliente do link, a colega), de a resposta não chegar (sino,
#  celular) ou de o salão ficar sem suporte, sem teste nenhum acusar.
#
#  O teste do banco roda num banco NOVO a cada mutação, copiado de um modelo
#  montado uma vez no começo. Não dá para rodá-lo numa transação desfeita no
#  fim, como os outros scripts: dentro de uma transação o relógio do banco
#  (`now()`) não anda, e "a resposta chegou depois da última leitura" nunca
#  seria verdade. No sistema de verdade cada chamada é uma transação.
# ===========================================================================
set -u
cd "$(dirname "$0")/.."
export PLAYWRIGHT=${PLAYWRIGHT:-/opt/node22/lib/node_modules/playwright}
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5444} PGUSER=${PGUSER:-postgres}
BANCO=${PGBANCO:-app}
MODELO=mch_modelo; TESTE=mch_teste

ARQS="app.html admin.html sw.js supabase/64_chamados.sql"
for a in $ARQS; do cp "$a" "/tmp/mch-$(basename "$a")"; done
restaurar(){
  for a in $ARQS; do cp "/tmp/mch-$(basename "$a")" "$a"; done
  psql -q -d "$BANCO" -f supabase/64_chamados.sql >/dev/null 2>&1
  bash versao.sh >/dev/null 2>&1
}
limpar(){
  restaurar
  psql -q -d postgres -c "drop database if exists $TESTE;" -c "drop database if exists $MODELO;" >/dev/null 2>&1
}
trap limpar EXIT

echo "montando o banco modelo (uma vez)…"
psql -q -d postgres -c "drop database if exists $TESTE;" -c "drop database if exists $MODELO;" \
                    -c "create database $MODELO;" >/dev/null
psql -q -d "$MODELO" -f tests/00_stub_supabase.sql >/dev/null 2>&1
psql -q -d "$MODELO" -c "alter default privileges in schema public grant all on tables to anon, authenticated;" >/dev/null
psql -q -d "$MODELO" -f supabase/00_tudo.sql >/dev/null 2>&1
psql -q -d "$MODELO" -f tests/00_ajuda.sql >/dev/null 2>&1

viva=0; morta=0; perdida=0
rodar(){
  bash versao.sh >/dev/null 2>&1
  psql -q -d "$BANCO" -f supabase/64_chamados.sql >/dev/null 2>&1
  local falhou=0
  psql -q -d postgres -c "drop database if exists $TESTE;" -c "create database $TESTE template $MODELO;" >/dev/null
  psql -q -d "$TESTE" -f supabase/64_chamados.sql >/dev/null 2>&1
  psql -q -v ON_ERROR_STOP=1 -d "$TESTE" -f tests/chamados.test.sql >/tmp/mch-saida.txt 2>&1 || falhou=1
  grep -q '✗' /tmp/mch-saida.txt && falhou=1
  if [ $falhou -eq 0 ]; then
    node tests/chamados-tela.test.mjs >>/tmp/mch-saida.txt 2>&1 || falhou=1
  fi
  if [ $falhou -eq 0 ]; then
    echo "  ✗ SOBREVIVEU — $1"; viva=$((viva+1))
  else
    echo "  ✓ morreu — $1  ($(grep -c '✗\|ERROR' /tmp/mch-saida.txt) reprovações)"
    morta=$((morta+1))
  fi
  restaurar
  return 0
}

troca(){ python3 - "$1" "$2" "$3" <<'PY'
import sys
arq, de, para = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(arq, encoding='utf-8').read()
n = s.count(de)
if n != 1:
    print('!! o trecho aparece %d vezes em %s' % (n, arq)); sys.exit(9)
open(arq, 'w', encoding='utf-8').write(s.replace(de, para, 1))
PY
  local r=$?
  [ $r -eq 0 ] || { echo "  ✗ NÃO RODOU — conserte o trecho procurado"; perdida=$((perdida+1)); }
  return $r
}

echo "1. a cliente do link passa por equipe"
troca supabase/64_chamados.sql \
  "  select case when public.papel_no_salao(p_salao) in ('dono', 'admin', 'recepcao', 'profissional')" \
  "  select case when public.papel_no_salao(p_salao) is not null" \
  && rodar "a cliente abre chamado em nome do salão"

echo "2. qualquer um da equipe lê o chamado da colega"
troca supabase/64_chamados.sql \
  "        or (public.chamado_papel(c.salao_id) is not null and c.aberto_por = auth.uid())" \
  "        or (public.chamado_papel(c.salao_id) is not null)" \
  && rodar "a profissional lê o chamado da recepção"

echo "3. a resposta não toca no celular de quem abriu"
troca supabase/64_chamados.sql \
  "      perform public.push_avisar(c.salao_id, array[c.aberto_por]," \
  "      perform public.push_avisar(c.salao_id, array[]::uuid[]," \
  && rodar "o suporte responde e o celular fica mudo"

echo "4. o sino conta a mensagem do próprio salão"
troca supabase/64_chamados.sql \
  "                          where m.chamado_id = c.id and m.de = 'suporte'" \
  "                          where m.chamado_id = c.id and m.de = 'salao'" \
  && rodar "o sino acende com o que a pessoa mesma escreveu"

echo "5. escrever num chamado resolvido não reabre"
troca supabase/64_chamados.sql \
  "  update public.chamados set status = 'aberto', fechado_em = null, atualizado_em = now()" \
  "  update public.chamados set atualizado_em = now()" \
  && rodar "o problema voltou e o suporte não fica sabendo"

echo "6. o freio de 10 chamados por dia some"
troca supabase/64_chamados.sql \
  "       where c.salao_id = p_salao and c.criado_em > now() - interval '24 hours') >= 10 then" \
  "       where c.salao_id = p_salao and c.criado_em > now() - interval '24 hours') >= 1000 then" \
  && rodar "um salão enche a lista da plataforma"

echo "7. o sino não leva ao chamado"
troca app.html \
  "  if(l.suporte) return abrirSuporte('novo');" \
  "  if(l.suporte) return;" \
  && rodar "toca no sino e a resposta não aparece"

echo "8. a resposta não chega ao sino"
troca app.html \
  "      Dados.chamar('chamados_no_sino', { p_salao: deQuem }).catch(() => 0)]);" \
  "      Promise.resolve(0)]);" \
  && rodar "o suporte responde e ninguém vê"

echo "9. o aviso do celular abre o painel sem a janela"
troca app.html \
  "  if(location.hash === '#suporte' && !window.__suporteDoAviso){" \
  "  if(false && !window.__suporteDoAviso){" \
  && rodar "toca no aviso e cai na agenda"

echo "10. o passo a passo cobre a resposta do suporte"
troca app.html \
  "  if(!emSuporte() && !window.__suporteDoAviso) talvezOferecerPrimeiroDia();" \
  "  if(!emSuporte()) talvezOferecerPrimeiroDia();" \
  && rodar "veio ler a resposta e caiu no cadastro"

echo "11. banco sem o 64: erro em vez do WhatsApp"
troca app.html \
  "      return supSemBanco();" \
  "      return supErro(e);" \
  && rodar "o salão fica sem suporte até colar o SQL"

echo "12. o chamado não leva a tela"
troca app.html \
  "      p_texto: texto, p_tela: supEstado.tela || null, p_aparelho: supAparelho() || null }));" \
  "      p_texto: texto, p_tela: null, p_aparelho: supAparelho() || null }));" \
  && rodar "o suporte tem de perguntar onde foi"

echo "13. no modo suporte, a plataforma tenta abrir chamado pelo salão"
troca app.html \
  "  if(typeof emSuporte === 'function' && emSuporte()){" \
  "  if(false){" \
  && rodar "o modo suporte mostra erro em vez de explicar"

echo "14. o admin não mostra os chamados"
troca admin.html \
  "  document.getElementById('corpo').innerHTML = h;
  desenharChamados();" \
  "  document.getElementById('corpo').innerHTML = h;" \
  && rodar "o salão espera e a plataforma não vê"

echo
echo "morreram $morta · sobreviveram $viva · não rodaram $perdida"
[ "$viva" -eq 0 ] && [ "$perdida" -eq 0 ]
