#!/usr/bin/env bash
# ===========================================================================
#  Quebrar de propósito os Termos de uso e a Política de privacidade
#  (termos.html, privacidade.html, empresa.js e os links das telas).
#  Uma regra por vez.
#
#    python3 -m http.server 8099 --directory .   (noutro terminal)
#    bash tests/mutacoes-termos-privacidade.sh
#
#  Cada mutação que sobreviver é um jeito de a página aparecer com "CNPJ: "
#  em branco, de um dado virar HTML, de o cadastro ou o login perderem o
#  caminho para as páginas, ou de a página afirmar algo que o sistema não faz
#  (é o endereço que a Meta vai ler para analisar o app).
# ===========================================================================
set -u
cd "$(dirname "$0")/.."
export PLAYWRIGHT=${PLAYWRIGHT:-/opt/node22/lib/node_modules/playwright}

ARQS="empresa.js termos.html privacidade.html criar.html entrar.html app.html conheca.html legal.css .github/workflows/backup.yml"
for a in $ARQS; do cp "$a" "/tmp/mtp-$(basename "$a")"; done
restaurar(){
  for a in $ARQS; do cp "/tmp/mtp-$(basename "$a")" "$a"; done
}
trap restaurar EXIT

viva=0; morta=0; perdida=0
rodar(){
  if node tests/termos-privacidade.test.mjs >/tmp/mtp-saida.txt 2>&1; then
    echo "  ✗ SOBREVIVEU — $1"; viva=$((viva+1))
  else
    echo "  ✓ morreu — $1  ($(grep -c '✗' /tmp/mtp-saida.txt) reprovações)"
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

echo "1. o bloco de um dado vazio deixa de sumir"
troca empresa.js \
  "      el.hidden = !tem;" \
  "      el.hidden = false;" \
  && rodar "a página mostra \"CNPJ: \" e \"E-mail: \" em branco"

echo "2. o dado da empresa entra como HTML"
troca empresa.js \
  "      } else {
        el.textContent = v;
      }" \
  "      } else {
        el.innerHTML = v;
      }" \
  && rodar "um <b> no CNPJ vira negrito de verdade"

echo "3. o WhatsApp sai sem formato"
troca empresa.js \
  "        el.textContent = zap(v);" \
  "        el.textContent = v;" \
  && rodar "aparece 5511963659620 em vez de (11) 96365-9620"

echo "4. o cadastro perde o aviso de que a pessoa concorda"
troca criar.html \
  "<p class=\"sob-botao\" id=\"aceiteTermos\">Ao continuar, você concorda com os" \
  "<p class=\"sob-botao\" id=\"aceiteTermos\">Ao continuar, você segue para os" \
  && rodar "quem cria a conta não fica sabendo dos Termos"

echo "5. o login volta a citar termos sem link"
troca entrar.html \
  "        Ao entrar, você concorda com os
        <a href=\"termos.html\" target=\"_blank\" rel=\"noopener\" style=\"color:inherit;display:inline-block;padding:13px 4px;margin:-13px 0\">Termos de uso</a> e a
        <a href=\"privacidade.html\" target=\"_blank\" rel=\"noopener\" style=\"color:inherit;display:inline-block;padding:13px 4px;margin:-13px 0\">Política de privacidade</a>." \
  "        Ao entrar você concorda com os termos de uso." \
  && rodar "o login fala de termos que ninguém consegue abrir"

echo "6. o rodapé do painel perde os links"
troca app.html \
  "proibidos.<br><a href=\"termos.html\"" \
  "proibidos.<br><a href=\"#\"" \
  && rodar "do painel não se chega aos Termos"

echo "7. a Privacidade promete um prazo de cópia que o backup não cumpre"
troca .github/workflows/backup.yml \
  "          retention-days: 35" \
  "          retention-days: 60" \
  && rodar "a página diz 35 dias e a cópia fica 60"

echo "8. a Privacidade passa a prometer promoção só a quem aceitou"
troca privacidade.html \
  "As promoções não vão para quem pediu para não receber" \
  "As promoções vão só para quem aceitou recebê-las e não vão para quem pediu para não receber" \
  && rodar "a página promete um consentimento que a ficha não pede"

echo "9. no escuro, o texto fica escuro"
troca legal.css \
  "    --txt:#F1F5F9; --txt2:#CBD5E1; --txt3:#94A3B8;
    --destaque:#16233F; --destaque-borda:#2B4377; --azul:#60A5FA;
  }
}" \
  "    --txt:#F1F5F9; --txt2:#475569; --txt3:#94A3B8;
    --destaque:#16233F; --destaque-borda:#2B4377; --azul:#60A5FA;
  }
}" \
  && rodar "no celular escuro, o texto some no fundo"

echo "10. a página de venda perde os links"
troca conheca.html \
  "<a href=\"privacidade.html\" style=\"color: inherit;" \
  "<a href=\"#privacidade\" style=\"color: inherit;" \
  && rodar "quem chega pelo anúncio não acha a Privacidade"

echo
echo "morreram $morta · sobreviveram $viva · não rodaram $perdida"
[ "$viva" -eq 0 ] && [ "$perdida" -eq 0 ]
