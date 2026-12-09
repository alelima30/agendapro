#!/usr/bin/env bash
# ===========================================================================
#  Quebrar de propósito o boneco da conta, no topo do link (agendar.html e
#  estilo.css). Uma regra por vez.
#
#    bash tests/bancada/subir.sh        (noutro terminal)
#    bash tests/mutacoes-conta-topo.sh
#
#  Cada mutação que sobreviver é um jeito de a porta para a conta sumir, de
#  a cliente logada não ver que está logada, ou de o menu da conta prender
#  a tela, sem teste nenhum acusar.
# ===========================================================================
set -u
cd "$(dirname "$0")/.."
export PLAYWRIGHT=${PLAYWRIGHT:-/opt/node22/lib/node_modules/playwright}
export PGHOST=${PGHOST:-/tmp} PGPORT=${PGPORT:-5444} PGUSER=${PGUSER:-postgres}

ARQS="agendar.html estilo.css app.html sw.js"
for a in $ARQS; do cp "$a" "/tmp/mct-$(basename "$a")"; done
restaurar(){
  for a in $ARQS; do cp "/tmp/mct-$(basename "$a")" "$a"; done
  bash versao.sh >/dev/null 2>&1
}
trap restaurar EXIT

viva=0; morta=0; perdida=0
rodar(){
  bash versao.sh >/dev/null 2>&1
  if node tests/conta-topo.test.mjs >/tmp/mct-saida.txt 2>&1; then
    echo "  ✗ SOBREVIVEU — $1"; viva=$((viva+1))
  else
    echo "  ✓ morreu — $1  ($(grep -c '✗' /tmp/mct-saida.txt) reprovações)"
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

echo "1. com foto de capa, o topo some de novo"
troca estilo.css \
  "body.capa-com-foto[data-passo=\"capa\"] .cabeca{
  height:0; padding:0; border-bottom:none; background:transparent !important; z-index:20;
}" \
  "body.capa-com-foto[data-passo=\"capa\"] .cabeca{ display:none }" \
  && rodar "no salão com foto, nenhuma porta para a conta"

echo "2. sem ninguém conhecido, a etiqueta de texto volta"
troca agendar.html \
  "    eu.innerHTML = (window.ico ? ico('usuario') : '') + '<span class=\"so-leitor\">Entrar</span>';" \
  "    eu.textContent = 'Entrar';" \
  && rodar "nada de boneco, como antes"

echo "3. a inicial escrita dentro do botão"
troca agendar.html \
  "    eu.innerHTML = \`<span class=\"eu-ini\" data-ini=\"\${escapar(nome.charAt(0).toUpperCase())}\" aria-hidden=\"true\"></span>\`" \
  "    eu.innerHTML = \`<span class=\"eu-ini\" aria-hidden=\"true\">\${escapar(nome.charAt(0).toUpperCase())}</span>\`" \
  && rodar "o nome do botão vira MMaria"

echo "4. a inicial perde a cor do salão"
troca estilo.css \
  "  background:var(--tinta); color:var(--tinta-txt); font-weight:700; font-size:15px; line-height:1;" \
  "  background:var(--borda); color:var(--txt); font-weight:700; font-size:15px; line-height:1;" \
  && rodar "a inicial de outra cor"

echo "5. logada, o toque vai direto aos horários (sem menu)"
troca agendar.html \
  "  if(menu && !menu.hidden) return fecharMenuEu();
  abrirMenuEu();" \
  "  return irPara('meus');" \
  && rodar "sem menu, sem Sair à mão"

echo "6. o menu abre em cima do botão"
troca agendar.html \
  "  menu.style.top = (r.bottom - cab.top + 6) + 'px';" \
  "  menu.style.top = '0px';" \
  && rodar "o menu cobre o botão que o fecharia"

echo "7. Esc não fecha o menu"
troca agendar.html \
  "document.addEventListener('keydown', e => { if(e.key === 'Escape') fecharMenuEu(); });" \
  "void 0;" \
  && rodar "Esc não fecha"

echo "8. toque fora não fecha o menu"
troca agendar.html \
  "  if(caminho.includes(menu) || caminho.includes(document.getElementById('btEu'))) return;" \
  "  return;" \
  && rodar "o menu fica aberto por cima da página"

echo "9. a lembrada só no aparelho não é convidada a entrar"
troca agendar.html \
  "  if(!logada() && NA_NUVEM) itens.push(['conta', 'usuario', 'Entrar na minha conta']);" \
  "  void 0;" \
  && rodar "os horários dela ficam só neste celular"

echo "10. Sair pelo menu sai sem perguntar"
troca agendar.html \
  "  await sair();" \
  "  await deixarEsteAparelho();" \
  && rodar "um toque errado e a conta sai do aparelho"

echo
echo "morreram $morta · sobreviveram $viva · não rodaram $perdida"
[ "$viva" -eq 0 ] && [ "$perdida" -eq 0 ]
