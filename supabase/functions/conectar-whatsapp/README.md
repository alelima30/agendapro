# O WhatsApp do próprio salão

Hoje toda mensagem automática sai do número do AgendaPro, com o nome do salão
no texto. Com o botão **Conectar meu WhatsApp** (Meu negócio → Notificações),
as mensagens para a cliente passam a sair do número do **próprio salão**, e o
celular do salão continua funcionando como sempre (a Meta chama isso de
"coexistência": o número fica no WhatsApp Business do aparelho e na API ao
mesmo tempo).

O caminho oficial é o **Cadastro Incorporado** da Meta (Embedded Signup): o
dono toca no botão, entra na conta dele na Meta, escolhe o número e confirma.
A janela devolve um código, que esta função troca pela chave do número, no
servidor. O navegador nunca vê chave nenhuma.

---

## Como funciona

| Peça | O que faz |
|---|---|
| `app.html` (cartão "WhatsApp do salão") | abre a janela da Meta e manda o código para esta função |
| `conectar-whatsapp/index.ts` | troca o código, confere o número na Meta, cria os modelos na conta do salão |
| `meta.js` | a conversa com a Graph API (testada no Node com uma Meta de mentira) |
| `modelos.js` | os 11 modelos da agenda (15 no restaurante), com o texto do `MODELOS.md` letra por letra |
| `65_whatsapp_proprio.sql` | guarda a conexão (a tabela não abre para o navegador) |
| `enviar-notificacoes/remetente.js` | decide, mensagem por mensagem, por qual número sai |

**O que sai por onde:** sai pelo número do salão a mensagem cujo modelo a Meta
já aprovou **na conta do salão**. Todo o resto sai pelo número do AgendaPro,
como sempre: os avisos para a equipe, os modelos ainda em análise, e tudo de
quem não conectou.

**Quando o número do salão falha**, a mesma mensagem sai na hora pelo número
do AgendaPro, e o banco fica sabendo:

- modelo pausado ou apagado na conta do salão (erros `132xxx`): só aquele
  modelo sai da lista;
- a conexão caiu (`190` chave vencida, `131042` cartão recusado, `131031`
  conta bloqueada, `10`/`200` sem permissão, `131045`/`133010` número não
  registrado, `368` bloqueio da Meta): nada mais sai pelo salão até o dono
  conectar de novo. O painel explica o motivo em português.

**A franquia:** a mensagem que sai pelo número do salão a Meta cobra **no
cartão do salão**, por isso ela não conta nas mensagens do plano. O plano
continua decidindo se o salão tem mensagem automática.

---

## O que já foi feito na Meta (dezembro de 2026)

No app **AgendaPro** (developers.facebook.com, ID do app `2013156989368071`):

1. **Verificação da empresa**: aprovada.
2. **Configurações → Básico**: domínio `agendaprogestao.com.br`, a Política de
   privacidade (`/privacidade.html`), os Termos (`/termos.html`), as
   instruções de exclusão de dados (`/privacidade.html#direitos`), a
   categoria e o ícone (sem fundo branco: a Meta recusa).
3. **Provedor de Tecnologia** (Tech Provider): aceito. Não tem volta, e é o
   que permite conectar o WhatsApp de outras empresas.
4. **Login do Facebook para Empresas → Configurações**: Login no OAuth do
   cliente, OAuth na Web, Forçar HTTPS, Login OAuth no navegador incorporado,
   modo estrito e **Entrar com o SDK do JavaScript** ligados; `https://www.agendaprogestao.com.br/` nas URIs
   de redirecionamento e em **Domínios permitidos para o SDK do JavaScript**.
5. **Configurações**: criada a partir do modelo **"Configuração do cadastro
   incorporado do WhatsApp com token de expiração em 60 dias"**. O ID da
   configuração é `1789805846145125`.

O ID do app e o da configuração ficam no `config.js` (bloco
`whatsappDoSalao`). Os dois são públicos: aparecem no código de qualquer site
que usa o login do Facebook.

---

## Os segredos

No Supabase, em **Edge Functions → Secrets**:

```
META_APP_SECRET       a "Chave secreta do aplicativo" (o mesmo do status-whatsapp)
META_APP_ID           opcional; sem ele, vale o ID do app do AgendaPro
WHATSAPP_API_VERSAO   opcional; o padrão desta função é v24.0
```

> ⚠ A chave secreta do app vai **direto** da tela Básico da Meta para o
> Supabase. Nunca no `config.js`, nunca no chat, nunca num arquivo do site.
> Sem ela, esta função responde 503 e não faz nada.

A chave de cada salão, que a Meta devolve na conexão, vai direto para a
tabela `whatsapp_conexoes`. Nenhuma resposta e nenhum log desta função a
carregam (o `tests/whatsapp-proprio.test.mjs` confere).

## Publicar

Automático: o workflow **Publicar as funções** publica esta função quando algo
em `supabase/functions/conectar-whatsapp/` muda na `main`, com a verificação
de JWT **ligada** (só quem está logado chama, e o banco confere se é o dono
ou quem administra).

E o banco: cole a **parte 2** (`00_tudo_parte2.sql`) de novo no SQL Editor. O
`CONFERIR.sql` acusa se o `65_whatsapp_proprio` faltar.

---

## O teste no Salão Megatop

Enquanto a Meta não aprova o app para todos (a **Análise do app**), só quem
tem papel no app consegue terminar a conexão. Por isso o botão aparece só para
os salões de `saloesTeste` no `config.js`, hoje o Salão Megatop
(`salao-megatop-2`).

1. Entre no painel **com a conta do dono do Salão Megatop**, não pelo modo
   suporte (no modo suporte o cartão só explica, sem botão).
2. **Meu negócio → Notificações → WhatsApp do salão → Conectar meu WhatsApp.**
3. Na janela da Meta, entre com o seu Facebook (o que tem papel no app).
4. Crie um **portfólio empresarial novo** para o salão. A Meta não deixa usar
   o portfólio do próprio app (o do AgendaPro).
5. Escolha **conectar o WhatsApp Business que já está no celular**. O
   aplicativo precisa estar atualizado (2.24.17 ou mais novo), e a Meta pode
   pedir que o número já esteja em uso há alguns dias.
6. Confirme. A tela mostra o número conectado e "a Meta está aprovando as
   mensagens". Isso costuma levar de minutos a algumas horas; até lá, tudo
   sai pelo número do AgendaPro. A tela confere sozinha enquanto está aberta,
   e há o botão **Verificar agora**.
7. Para as mensagens saírem de fato pelo número do salão, a conta do WhatsApp
   do salão precisa de um **cartão cadastrado** no Gerenciador do WhatsApp
   (business.facebook.com). Sem cartão, a Meta recusa com `131042`, o painel
   explica, e as mensagens continuam pelo AgendaPro.

## Antes de liberar para todos

- **Análise do app** na Meta: acesso avançado a `whatsapp_business_management`
  e `whatsapp_business_messaging`, com um vídeo mostrando o botão funcionando.
  Aprovado, `liberado: true` no `config.js` mostra o botão para todo salão.
- **A chave de 60 dias.** A configuração de hoje dá ao AgendaPro uma chave que
  vence em 60 dias. Quando vence, a Meta recusa com `190`, o painel pede para
  conectar de novo, e as mensagens voltam a sair pelo AgendaPro (ninguém fica
  sem lembrete). Antes de liberar para todos, trocar por uma configuração com
  chave que não vence.
- **A versão da Graph API.** O worker das mensagens (`enviar-notificacoes`) e o
  das campanhas ainda usam a v21.0 como padrão, e ela sai do ar em janeiro de
  2027 (a Meta passa as chamadas para a versão seguinte sozinha, mas é melhor
  trocar antes).

## Testes

```
bash tests/rodar.sh whatsapp_proprio.test.sql    # o banco: quem vê, quem conecta, a chave, a franquia
node tests/whatsapp-proprio.test.mjs             # a conversa com a Meta e por qual número sai
node tests/whatsapp-proprio-tela.test.mjs        # o cartão no painel (precisa da bancada)
bash tests/mutacoes-whatsapp-proprio.sh          # quebra cada regra e confere que um teste acusa
```
