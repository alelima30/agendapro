# O Mercado Pago do salão: o sinal pago por Pix, direto na conta dele

Sem isto, o sinal (Meu negócio → Formas de pagamento → Sinal) é pago para a
**chave Pix** do salão: a cliente copia a chave, paga, manda o comprovante pelo
WhatsApp e o dono confirma à mão.

Com o botão **Conectar Mercado Pago**, logo abaixo do sinal:

- quem marca pelo link vê o **QR do Pix** na hora, com o copia-e-cola;
- o Pix é gerado **na conta do Mercado Pago do salão**: o dinheiro cai direto
  lá, sem passar pelo AgendaPro;
- pagou, o horário **se confirma sozinho** e a cliente recebe a confirmação
  pelo WhatsApp, como quando o dono toca em Confirmar. No salão que confirma à
  mão (ou com a cliente marcada para confirmar), o sinal fica pago e a decisão
  continua com o dono;
- não pagou no prazo, o horário volta a ficar livre, como sempre.

Quem não conecta continua com a chave Pix e o comprovante. E a chave continua
obrigatória para ter sinal: se o Pix automático falhar, a cliente vê a chave.

---

## Como funciona

| Peça | O que faz |
|---|---|
| `app.html` (cartão "Mercado Pago", no sinal) | o botão Conectar, o estado e os últimos Pix recebidos |
| `agendar.html` (o "Falta só o sinal!") | o QR, o copia-e-cola, e "já pagou?" a cada 5 segundos |
| `mp-salao/index.ts` | as quatro portas: conectar, a volta do Mercado Pago, o Pix e o aviso |
| `mp.js` | a conversa com o Mercado Pago (testada no Node com um Mercado Pago de mentira) |
| `66_pix_sinal.sql` | guarda a conta e os Pix (as tabelas não abrem para o navegador) |

**Um Pix por horário.** Abrir de novo mostra o mesmo Pix. "Eu e mais alguém"
paga os dois sinais num Pix só.

**O prazo.** O Mercado Pago pede no mínimo 30 minutos de validade para o Pix.
Quando falta menos que isso para o prazo do sinal, o Pix vale 31 minutos e o
horário fica reservado até ele vencer (mais 2 minutos de folga): o horário
nunca é liberado enquanto o Pix ainda pode ser pago.

**O aviso do Mercado Pago nunca é acreditado.** Ele chega sem assinatura que
dê para conferir (o pagamento é da conta do salão). A função busca o pagamento
no Mercado Pago, com a credencial do salão, e só confirma se está **aprovado**,
é **deste** Pix e tem o **valor** do sinal (o banco confere de novo). A tela da
cliente também pergunta a cada 5 segundos: se o aviso se perder, ela confirma.

**Pagou depois de desmarcar.** O dinheiro está na conta do salão; o horário
não volta sozinho. O cartão do Mercado Pago no painel mostra esse Pix como
"pago sem horário", para o dono devolver pelo Mercado Pago ou marcar outro.

**A credencial** do salão vale 180 dias e é renovada sozinha, faltando uma
semana. Desconectar apaga a credencial na hora.

---

## Ligar, uma vez só (quem cuida do AgendaPro)

1. **A aplicação no Mercado Pago.** Entre na conta do Mercado Pago do
   AgendaPro → *Suas integrações* → *Criar aplicação* (Pagamentos online →
   plataforma de e-commerce: Não → Checkout Transparente). Os nomes na tela
   podem mudar um pouco.
2. Na aplicação, em **URLs de redirecionamento**, ponha exatamente:

   ```
   https://ialjrnighxntuirzmppt.supabase.co/functions/v1/mp-salao
   ```

3. Em **Credenciais de produção**, copie o *Client ID* e o *Client Secret*.
4. No Supabase → Edge Functions → **Secrets**, crie três:

   | Nome | Valor |
   |---|---|
   | `MP_CLIENT_ID` | o Client ID |
   | `MP_CLIENT_SECRET` | o Client Secret |
   | `MP_PAGADOR_EMAIL` | um e-mail do AgendaPro (o Mercado Pago exige um "pagador" no Pix) |

   ⚠ Nenhum desses valores vai no `config.js`, no código ou numa conversa.

5. **O banco:** cole a **parte 2** (`00_tudo_parte2.sql`) de novo no SQL
   Editor. O `CONFERIR.sql` acusa se o `66_pix_sinal` faltar.
6. **A função** se publica sozinha pelo GitHub (Actions → "Publicar as funções
   (WhatsApp e Mercado Pago)"), SEM verificação de JWT, de propósito: o
   Mercado Pago volta e avisa sem token do Supabase, e a cliente do link não
   tem login. Sem os três segredos, ela responde 503 e não faz nada.

## O salão conecta

Meu negócio → Formas de pagamento → Sinal → **Conectar Mercado Pago** → entra
na conta do Mercado Pago do salão → **Autorizar**. Volta para o painel com
"Conectado". Precisa de uma conta do Mercado Pago com chave Pix cadastrada.

As tarifas do Mercado Pago, se houver, são as da conta do salão. Devolver um
sinal é pelo aplicativo do Mercado Pago do salão.
