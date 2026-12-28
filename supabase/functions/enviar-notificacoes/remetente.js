/* ===========================================================================
   AgendaPro — por qual número sai cada mensagem (65_whatsapp_proprio.sql)

   JavaScript puro: o worker (index.ts) importa, e o
   tests/whatsapp-proprio.test.mjs também. A regra que vale é esta, e só esta:

     SAI PELO NÚMERO DO SALÃO a mensagem cujo modelo está aprovado na conta
     do salão. Todo o resto sai pelo número do AgendaPro, como sempre.

   Daí saem, sem regra a mais:
     · salão sem conexão (quase todos, hoje) → nada muda;
     · aviso para a equipe → o modelo dele nunca é criado na conta do salão;
     · modelo ainda não aprovado lá → sai pelo AgendaPro até ser;
     · mensagem antiga, sem modelo → sai pelo AgendaPro.
   =========================================================================== */

/* Os erros que querem dizer "a CONEXÃO caiu" (a mesma lista do
   conectar-whatsapp/meta.js; o teste confere que as duas andam juntas). */
export const CONEXAO_CAIU = ['190', '10', '200', '131031', '131042', '131045', '133010', '368'];

/* `conexoes`: Map do salao_id para { phone_number_id, token, modelos }.
   `padrao`: o número do AgendaPro, das variáveis de ambiente. */
export function remetentePara(alvo, conexoes, padrao) {
  const c = conexoes && conexoes.get(alvo.salao_id);
  if (c && alvo.modelo && Array.isArray(c.modelos) && c.modelos.includes(alvo.modelo)) {
    return { phoneId: String(c.phone_number_id), token: String(c.token), doSalao: true };
  }
  return { phoneId: padrao.phoneId, token: padrao.token, doSalao: false };
}

/* A Meta recusou pelo número do salão. O que isso diz da conexão?
     'modelo'   um modelo só (pausado, apagado, texto que não bate — os 132xxx):
                ele sai da lista, e essa mensagem passa a sair pelo AgendaPro;
     'conexao'  a conexão inteira caiu: nada mais sai pelo salão até o dono
                conectar de novo;
     'nada'     é da cliente (número sem WhatsApp, por exemplo): o mesmo que
                aconteceria pelo AgendaPro. */
export function oQueOErroDiz(codigo) {
  const c = String(codigo ?? '');
  if (/^132\d{3}$/.test(c)) return 'modelo';
  if (CONEXAO_CAIU.includes(c)) return 'conexao';
  return 'nada';
}

/* ── MANDAR, E SE O NÚMERO DO SALÃO FALHAR, MANDAR DE NOVO NA HORA ──────────
   `mandar(alvo, de)` é o envio do worker; `rpc(nome, args)`, o banco.

   Quando o número do salão falha por causa DELE (a conexão caiu, ou aquele
   modelo foi pausado lá), o banco fica sabendo, o Map desta volta também, e a
   mesma mensagem sai NA HORA pelo número do AgendaPro. Esperar a fila tentar
   de novo atrasaria o lembrete, e lembrete atrasado é lembrete perdido.

   O erro que é da cliente (número sem WhatsApp, por exemplo) não muda de
   número: pelo AgendaPro falharia igual.

   Devolve `{ r, de }`: o resultado que vale e o número por onde ele saiu.
   `caiu` diz o que aconteceu com o número do salão, quando aconteceu. */
export async function enviarPeloNumeroCerto(alvo, { conexoes, padrao, mandar, rpc, avisar = (_o, _codigo) => {} }) {
  const tentar = async (de) => {
    try { return await mandar(alvo, de); }
    catch (e) { return { ok: false, codigo: 'rede', msg: String((e && e.message) || e).slice(0, 300) }; }
  };

  const de = remetentePara(alvo, conexoes, padrao);
  const r = await tentar(de);
  if (r.ok || !de.doSalao) return { r, de };

  const diz = oQueOErroDiz(r.codigo);
  if (diz === 'nada') return { r, de };

  /* No log, o código que a Meta deu pelo número do salão. Sem esta linha ele
     sumia: a mensagem sai em seguida pelo AgendaPro, a fila grava 'enviado',
     e ninguém fica sabendo POR QUE não saiu pelo salão. Só o código e o tipo
     do problema: nunca o telefone, o texto ou a chave. */
  avisar('o número do salão recusou (' + diz + '), vai pelo AgendaPro', r.codigo);

  try {
    if (diz === 'modelo') {
      await rpc('whatsapp_modelo_fora', { p_salao: alvo.salao_id, p_modelo: alvo.modelo });
    } else {
      await rpc('whatsapp_conexao_erro', { p_salao: alvo.salao_id, p_codigo: r.codigo, p_msg: r.msg });
    }
  } catch (_) {
    avisar('não marquei a conexão do salão', r.codigo);
  }
  // Nesta volta, a decisão vale mesmo que o banco não tenha gravado.
  if (diz === 'modelo') {
    const c = conexoes.get(alvo.salao_id);
    if (c) c.modelos = c.modelos.filter((m) => m !== alvo.modelo);
  } else {
    conexoes.delete(alvo.salao_id);
  }

  return { r: await tentar(padrao), de: padrao, caiu: diz };
}

/* A lista que o banco devolve (`whatsapp_remetentes()`) vira o Map. */
export function mapaDeConexoes(lista) {
  const m = new Map();
  for (const c of Array.isArray(lista) ? lista : []) {
    if (!c || !c.salao_id || !c.phone_number_id || !c.token) continue;
    m.set(c.salao_id, { phone_number_id: c.phone_number_id, token: c.token,
                        modelos: Array.isArray(c.modelos) ? [...c.modelos] : [] });
  }
  return m;
}
