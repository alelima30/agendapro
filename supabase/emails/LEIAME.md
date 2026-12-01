# Modelos de e-mail do AgendaPro

Os e-mails que o Supabase manda: "Esqueci a senha" e a confirmação de cadastro.
Saem pelo Resend, com o remetente `contato@agendaprogestao.com.br`. Sem estes
modelos eles saem em inglês.

Sem o Resend (SMTP próprio), o Supabase só entrega para os e-mails da equipe do
projeto, e no máximo 2 por hora: o "Esqueci a senha" de um salão ou de uma
cliente simplesmente não chega.

## 1. O domínio no Resend (DNS no Registro.br)

No Resend, em **Domains**, o domínio `agendaprogestao.com.br`. Ele mostra os
registros para criar no Registro.br (domínio → **Editar zona** → **Nova
entrada**, e no fim **Salvar alterações**):

| Tipo | Nome | Conteúdo |
|---|---|---|
| TXT | `resend._domainkey` | o DKIM, copiado inteiro do Resend |
| CNAME | `rsend` | o que o Resend mostrar (ex.: `rsend-sae1.forge.rmta.net`) |
| CNAME | `send` | o que o Resend mostrar (ex.: `send.forge.rmta.net`) |
| TXT | `_dmarc` | `v=DMARC1; p=none;` |

No "Nome" vai só o pedaço da tabela: o Registro.br completa com
`.agendaprogestao.com.br`. Os registros do site (o `www` e os do GitHub Pages)
ficam como estão. Depois, **Verify** no Resend, até o domínio aparecer como
**Verified**.

## 2. A chave do Resend no Supabase

No Resend, em **API Keys**, uma chave nova (nome `AgendaPro Supabase`, acesso
**Sending access**, domínio `agendaprogestao.com.br`). Ela aparece uma vez só.

No Supabase, no projeto do **AgendaPro** (não no do PediHub) →
**Authentication → Emails → SMTP Settings** → ligar **Enable custom SMTP**:

| Campo | Valor |
|---|---|
| Sender email | `contato@agendaprogestao.com.br` |
| Sender name | `AgendaPro` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | a chave do Resend (começa com `re_`) |

A chave é segredo: vai só nesse campo do Supabase. Nunca no código, nunca na
conversa.

## 3. Os modelos

**Authentication → Emails → Templates**. Em cada modelo, troque o **Subject** e
cole o arquivo inteiro no **Message body**. Depois, **Save**.

| Modelo no Supabase | Subject | Arquivo |
|---|---|---|
| Reset password | `Redefinir sua senha do AgendaPro` | `redefinir-senha.html` |
| Confirm signup | `Confirme seu e-mail no AgendaPro` | `confirmar-cadastro.html` |

O sistema não manda os outros (Magic link, Change email, Invite).

### Por que o link da senha não é o `{{ .ConfirmationURL }}`

O link padrão é gasto no primeiro acesso, e o primeiro acesso nem sempre é da
pessoa: o antivírus do Outlook e do Hotmail abre o link para conferir, e ela
chega em "link inválido ou vencido". O link deste modelo,
`{{ .RedirectTo }}#token_hash={{ .TokenHash }}&type=recovery`, só leva o código
até a `nova-senha.html`, e ele é gasto quando ela toca em **Salvar** (ver
`abrirLinkDeSenha` no `dados.js`). O `tests/senha-link.test.mjs` monta o link a
partir deste arquivo: se o formato mudar aqui, o teste reprova.

## 4. Para onde o link devolve a pessoa

O `{{ .RedirectTo }}` é a `nova-senha.html` que o `dados.js` pede (com a volta
para o salão, quando foi a cliente que pediu pelo link). Ele só vale se estiver
na lista do Supabase. Em **Authentication → URL Configuration**:

- **Site URL**: `https://www.agendaprogestao.com.br`
- **Redirect URLs**: `https://www.agendaprogestao.com.br/**`

Fora da lista, o Supabase troca o endereço pelo Site URL, e o link cai na
página inicial em vez da tela de senha nova.

## 5. Testar

Em `www.agendaprogestao.com.br/entrar.html`, **Esqueci minha senha** com um
e-mail seu que não seja o da equipe do Supabase. Deve chegar em português, de
`contato@agendaprogestao.com.br`, e o botão deve abrir a tela de senha nova.
Se não chegar, veja a caixa de spam e, no Resend, a aba **Emails** (cada envio
aparece lá, com o motivo quando falha).

O modelo de confirmação só é usado se **Confirm email** estiver ligado
(Authentication → Sign In / Providers → Email). Desligado, o cadastro entra
direto e ele fica pronto para o dia em que for ligado.
