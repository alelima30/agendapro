#!/usr/bin/env bash
# ===========================================================================
#  Quebrar de propósito o sinal pago por Pix no Mercado Pago do salão
#  (66_pix_sinal.sql, a borda mp-salao, o cartão do painel e o QR do link).
#  Uma regra por vez.
#
#    bash tests/bancada/subir.sh        (noutro terminal, para os da tela)
#    bash tests/mutacoes-pix-sinal.sh
#
#  Cada mutação que sobreviver é um jeito de o dinheiro ir para o lugar
#  errado, de um horário se confirmar sem o sinal pago (ou ser liberado com o
#  Pix ainda valendo), ou de a credencial do salão vazar — sem teste nenhum
#  acusar. Cada uma roda só a suíte que devia pegá-la: o banco (sql), a
#  conversa com o Mercado Pago (node) ou a tela.
# ===========================================================================
set -u
cd "$(dirname "$0")/.."
export PLAYWRIGHT=${PLAYWRIGHT:-/opt/node22/lib/node_modules/playwright}
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5444} PGUSER=${PGUSER:-postgres}

ARQS="app.html agendar.html dados.js supabase/66_pix_sinal.sql supabase/functions/mp-salao/mp.js"
GUARDA=$(mktemp -d)
for a in $ARQS; do mkdir -p "$GUARDA/$(dirname "$a")"; cp "$a" "$GUARDA/$a"; done
restaurar(){ for a in $ARQS; do cp "$GUARDA/$a" "$a"; done; }
trap 'restaurar; rm -rf "$GUARDA"' EXIT

viva=0; morta=0; perdida=0
SAIDA="$GUARDA/saida.txt"
rodar(){
  local desc="$1"; shift
  : > "$SAIDA"
  local passou=1
  for s in "$@"; do
    case "$s" in
      sql)  bash tests/rodar.sh pix_sinal.test.sql >>"$SAIDA" 2>&1 || passou=0 ;;
      node) node tests/mp-salao.test.mjs >>"$SAIDA" 2>&1 || passou=0 ;;
      tela) node tests/pix-sinal-tela.test.mjs >>"$SAIDA" 2>&1 || passou=0 ;;
    esac
  done
  if [ $passou = 1 ]; then
    echo "  ✗ SOBREVIVEU — $desc"; viva=$((viva+1))
  else
    echo "  ✓ morreu — $desc  ($(grep -c '✗' "$SAIDA") reprovações)"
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

SQL=supabase/66_pix_sinal.sql
MP=supabase/functions/mp-salao/mp.js

echo "O banco"
troca $SQL "       and v.status = 'ativo' and v.papel in ('dono','admin'))" \
           "       and v.status = 'ativo' and v.papel in ('dono','admin','recepcao'))" \
  && rodar "a recepção conecta o Mercado Pago (decide para onde vai o dinheiro)" sql
troca $SQL "revoke all on table public.mp_contas from public, anon, authenticated;" \
           "grant select on table public.mp_contas to authenticated;" \
  && rodar "a tabela das credenciais aberta para quem tem login" sql
troca $SQL "   where estado = p_estado and criado_em > now() - interval '15 minutes'" \
           "   where estado = p_estado" \
  && rodar "a autorização vale para sempre (um link velho conecta outra conta)" sql
troca $SQL "  select exists (select 1 from public.mp_contas where salao_id = p_salao)" "  select true" \
  && rodar "o link mostra Pix automático para quem não conectou" sql
troca $SQL "     set sinal_ate = greatest(coalesce(sinal_ate, v_expira), v_expira + interval '2 minutes')" \
           "     set sinal_ate = sinal_ate" \
  && rodar "o horário é liberado com o Pix ainda valendo" sql
troca $SQL "  if p_valor is null or abs(p_valor - p.valor) > 0.01 then" "  if p_valor is null then" \
  && rodar "pagar R\$ 1 confirma um sinal de R\$ 8" sql
troca $SQL "               status = case when v_auto" "               status = case when true" \
  && rodar "o salão que confirma à mão tem o horário confirmado sozinho" sql
troca $SQL "    'conta',     case when c.salao_id is not null then right(c.mp_user_id, 4) end," \
           "    'conta',     c.access_token," \
  && rodar "o painel recebe a credencial do Mercado Pago" sql

echo ""
echo "A conversa com o Mercado Pago (borda)"
troca $MP "  if (p.status !== 'approved' || String(p.external_reference) !== String(dp.id)) return null;" \
          "  if (String(p.external_reference) !== String(dp.id)) return null;" \
  && rodar "um Pix ainda não pago confirma o horário" node
troca $MP "  if (p.status !== 'approved' || String(p.external_reference) !== String(dp.id)) return null;" \
          "  if (p.status !== 'approved') return null;" \
  && rodar "o pagamento de outro Pix confirma este" node
troca $MP "idem: 'agendapro-sinal-' + dp.id," "idem: 'agendapro-sinal-' + Date.now()," \
  && rodar "dois toques geram dois Pix" node
troca $MP "  if (!c.refresh || vence - agora(ctx).getTime() > 7 * DIA) return c.access;" "  return c.access;" \
  && rodar "a credencial vence e o Pix para de sair (nunca renova)" node
troca $MP "  if (dp.expiraEm && new Date(dp.expiraEm).getTime() <= agora(ctx).getTime()) {" "  if (false) {" \
  && rodar "o Pix vencido continua aparecendo para pagar" node
troca $MP "    console.error('mp-salao renovar:', e.message);" "    console.error('mp-salao renovar:', e.message, c.access);" \
  && rodar "o log da borda leva a credencial do salão" node

echo ""
echo "As telas"
troca app.html "  return NA_NUVEM && ['dono','admin'].includes(meuPapel());" "  return NA_NUVEM;" \
  && rodar "a recepção vê o cartão do Mercado Pago" tela
troca agendar.html "        if(sn && !sn.pago) tokensDoSinal.push(feito.token);" "" \
  && rodar "o QR não aparece depois de marcar" tela
troca agendar.html "    alvo.innerHTML = op.manual();" "    alvo.innerHTML = '';" \
  && rodar "com o Mercado Pago fora do ar, a cliente fica sem como pagar" tela
troca agendar.html "  try{ r = await Dados.bordaPublica('mp-salao', { acao: 'status', tokens: c.tokens }); }" \
                   "  try{ r = null; }" \
  && rodar "a tela não confere sozinha (perdido o aviso, ninguém confirma)" tela
troca agendar.html "  const qr = r.qr && QR_VALIDO.test(r.qr) ? r.qr : '';" "  const qr = r.qr || '';" \
  && rodar "um QR que não é imagem entra na página" tela
troca dados.js "        headers: { 'Content-Type': 'application/json', apikey: window.AGENDAPRO.chave }," \
               "        headers: { 'Content-Type': 'application/json', apikey: window.AGENDAPRO.chave, Authorization: 'Bearer ' + window.AGENDAPRO.chave }," \
  && rodar "o link manda a chave do projeto no Authorization (o Supabase recusa)" tela

echo ""
echo "$morta morreram, $viva sobreviveram, $perdida não rodaram"
[ $viva -eq 0 ] && [ $perdida -eq 0 ]
