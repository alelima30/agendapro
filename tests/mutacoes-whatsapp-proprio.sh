#!/usr/bin/env bash
# ===========================================================================
#  Quebrar de propósito o WhatsApp do próprio salão (65_whatsapp_proprio.sql,
#  a borda conectar-whatsapp, o remetente.js do worker e o cartão do painel;
#  e a conferência que o servidor faz sozinho: 67_whatsapp_conferir.sql e o
#  conferir.js do worker). Uma regra por vez.
#
#    bash tests/bancada/subir.sh        (noutro terminal, para os da tela)
#    bash tests/mutacoes-whatsapp-proprio.sh
#
#  Cada mutação que sobreviver é um jeito de a chave do salão vazar, de a
#  mensagem sair pelo número errado (ou não sair), ou de o número sair do
#  celular do salão — sem teste nenhum acusar. Cada uma roda só a suíte que
#  devia pegá-la: o banco (sql), a conversa com a Meta (node) ou a tela.
# ===========================================================================
set -u
cd "$(dirname "$0")/.."
export PLAYWRIGHT=${PLAYWRIGHT:-/opt/node22/lib/node_modules/playwright}
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5444} PGUSER=${PGUSER:-postgres}

ARQS="app.html supabase/65_whatsapp_proprio.sql supabase/functions/conectar-whatsapp/meta.js
      supabase/functions/conectar-whatsapp/modelos.js supabase/functions/conectar-whatsapp/index.ts
      supabase/functions/enviar-notificacoes/remetente.js supabase/67_whatsapp_conferir.sql
      supabase/functions/enviar-notificacoes/conferir.js supabase/functions/enviar-notificacoes/index.ts"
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
      sql)  bash tests/rodar.sh whatsapp_proprio.test.sql >>"$SAIDA" 2>&1 || passou=0 ;;
      sql67) bash tests/rodar.sh whatsapp_conferir.test.sql >>"$SAIDA" 2>&1 || passou=0 ;;
      node) node tests/whatsapp-proprio.test.mjs >>"$SAIDA" 2>&1 || passou=0 ;;
      tela) node tests/whatsapp-proprio-tela.test.mjs >>"$SAIDA" 2>&1 || passou=0 ;;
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

SQL=supabase/65_whatsapp_proprio.sql
META=supabase/functions/conectar-whatsapp/meta.js
MOD=supabase/functions/conectar-whatsapp/modelos.js
BORDA=supabase/functions/conectar-whatsapp/index.ts
REM=supabase/functions/enviar-notificacoes/remetente.js
SQL67=supabase/67_whatsapp_conferir.sql
CONF=supabase/functions/enviar-notificacoes/conferir.js
WORKER=supabase/functions/enviar-notificacoes/index.ts

echo "O banco"
troca $SQL "and v.papel in ('dono','admin'))" "and v.papel in ('dono','admin','recepcao'))" \
  && rodar "a recepção vê e conecta o WhatsApp (decisão de quem paga a conta da Meta)" sql
troca $SQL "           'numero', c.numero," "           'numero', c.numero, 'token', c.token," \
  && rodar "o estado que vai para o painel leva a chave" sql
troca $SQL "   where c.estado = 'ativo' and cardinality(c.modelos) > 0" "   where cardinality(c.modelos) > 0" \
  && rodar "conexão caída continua mandando pelo número do salão" sql
troca $SQL "              and n.remetente is null)" "              )" \
  && rodar "a franquia do plano conta a mensagem que o salão pagou" sql
troca $SQL "              where phone_number_id = btrim(p_telefone) and salao_id <> p_salao) then" \
           "              where false) then" \
  && rodar "o mesmo número conectado em dois salões (a cliente de um recebe o nome do outro)" sql
troca $SQL "revoke all on table public.whatsapp_conexoes from public, anon, authenticated;" \
           "grant select on table public.whatsapp_conexoes to authenticated;" \
  && rodar "a tabela das chaves aberta para quem tem login" sql
troca $SQL "     set modelos = case when v_erro is null then v_mod else modelos end," \
           "     set modelos = v_mod," \
  && rodar "o erro da Meta apaga a lista de modelos aprovados" sql

echo ""
echo "A conversa com a Meta (borda)"
troca $META "  if (!coexistencia) {" "  if (true) {" \
  && rodar "o número do celular é registrado (sairia do WhatsApp Business do aparelho)" node
troca $META "    ? numeros.find((x) => String(x.id) === pedido)" \
            "    ? (numeros.find((x) => String(x.id) === pedido) || { id: pedido })" \
  && rodar "a borda aceita o número que o navegador inventar" node
troca $META "    } else if (status === 'APPROVED' && categoria === 'UTILITY') {" "    } else if (status === 'APPROVED') {" \
  && rodar "modelo aprovado como Marketing passa a valer (8 vezes mais caro)" node
troca $META "    if (!x.nosso && corpo && corpo.text !== m.texto) {" "    if (false) {" \
  && rodar "modelo de mesmo nome e outro texto passa a valer (data no lugar do horário)" node
troca $META "    if (alvos.size !== 1) {" "    if (alvos.size === 0) {" \
  && rodar "com duas contas liberadas, a borda escolhe uma sozinha" node
troca $MOD "Até breve!" "Até logo!" \
  && rodar "o texto de um modelo do salão diferente do MODELOS.md" node
troca $MOD "  return MODELOS_DO_SALAO.filter((m) => m.grupo === 'agenda' || (restaurante && m.grupo === 'pedidos'));" \
           "  return MODELOS_DO_SALAO;" \
  && rodar "o salão recebe os modelos de pedido do restaurante" node
troca $BORDA "        return responder({ erro: mensagemDaFalha(r) }, 502);" \
             "        return responder({ erro: mensagemDaFalha(r), detalhe: r.token }, 502);" \
  && rodar "a resposta da borda leva a chave do salão" node
troca $BORDA "        console.error('conectar-whatsapp: a Meta recusou', r.etapa, r.codigo ?? '');" \
             "        console.error('conectar-whatsapp: a Meta recusou', r.etapa, r.codigo ?? '', code);" \
  && rodar "o log da borda leva o código da Meta" node

echo ""
echo "Por qual número sai (worker)"
troca $REM "  if (c && alvo.modelo && Array.isArray(c.modelos) && c.modelos.includes(alvo.modelo)) {" \
           "  if (c && alvo.modelo) {" \
  && rodar "sai pelo salão o modelo que a Meta não aprovou lá" node
troca $REM "  return { r: await tentar(padrao), de: padrao, caiu: diz };" "  return { r, de, caiu: diz };" \
  && rodar "o número do salão falhou e a cliente fica sem o lembrete na hora" node
troca $REM "  if (/^132\d{3}\$/.test(c)) return 'modelo';" "  if (/^132/.test(c)) return 'modelo';" \
  && rodar "qualquer código começado em 132 tira o modelo da lista" node
troca $REM "export const CONEXAO_CAIU = ['190', '10', '200', '131031', '131042', '131045', '133010', '368'];" \
           "export const CONEXAO_CAIU = ['190', '10', '200', '131031', '131045', '133010', '368'];" \
  && rodar "o cartão recusado não derruba a conexão (o worker insistiria no número do salão)" node

troca $REM "  avisar('o número do salão recusou (' + diz + '), vai pelo AgendaPro', r.codigo);" "" \
  && rodar "o código que a Meta deu pelo número do salão some do log" node

echo ""
echo "O servidor confere sozinho (67 e conferir.js)"
troca $SQL67 "     set conferido_em = now()" "     set conferido_em = c.conferido_em" \
  && rodar "a vez não fica marcada (o mesmo salão conferido a cada 15 segundos)" sql67
troca $SQL67 "     where (c.conectado_em is null or c.conectado_em < now() - interval '5 minutes')" "     where true" \
  && rodar "o servidor confere junto com o painel na hora de conectar (modelo criado em dobro)" sql67
troca $SQL67 "       and ((c.estado = 'aguardando'" "       and ((c.estado in ('aguardando', 'erro')" \
  && rodar "a conexão com erro é conferida (voltaria a valer sem o dono conectar de novo)" sql67
troca $SQL67 "     limit greatest(1, least(coalesce(p_limite, 1), 5))" "     limit greatest(1, coalesce(p_limite, 1))" \
  && rodar "o worker pode pegar todos os salões de uma vez" sql67
troca $SQL67 "                  where salao_id = p_salao and waba_id = p_waba" "                  where salao_id = p_salao" \
  && rodar "a resposta da conta velha vale para a conta nova" sql67
troca $SQL67 "                    and estado in ('aguardando', 'ativo')) then" "                    ) then" \
  && rodar "a conferência tira a conexão do erro sozinha" sql67
troca $SQL67 "grant execute on function public.whatsapp_para_conferir(int) to service_role;" "" \
  && rodar "o worker não alcança a fila da conferência (42501 em produção)" sql67
troca $SQL67 "revoke all on function public.whatsapp_para_conferir(int) from public, anon, authenticated;" \
             "grant execute on function public.whatsapp_para_conferir(int) to authenticated;" \
  && rodar "quem tem login lê a chave do salão pela fila da conferência" sql67
troca $CONF "  if (CONEXAO_CAIU.includes(String(s.codigo))) {" "  if (true) {" \
  && rodar "a Meta fora do ar derruba a conexão do salão" node
troca $CONF "  if (CONEXAO_CAIU.includes(String(s.codigo))) {" "  if (false) {" \
  && rodar "a chave caída não vira erro (o worker insistiria no número do salão)" node
troca $CONF "      p_modelos: s.aprovados, p_pendentes: s.aguardando.length });" "      p_modelos: s.aprovados, p_pendentes: 0 });" \
  && rodar "mensagem em análise não apressa a próxima conferência" node
troca $CONF "  const base = { salao: c.salao_id };" "  const base = { salao: c.salao_id, token: c.token };" \
  && rodar "o resumo que vai para o log leva a chave do salão" node
troca $CONF "  try { fila = await rpc('whatsapp_para_conferir', { p_limite: 1 }); }" \
            "  try { fila = await rpc('whatsapp_para_conferir', { p_limite: 5 }); }" \
  && rodar "o worker pega mais de um salão por volta" node
troca $WORKER "    if (Date.now() < ate - 6_000) {" "    if (true) {" \
  && rodar "a conferência roda mesmo sem folga no relógio (atrasa a volta seguinte)" node

echo ""
echo "O cartão no painel"
troca app.html "  if(!/(^|\.)facebook\.com\$/.test(host)) return;" "  if(false) return;" \
  && rodar "a tela aceita a mensagem de qualquer site como se fosse da Meta" tela
troca app.html "      coexistencia: s.evento !== 'FINISH'," "      coexistencia: false," \
  && rodar "o número do celular vai como número novo (a borda o tiraria do aparelho)" tela
troca app.html "  if(!['dono','admin'].includes(meuPapel())) return false;" "" \
  && rodar "a recepção vê o botão" tela
troca app.html "  return (c.saloesTeste || []).some(x => x && (x === sl.slug || x === sl.id));" "  return true;" \
  && rodar "todo salão vê o botão antes de a Meta aprovar o app" tela
troca app.html "      extras: { setup: {}, featureType: c.recurso || 'whatsapp_business_app_onboarding' }," \
               "      extras: { setup: {}, featureType: c.recurso || 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' }," \
  && rodar "a janela da Meta volta para a versão 3" tela
troca app.html "      response_type: 'code'," "      response_type: 'token'," \
  && rodar "a janela devolve um token ao navegador em vez do código" tela
troca app.html "  if(!whatsSalaoVisivel() || emSuporte()){ pintarWhatsSalao(); return; }" \
               "  if(!whatsSalaoVisivel()){ pintarWhatsSalao(); return; }" \
  && rodar "o modo suporte pergunta ao banco o que ele não mostra à plataforma" tela
troca app.html $'    carregarFacebook().catch(() => {});\n    return;\n  }\n  if(e.estado === \'erro\'){' \
               $'    return;\n  }\n  if(e.estado === \'erro\'){' \
  && rodar "o SDK da Meta só baixa depois do toque (o bloqueador de pop-up engoliria a janela)" tela

troca app.html "  const peloSalao = WS.salao === salaoAtual && !!WS.estado" "  const peloSalao = false && WS.salao === salaoAtual && !!WS.estado" \
  && rodar "o aviso diz \"número do AgendaPro\" com o número do salão ligado" tela
troca app.html "    saindo = avisoWhatsUltimo.salao === salaoAtual && avisoWhatsUltimo.saindo;" "    saindo = false;" \
  && rodar "tocar num ajuste faz o aviso dizer que nada saiu" tela
troca app.html "        : n.remetente ? 'pelo número do salão'" "        : n.remetente ? ''" \
  && rodar "o histórico não diz que saiu pelo número do salão" tela

echo ""
echo "$morta morreram, $viva sobreviveram, $perdida não rodaram"
[ $viva -eq 0 ] && [ $perdida -eq 0 ]
