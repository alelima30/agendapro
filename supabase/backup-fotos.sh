#!/usr/bin/env bash
# ===========================================================================
# AgendaPro — as fotos e os vídeos, trancados com a mesma senha do banco
#
#   SUPABASE_DB_URL=... BACKUP_SENHA=... bash supabase/backup-fotos.sh [pasta]
#
# Quem roda isto é o .github/workflows/backup.yml: aos domingos, e sempre que
# alguém roda o backup no botão. Restaurar está no supabase/BACKUP.md.
#
# ── POR QUE EXISTE ─────────────────────────────────────────────────────────
# A cópia do banco (backup.sh) leva só o REGISTRO das fotos: os arquivos
# (logo, capa, fotos dos serviços, fotos e vídeos da galeria) moram no
# Storage do Supabase, fora do banco. Se o projeto se perdesse, cada salão
# teria de mandar tudo de novo.
#
# ── COMO ───────────────────────────────────────────────────────────────────
# A lista sai do próprio banco (storage.objects), com o SUPABASE_DB_URL que o
# backup já usa. Os arquivos vêm pelo endereço PÚBLICO do balde, o mesmo que
# o link de agendamento usa para mostrar as fotos: o balde `salao` é público.
# Por isso não precisa de chave nova nenhuma. Balde que um dia for privado
# fica de fora, com um aviso (aí sim precisaria de chave).
#
# ── POR QUE UMA VEZ POR SEMANA, E NÃO TODO DIA ─────────────────────────────
# Cada cópia BAIXA todas as fotos do Supabase, e o plano grátis tem uma
# franquia de transferência por mês: a mesma que serve as fotos para as
# clientes no link. Baixar tudo todo dia gastaria essa franquia à toa, já que
# foto muda pouco. E passou de FOTOS_TETO_MB (1,5 GB), para sem baixar nada.
#
# ⚠ O registro da corrida é público enquanto o repositório for: aqui sai só
# quantos arquivos e o tamanho, nunca o nome de um arquivo.
# ===========================================================================
set -euo pipefail
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# O endereço do projeto é o do config.js, que já é público (é ele que o
# navegador usa): a linha `url: '...'`, e SÓ ela. ⚠ O comentário do topo do
# config.js mostra um endereço de EXEMPLO (https://xxxxxxxx.supabase.co), e
# a primeira versão deste script pegou o primeiro endereço do arquivo, que
# era esse: as 64 fotos falharam na primeira corrida de verdade.
# SUPABASE_URL troca, para a bancada de testes. `--endereco` só mostra qual
# endereço seria usado (o tests/backup.test.sh confere com o do config.js).
BASE="${SUPABASE_URL:-$(grep -oP "^\s*url\s*:\s*'\Khttps://[a-z0-9]+\.supabase\.co(?=')" "$RAIZ/config.js" | head -1 || true)}"
if [ "${1:-}" = "--endereco" ]; then echo "$BASE"; exit 0; fi
if [ -z "$BASE" ] || [[ "$BASE" == *xxxxxxxx* ]]; then
  echo "::error::Não achei o endereço do projeto na linha url do config.js (url: 'https://....supabase.co')." >&2
  exit 1
fi

if [ -z "${SUPABASE_DB_URL:-}" ] || [ -z "${BACKUP_SENHA:-}" ]; then
  echo "::error::Faltam SUPABASE_DB_URL e/ou BACKUP_SENHA (supabase/BACKUP.md diz onde achar)." >&2
  exit 1
fi
if [ "${#BACKUP_SENHA}" -lt 16 ]; then
  echo "::error::A BACKUP_SENHA precisa de pelo menos 16 caracteres." >&2
  exit 1
fi
TETO_MB="${FOTOS_TETO_MB:-1500}"

SAIDA="${1:-saida}"
DIA="${DIA:-$(TZ=America/Sao_Paulo date +%Y-%m-%d)}"
mkdir -p "$SAIDA"
SAIDA="$(cd "$SAIDA" && pwd)"
TMP="$(mktemp -d)"
# As fotos soltas não sobrevivem ao script: sai só o pacote trancado.
trap 'rm -rf "$TMP"' EXIT

# A lista: balde, nome, se o balde é público e o tamanho. O tamanho vem do
# `metadata` do Storage; o `to_jsonb` não quebra num banco sem essa coluna.
psql "$SUPABASE_DB_URL" -tAq -F $'\t' -v ON_ERROR_STOP=1 -c "
  select o.bucket_id, o.name, b.public,
         coalesce((to_jsonb(o) -> 'metadata' ->> 'size')::bigint, 0)
    from storage.objects o join storage.buckets b on b.id = o.bucket_id
   where o.name is not null and o.name not like '%.emptyFolderPlaceholder'
   order by 1, 2" > "$TMP/lista.tsv"
total=$(grep -c . "$TMP/lista.tsv" || true)
if [ "$total" -eq 0 ]; then
  echo "Fotos e vídeos de $DIA: nenhum arquivo no Storage ainda. Nada a guardar."
  exit 0
fi
mb=$(awk -F'\t' '{ s += $4 } END { printf "%d", s / 1048576 }' "$TMP/lista.tsv")
if [ "$mb" -gt "$TETO_MB" ]; then
  echo "::error::As fotos e vídeos somam $mb MB, mais que o teto de $TETO_MB MB. Baixar tudo toda semana gastaria a franquia de transferência do Supabase: nada foi baixado. Fale com quem cuida do sistema para mudar o backup das fotos." >&2
  exit 1
fi

# Os nomes vão para o endereço codificados (espaço, acento) e são conferidos
# antes de virar caminho de arquivo: nada que suba de pasta (`..`) ou comece
# na raiz.
python3 -I - "$TMP/lista.tsv" > "$TMP/baixar.tsv" <<'PY'
import sys, urllib.parse
for linha in open(sys.argv[1], encoding='utf-8'):
    balde, nome, publico, tam = linha.rstrip('\n').split('\t')
    partes = nome.split('/')
    if nome.startswith('/') or any(p in ('', '.', '..') for p in partes) or '/' in balde or balde in ('', '.', '..'):
        print('\t'.join(['estranho', '', '', '']))
        continue
    print('\t'.join([publico, balde, nome,
                     urllib.parse.quote(balde, safe='') + '/' + urllib.parse.quote(nome, safe='/')]))
PY

mkdir -p "$TMP/fotos"
baixados=0; faltaram=0; privados=0; estranhos=0; motivo=""
while IFS=$'\t' read -r publico balde nome caminho; do
  if [ "$publico" = "estranho" ]; then estranhos=$((estranhos+1)); continue; fi
  if [ "$publico" != "t" ]; then privados=$((privados+1)); continue; fi
  destino="$TMP/fotos/$balde/$nome"
  mkdir -p "$(dirname "$destino")"
  rc=0
  codigo=$(curl -sS --retry 3 --retry-delay 2 --max-time 180 -o "$destino" -w '%{http_code}' \
                "$BASE/storage/v1/object/public/$caminho" </dev/null 2>/dev/null) || rc=$?
  if [ "$rc" -eq 0 ] && [ "$codigo" = "200" ]; then
    baixados=$((baixados+1))
  else
    rm -f "$destino"; faltaram=$((faltaram+1))
    # O motivo da primeira falha (sem o nome do arquivo): é o que diz se foi
    # o endereço, a rede ou o arquivo que não está lá.
    if [ -z "$motivo" ]; then
      if [ "$rc" -ne 0 ] && { [ -z "$codigo" ] || [ "$codigo" = "000" ]; }; then
        motivo="não conectou em ${BASE#*://} (erro $rc do curl)"
      else
        motivo="o Storage respondeu HTTP $codigo"
      fi
    fi
  fi
done < "$TMP/baixar.tsv"

if [ "$baixados" -eq 0 ]; then
  if [ "$privados" -eq "$total" ]; then
    echo "::error::As $total fotos e vídeos estão num balde privado: copiar precisaria de uma chave. Nada foi guardado." >&2
  else
    echo "::error::Nenhuma das $total fotos e vídeos veio do Storage ($motivo). Nada foi guardado." >&2
  fi
  exit 1
fi
[ "$faltaram" -eq 0 ]  || echo "::warning::$faltaram arquivo(s) não vieram ($motivo). Se foi 404, o registro existe no banco, mas o arquivo não estava no Storage."
[ "$privados" -eq 0 ]  || echo "::warning::$privados arquivo(s) estão num balde privado e ficaram de fora (precisariam de uma chave)."
[ "$estranhos" -eq 0 ] || echo "::warning::$estranhos arquivo(s) com nome inválido ficaram de fora."

# Um pacote só, trancado com a BACKUP_SENHA (pelo descritor 3, e não na linha
# de comando). Foto e vídeo já vêm comprimidos: comprimir de novo é tempo à toa.
tamanho=$(du -sh "$TMP/fotos" | cut -f1)
tar -C "$TMP" -cf - fotos \
  | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
        --symmetric --cipher-algo AES256 --compress-algo none \
        --output "$SAIDA/agendapro-fotos-$DIA.tar.gpg" 3<<<"$BACKUP_SENHA"
echo "Fotos e vídeos de $DIA: $baixados de $total arquivos, $tamanho."
echo "Trancadas: $SAIDA/agendapro-fotos-$DIA.tar.gpg"
