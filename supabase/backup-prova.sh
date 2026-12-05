#!/usr/bin/env bash
# ===========================================================================
# AgendaPro — a prova de toda noite: a cópia destranca e volta inteira
#
#   BACKUP_SENHA=... bash supabase/backup-prova.sh agendapro-DIA.dump.gpg URL-DE-UM-BANCO-VAZIO
#
# Quem roda isto todo dia é o .github/workflows/backup.yml, logo depois de
# guardar a cópia, num Postgres descartável da própria máquina do GitHub. O
# tests/backup.test.sh roda o mesmo caminho na bancada.
#
# ── POR QUE EXISTE ─────────────────────────────────────────────────────────
# Backup que nunca foi restaurado é esperança, não backup. O backup.sh
# confere que a cópia tem as tabelas da agenda, mas só restaurando dá para
# saber que o arquivo abre com a senha guardada no GitHub e que os dados
# voltam. Esta prova faz isso toda noite, com a cópia de verdade.
#
# ── O QUE ELA PROVA ────────────────────────────────────────────────────────
#   1. a cópia destranca com a BACKUP_SENHA;
#   2. restaurada num banco vazio, CADA tabela do sistema (public) e as
#      contas de login (auth.users e auth.identities) voltam com o mesmo
#      número de linhas que está dentro da cópia (contadas no próprio arquivo,
#      e não no banco do ar, que pode ter mudado no meio do caminho);
#   3. tem salão e tem conta de login (uma cópia vazia não passa).
# O que o banco de teste não tem do Supabase (os papéis anon e authenticated,
# as regras de acesso, as tabelas internas do login e das fotos) pode dar
# aviso na restauração: os avisos são contados, mas não reprovam. Quem reprova
# é dado do sistema que não voltou.
#
# ⚠ O REGISTRO DESTA PROVA É PÚBLICO enquanto o repositório for público: quem
# abre a corrida no GitHub lê tudo o que sai aqui. Por isso sai só o que não
# diz nada do negócio: nome de tabela e "voltou" ou "não voltou". Nem quantos
# salões e clientes, nem o texto dos avisos (um erro do Postgres pode citar o
# valor de uma linha, como o telefone de uma cliente).
#
# Nada aqui mexe no banco do ar: ele nem é usado.
# ===========================================================================
set -euo pipefail

ARQUIVO="${1:-}"; ALVO="${2:-}"
if [ -z "$ARQUIVO" ] || [ -z "$ALVO" ] || [ -z "${BACKUP_SENHA:-}" ]; then
  echo "::error::Uso: BACKUP_SENHA=... bash supabase/backup-prova.sh arquivo.dump.gpg URL-de-um-banco-vazio" >&2
  exit 1
fi
TMP="$(mktemp -d)"
# A cópia aberta não sobrevive ao script, dê certo ou dê errado.
trap 'rm -rf "$TMP"' EXIT

# 1. Destrancar. A senha entra pelo descritor 3, e não na linha de comando.
if ! gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
         --output "$TMP/banco.dump" --decrypt "$ARQUIVO" 3<<<"$BACKUP_SENHA" 2>"$TMP/gpg.txt"; then
  echo "::error::A cópia NÃO destrancou com a BACKUP_SENHA guardada no GitHub. Sem a senha certa, nenhuma cópia abre: confira o segredo BACKUP_SENHA." >&2
  exit 1
fi

# 2. O que o Supabase já tem antes de qualquer tabela: as extensões (no
#    esquema `extensions`, como lá, quando a cópia fala nele) e os papéis
#    que as regras citam. Sem a extensão, a tabela que usa uma função dela no
#    valor padrão não seria criada, e os dados dela não voltariam.
pg_restore --schema-only --file="$TMP/esquema.sql" "$TMP/banco.dump"
EXT=public
grep -q 'extensions\.' "$TMP/esquema.sql" && EXT=extensions
psql "$ALVO" -q -v ON_ERROR_STOP=1 >/dev/null <<SQL
set client_min_messages = warning;
do \$\$
declare r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'authenticator',
                           'supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin',
                           'dashboard_user'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end \$\$;
create schema if not exists $EXT;
create extension if not exists pgcrypto with schema $EXT;
create extension if not exists "uuid-ossp" with schema $EXT;
create extension if not exists btree_gist with schema $EXT;
SQL

# 3. Restaurar. Os avisos vão para um arquivo e são contados abaixo.
set +e
pg_restore --no-owner --no-privileges --dbname="$ALVO" "$TMP/banco.dump" 2>"$TMP/avisos.txt"
set -e
avisos=$(grep -c '^pg_restore: error' "$TMP/avisos.txt" || true)

# 4. Quantas linhas cada tabela tem DENTRO da cópia: os dados vão em blocos
#    `COPY tabela ... FROM stdin;`, uma linha por registro, até o `\.`.
pg_restore --data-only --file=- "$TMP/banco.dump" \
  | awk '/^COPY / { tab = $2; n = 0; dentro = 1; next }
         dentro && $0 == "\\." { print tab "\t" n; dentro = 0; next }
         dentro { n++ }' > "$TMP/esperado.tsv"
tabelas=$(wc -l < "$TMP/esperado.tsv")
if [ "$tabelas" -eq 0 ]; then
  echo "::error::A cópia destrancou, mas não tem dado nenhum dentro." >&2
  exit 1
fi

# 5. E quantas voltaram, tabela por tabela: as do sistema e as do login.
#    As outras tabelas internas do Supabase (auth e storage) não reprovam: o
#    banco de teste não é um Supabase, e num projeto novo elas já existem.
grep -P '^(public\.|auth\.(users|identities)\t)' "$TMP/esperado.tsv" > "$TMP/conferir.tsv" || true
conferidas=$(wc -l < "$TMP/conferir.tsv")
faltou=""
while IFS=$'\t' read -r tab n; do
  volta=$(psql "$ALVO" -tAq -c "select count(*) from $tab" 2>/dev/null || echo "sem a tabela")
  [ "$volta" = "$n" ] || faltou="$faltou $tab"
done < "$TMP/conferir.tsv"
if [ -n "$faltou" ]; then
  echo "::error::A cópia destrancou, mas estas tabelas não voltaram inteiras na restauração:$faltou ($avisos avisos na restauração)." >&2
  exit 1
fi
for t in public.saloes auth.users; do
  if ! grep -qP "^$t\t[1-9]" "$TMP/conferir.tsv"; then
    echo "::error::A cópia não tem nenhuma linha em $t: uma cópia vazia não é backup." >&2
    exit 1
  fi
done

echo "Prova da cópia: destrancou com a senha e restaurou num banco de teste."
echo "  As $conferidas tabelas do sistema e do login voltaram com as mesmas linhas que estão na cópia."
if [ "$avisos" -gt 0 ]; then
  echo "  $avisos avisos ignorados (permissões e regras do Supabase que o banco de teste não tem; não são dados)."
fi
