# Backup do banco — a cópia de toda noite

Todo dia às **03:17 (Brasília)** o GitHub copia o banco do AgendaPro, confere
que a cópia tem os dados da agenda, **tranca com a sua senha** e guarda por
**30 dias**. Quem faz é o `.github/workflows/backup.yml`, rodando o
`supabase/backup.sh`. O `tests/backup.test.sh` prova a ida e a volta.

O que entra: tudo do sistema (`public`: salões, agenda, clientes, serviços,
assinaturas…), as contas de login (`auth`) e o registro das fotos
(`storage`). Os **arquivos** das fotos e vídeos têm uma cópia à parte, uma
vez por semana (veja **As fotos e vídeos**, abaixo).

**E toda noite a cópia é provada:** logo depois de guardar, o robô destranca
a cópia com a sua senha e restaura num banco de teste, descartável, dentro da
própria máquina do GitHub. Confere que cada tabela volta com as mesmas linhas
que estão na cópia. O banco do ar não é tocado. Se a prova falhar, a corrida
fica vermelha e o GitHub manda e-mail. Quem faz é o
`supabase/backup-prova.sh`.

## Ligar (uma vez)

1. **O endereço do banco.** No Supabase, botão **Connect** (no alto) →
   **Connection String** → escolha **Session pooler** → copie o endereço.
   Ele termina em `pooler.supabase.com:5432/postgres` e tem `[YOUR-PASSWORD]`
   no meio: troque pela senha do banco.
   - Não lembra a senha, ou ela tem `?`, `#`, `/` ou `@`? Troque em
     **Database → Settings → Reset database password** (link direto:
     `supabase.com/dashboard/project/SEU-PROJETO/database/settings`). Use **só
     letras e números**: esses caracteres quebram o endereço. O site e o link
     não usam essa senha; trocar não derruba nada.
   - ⚠ Use o **Session pooler**, não o *Direct connection*: no plano grátis, o
     direto não é alcançado pelas máquinas do GitHub.
2. **No GitHub**, no repositório `agendapro`: **Settings → Secrets and
   variables → Actions → New repository secret**, e crie dois:
   - `SUPABASE_DB_URL` → o endereço do passo 1, com a senha;
   - `BACKUP_SENHA` → uma frase sua, com **16 caracteres ou mais**.
     **Guarde essa frase num lugar seguro.** Sem ela, nenhuma cópia abre — nem
     para quem a baixar, nem para você.
3. **Testar agora:** **Actions → Backup do banco → Run workflow**. Em um ou dois
   minutos fica verde, e a cópia aparece embaixo, em **Artifacts**, como
   `backup-AAAA-MM-DD`.

Nunca cole o endereço do banco nem a senha numa conversa: eles vão só nos
segredos do GitHub.

Se uma noite falhar, o GitHub manda um e-mail para você.

## Onde estão as cópias

**Actions → Backup do banco →** clique na corrida do dia → **Artifacts →
backup-AAAA-MM-DD**. Baixa um `.zip` com o arquivo
`agendapro-AAAA-MM-DD.dump.gpg` dentro — trancado.

Na mesma corrida, o passo **"Provar que a cópia volta"** mostra o resultado
da prova da noite.

## As fotos e vídeos

Aos **domingos** (e sempre que alguém roda o backup no botão **Run
workflow**), o robô baixa todas as fotos e vídeos do Storage (logo, capa,
fotos dos serviços, galeria), tranca num pacote só com a **mesma senha** do
backup e guarda por **35 dias**, em **Artifacts → fotos-AAAA-MM-DD** (o
arquivo `agendapro-fotos-AAAA-MM-DD.tar.gpg`). Quem faz é o
`supabase/backup-fotos.sh`.

- **Por que uma vez por semana:** cada cópia baixa todas as fotos do
  Supabase, e o plano grátis tem uma franquia de transferência por mês, a
  mesma que mostra as fotos para as clientes no link. Foto muda pouco; baixar
  tudo todo dia gastaria essa franquia à toa. Se as fotos passarem de 1,5 GB,
  a cópia para sem baixar nada e avisa.
- **Não precisa de chave nova:** o balde das fotos é público (é o que o link
  de agendamento usa), e a lista dos arquivos sai do banco, com o mesmo
  `SUPABASE_DB_URL`.

Para restaurar as fotos (trabalho técnico, junto de quem cuida do sistema):

```bash
# Destrancar e abrir o pacote (pede a BACKUP_SENHA)
gpg --decrypt agendapro-fotos-AAAA-MM-DD.tar.gpg | tar -xf -
```

Sai uma pasta `fotos/salao/` com uma pasta por salão, no mesmo caminho que
o Storage usa. Num projeto novo, crie o balde `salao` (o `00_tudo.sql` cria)
e envie as pastas para ele mantendo os mesmos caminhos: o banco já aponta
para eles.

## Restaurar

Restaurar é trabalho técnico e mexe no banco de verdade: faça junto de quem
cuida do sistema, com o arquivo e a senha na mão. O caminho:

```bash
# 1. Destrancar (pede a BACKUP_SENHA)
gpg --output banco.dump --decrypt agendapro-AAAA-MM-DD.dump.gpg

# 2. Ver o que tem dentro
pg_restore --list banco.dump | less
```

**Recuperar algo apagado** (um salão, uns horários) — o caso mais comum:
restaure a cópia num banco **à parte** (um projeto novo e vazio do Supabase,
ou um Postgres local), e de lá copie só as linhas que faltam para o banco de
verdade. Nunca restaure por cima do banco que está no ar.

```bash
pg_restore --no-owner --no-privileges --schema=public \
  --dbname="ENDEREÇO-DO-BANCO-À-PARTE" banco.dump
```

**Perdeu o projeto inteiro:**
1. Crie um projeto novo no Supabase.
2. Restaure o sistema: o comando acima, com o endereço do projeto novo. Os
   gatilhos são criados depois dos dados — nenhum WhatsApp sai na restauração.
3. As contas de login:
   `pg_restore --no-owner --data-only --schema=auth -t users -t identities --dbname="..." banco.dump`
4. Cole o `00_tudo.sql` (recria permissões e regras) e rode o `CONFERIR.sql`.
5. Só então ligue o WhatsApp (`LIGAR-WHATSAPP.sql`) e troque a URL e a chave no
   `config.js` para as do projeto novo.
