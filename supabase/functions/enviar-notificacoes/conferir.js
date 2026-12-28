/* ===========================================================================
   AgendaPro — o servidor confere sozinho os modelos do WhatsApp do salão
   (67_whatsapp_conferir.sql)

   JavaScript puro: o worker (index.ts) importa, e o
   tests/whatsapp-proprio.test.mjs também, com uma Meta de mentira.

   ── POR QUE ISTO EXISTE ────────────────────────────────────────────────────
   Quem perguntava à Meta "já aprovou as mensagens?" era só o painel: ao
   conectar, ao abrir a aba Notificações e no botão Verificar agora. Num salão
   de teste a Meta aprovou as 11 mensagens, e elas continuaram saindo pelo
   número do AgendaPro até alguém abrir a tela no dia seguinte.

   Agora o worker, que já acorda a cada 15 segundos, confere UMA conexão por
   volta, quando é a hora dela (o banco decide: 10 minutos esperando a Meta,
   15 com mensagem em análise, 6 horas com tudo aprovado). A conferência é a
   MESMA do painel, `sincronizarModelos` do conectar-whatsapp/meta.js: lê os
   modelos na conta do salão, cria os que faltam, e vale só o aprovado como
   Utilidade e com o texto igual ao nosso.

   O que a Meta responder é gravado como o painel grava:
     · respondeu        → os aprovados passam a valer (ou deixam de valer);
     · a conexão caiu   → estado de erro, e tudo sai pelo AgendaPro até o dono
                          conectar de novo (a tela diz o porquê);
     · não respondeu    → nada muda; a próxima tentativa é na próxima vez.
   =========================================================================== */

import { sincronizarModelos, CONEXAO_CAIU } from '../conectar-whatsapp/meta.js';

/* `rpc(nome, args)` é o banco; `meta`, o criarMeta() do meta.js (a chave do
   app não é necessária: listar e criar modelos usa a chave do salão).
   Devolve null quando não havia salão na hora de conferir, ou o resumo da
   conferência — sem a chave, que nunca sai daqui. */
export async function conferirUmSalao({ rpc, meta }) {
  let fila;
  try { fila = await rpc('whatsapp_para_conferir', { p_limite: 1 }); }
  catch (_) { return null; }   // banco sem o 67: ninguém para conferir
  const c = Array.isArray(fila) ? fila[0] : null;
  if (!c || !c.salao_id || !c.waba_id || !c.token) return null;

  let s;
  try {
    s = await sincronizarModelos(meta, { waba: c.waba_id, token: c.token, restaurante: !!c.restaurante });
  } catch (e) {
    s = { ok: false, codigo: 'rede', msg: String((e && e.message) || e).slice(0, 300) };
  }

  const base = { salao: c.salao_id };
  if (s.ok) {
    await rpc('whatsapp_conferencia_gravar', {
      p_salao: c.salao_id, p_waba: c.waba_id,
      p_modelos: s.aprovados, p_pendentes: s.aguardando.length });
    return { ...base, ok: true, aprovados: s.aprovados.length, aguardando: s.aguardando.length,
             recusados: s.recusados.length, criados: s.criados.length, falhas: s.falhas.length };
  }
  if (CONEXAO_CAIU.includes(String(s.codigo))) {
    await rpc('whatsapp_conferencia_gravar', {
      p_salao: c.salao_id, p_waba: c.waba_id, p_modelos: [],
      p_erro_codigo: String(s.codigo), p_erro: String(s.msg || 'A Meta recusou a conexão.') });
    return { ...base, ok: false, caiu: true, codigo: String(s.codigo) };
  }
  return { ...base, ok: false, caiu: false, codigo: String(s.codigo ?? '') };
}
