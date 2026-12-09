/* ===========================================================================
   AgendaPro — o boneco da conta, no topo do link (agendar.html)

     bash tests/bancada/subir.sh          (deixe rodando noutro terminal)
     PLAYWRIGHT=/caminho/node_modules/playwright node tests/conta-topo.test.mjs

   O dono mandou o print de outro aplicativo: o boneco no canto de cima, por
   onde se entra, e "se tiver logado aparecer algo". No link, o "Entrar" era
   uma etiqueta de texto, e no salão com foto de capa o topo inteiro sumia:
   não havia porta para a conta à vista. O que se cobra:

     1. sem ninguém conhecido: o boneco, do tamanho de um dedo, e o toque leva
        a entrar;
     2. com foto de capa: o boneco aparece, no canto de cima, sobre a foto, e a
        foto continua indo até a borda;
     3. logada: a inicial da cor do salão e o primeiro nome; o toque abre o
        menu (nome, e-mail, Meus horários, Sair), que cabe na tela, fecha com
        Esc, com toque fora e com outro toque no botão, e leva aonde diz;
     4. Sair pelo menu: pergunta, sai, e o boneco volta;
     5. lembrada só neste aparelho (marcou sem conta): o menu oferece entrar.
   =========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const exigir = createRequire(import.meta.url);
const { chromium } = exigir(process.env.PLAYWRIGHT || 'playwright');
const CHROMIUM = process.env.CHROMIUM || '/opt/pw-browsers/chromium';
const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BASE = process.env.BANCADA || 'http://127.0.0.1:8123';

let passou = 0, falhou = 0;
const ok  = m => { console.log('  ✓ ' + m); passou++; };
const nao = (m, d) => { console.log('  ✗ ' + m + (d ? '\n      ' + d : '')); falhou++; };
const verdade = (m, c, d) => c ? ok(m) : nao(m, d || 'esperava verdadeiro');
const igual = (m, a, b) => JSON.stringify(a) === JSON.stringify(b) ? ok(m)
  : nao(m, `esperava ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`);
const secao = t => console.log('\n' + t);

function aba(){
  const g = {};
  const j = { AGENDAPRO:{ url:BASE, chave:'k', ambiente:'bancada' },
    localStorage:{ getItem:k=>(k in g?g[k]:null), setItem:(k,v)=>{g[k]=String(v)},
                   removeItem:k=>{delete g[k]} } };
  new Function('window','console','fetch','localStorage',
    fs.readFileSync(path.join(RAIZ,'dados.js'),'utf8'))(
    j, { info(){}, error(){}, log(){} }, fetch, j.localStorage);
  return j.Dados;
}
const arte = (a, b) => 'data:image/svg+xml;base64,' + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="${a}"/>`
  + `<circle cx="320" cy="180" r="120" fill="${b}"/></svg>`).toString('base64');

const m = Date.now().toString(36) + Math.floor(Math.random() * 1000);
const tel = () => '+5511' + (900000000 + Math.floor(Math.random() * 89999999));
async function salao(nome, comFoto){
  const dona = aba();
  await dona.criarConta({ email:`ct-${nome.replace(/\W/g, '')}-${m}@teste.com`, senha:'minhasenhaboa',
    nome:'Rita Alves', telefone: tel() });
  const cr = await dona.chamar('criar_salao', { p_nome_salao: nome + ' ' + m, p_tipo:'salao',
    p_telefone:'(11) 98111-3251', p_documento:null, p_origem:null });
  const id = cr[0].salao_id;
  const prof = (await dona.lista('profissionais', { salaoId: id }))[0];
  for(let i = 0; i <= 6; i++) await dona.inserir('jornadas', { profissionalId: prof.id, diaSemana:i, inicio:'08:00', fim:'20:00' });
  for(const [i, s] of ['Corte feminino', 'Escova'].entries())
    await dona.inserir('servicos', { salaoId: id, nome: s, duracaoMin:30, intervaloMin:0, preco:50 + i * 10,
      ativo:true, aceitaOnline:true });
  if(comFoto) await dona.atualizar('saloes', id, { logo: arte('#4C1D95', '#A78BFA'), capa: arte('#2E1065', '#7C3AED'),
    cfg: { cor:'#6D28D9' } });
  return cr[0].slug;
}
const SEM_FOTO = await salao('Studio Sem Foto', false);
const COM_FOTO = await salao('Studio Com Foto', true);
const maria = aba();
const EMAIL = `maria-topo-${m}@teste.com`;
await maria.criarConta({ email: EMAIL, senha:'minhasenhaboa', nome:'Maria Souza', telefone: tel() });

const nav = await chromium.launch({ executablePath: CHROMIUM });
const erros = [];
async function link(slug, { sessao = null, lembrada = null, largura = 390 } = {}){
  const ctx = await nav.newContext({ viewport:{ width:largura, height:800 }, isMobile:true, hasTouch:true });
  await ctx.addInitScript(([b, s, l]) => {
    window.AGENDAPRO = { url:b, chave:'k', ambiente:'bancada' };
    if(s) localStorage.setItem('agendapro.sessao', JSON.stringify(s));
    if(l) localStorage.setItem('agendapro.cliente.v1', JSON.stringify(l));
  }, [BASE, sessao, lembrada]);
  const p = await ctx.newPage();
  p.on('pageerror', e => erros.push(slug + ': ' + e.message));
  p.on('dialog', d => d.accept());
  await p.goto(BASE + '/agendar.html?salao=' + slug);
  await p.waitForFunction(() => typeof tela !== 'undefined' && tela === 'capa', null, { timeout: 15000 });
  await p.waitForTimeout(2600);   // a abertura (intro) passa
  return { ctx, p };
}
const botao = p => p.evaluate(() => {
  const b = document.getElementById('btEu'), r = b.getBoundingClientRect();
  const ini = b.querySelector('.eu-ini');
  return { visivel: !!(b.offsetWidth || b.offsetHeight) && getComputedStyle(b).visibility !== 'hidden',
           txt: b.textContent.trim(), boneco: !!b.querySelector('svg'), ini: ini ? ini.dataset.ini : null,
           corIni: ini ? getComputedStyle(ini).backgroundColor : null,
           w: Math.round(r.width), h: Math.round(r.height), topo: Math.round(r.top), dir: Math.round(innerWidth - r.right),
           baixo: Math.round(r.bottom), direita: Math.round(r.right),
           popup: b.getAttribute('aria-haspopup'), aberto: b.getAttribute('aria-expanded') };
});
const menu = p => p.evaluate(() => {
  const mn = document.getElementById('euMenu'), r = mn.getBoundingClientRect();
  return { aberto: !mn.hidden && !!(mn.offsetWidth || mn.offsetHeight),
           itens: [...mn.querySelectorAll('[role="menuitem"]')].map(b => b.textContent.trim()),
           txt: mn.innerText.replace(/\s+/g, ' ').trim(),
           cabe: r.left >= 0 && r.right <= innerWidth && r.top >= 0,
           topo: Math.round(r.top), direita: Math.round(r.right) };
});

/* ══════════════════════════════════════════════════════════════════════════ */
secao('1. Sem ninguém conhecido: o boneco');
{
  const { ctx, p } = await link(SEM_FOTO);
  const b = await botao(p);
  verdade('no canto de cima, o boneco (sem texto à vista)', b.visivel && b.boneco && b.topo < 90 && b.dir < 40, JSON.stringify(b));
  igual('do tamanho de um dedo (44 × 44)', [b.w >= 44, b.h >= 44], [true, true]);
  igual('e o nome dele, para o leitor de tela, é "Entrar"', b.txt, 'Entrar');
  await p.click('#btEu'); await p.waitForTimeout(400);
  igual('o toque leva a entrar na conta', await p.evaluate(() => tela), 'conta');
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════ */
secao('2. Com foto de capa: o boneco aparece, sobre a foto');
{
  const { ctx, p } = await link(COM_FOTO);
  const b = await botao(p);
  verdade('o boneco está à vista, no canto de cima (antes o topo inteiro sumia)',
    b.visivel && b.boneco && b.topo >= 0 && b.topo < 60 && b.dir >= 0 && b.dir < 40, JSON.stringify(b));
  const foto = await p.evaluate(() => { const h = document.querySelector('.hero-foto');
    return h ? Math.round(h.getBoundingClientRect().top) : null; });
  igual('e a foto de capa continua indo até a borda de cima', foto, 0);
  verdade('sem o "voltar" flutuando sobre a foto', await p.evaluate(() => {
    const v = document.getElementById('btVoltar'); return !(v.offsetWidth || v.offsetHeight); }));
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════ */
secao('3. Logada: a inicial, o nome e o menu da conta');
{
  const { ctx, p } = await link(COM_FOTO, { sessao: maria.sessao(), largura: 360 });
  let b = await botao(p);
  igual('no lugar do boneco, a inicial e o primeiro nome', [b.visivel, b.ini, b.txt], [true, 'M', 'Maria']);
  igual('a inicial na cor do salão (roxo #6D28D9)', b.corIni, 'rgb(109, 40, 217)');
  igual('o botão diz que abre um menu, fechado', [b.popup, b.aberto], ['menu', 'false']);
  await p.click('#btEu'); await p.waitForTimeout(300);
  let mn = await menu(p);
  verdade('o toque abre o menu, com o nome inteiro e o e-mail da conta',
    mn.aberto && mn.txt.includes('Maria Souza') && mn.txt.includes(EMAIL), JSON.stringify(mn));
  igual('com Meus horários e Sair (sem pacote, sem "Entrar" para quem já entrou)', mn.itens, ['Meus horários', 'Sair']);
  igual('o botão diz que o menu está aberto', (await botao(p)).aberto, 'true');
  verdade('a 360px, o menu cabe inteiro na tela', mn.cabe, JSON.stringify(mn));
  b = await botao(p);
  verdade('e abre logo abaixo do botão, alinhado à direita dele',
    mn.topo >= b.baixo && mn.topo - b.baixo <= 16 && Math.abs(mn.direita - b.direita) <= 2,
    JSON.stringify({ menu: [mn.topo, mn.direita], botao: [b.baixo, b.direita] }));
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  igual('Esc fecha', [(await menu(p)).aberto, (await botao(p)).aberto], [false, 'false']);
  await p.click('#btEu'); await p.waitForTimeout(200);
  /* O toque fora vai no NOME do salão, que não leva a lugar nenhum: tocando
     num cartão de serviço, quem fechava o menu era a troca de tela, e o
     "toque fora" podia estar quebrado sem o teste ver. */
  const fora = await p.evaluate(() => { const r = document.querySelector('.marca-salao h2').getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.click(fora[0], fora[1]); await p.waitForTimeout(200);
  igual('um toque fora (no nome do salão) também fecha, sem sair da capa',
    [(await menu(p)).aberto, await p.evaluate(() => tela)], [false, 'capa']);
  await p.click('#btEu'); await p.waitForTimeout(200);
  await p.click('#btEu'); await p.waitForTimeout(200);
  igual('e tocar de novo no botão fecha', (await menu(p)).aberto, false);
  await p.click('#btEu'); await p.waitForTimeout(200);
  await p.click('#euMenu [role="menuitem"]:has-text("Meus horários")'); await p.waitForTimeout(600);
  igual('"Meus horários" leva aos horários, e o menu fecha', [await p.evaluate(() => tela), (await menu(p)).aberto], ['meus', false]);
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════ */
secao('4. Sair pelo menu');
{
  const { ctx, p } = await link(SEM_FOTO, { sessao: maria.sessao() });
  const perguntas = [];
  p.on('dialog', d => perguntas.push(d.message()));
  await p.click('#btEu'); await p.waitForTimeout(300);
  await p.click('#euMenu [role="menuitem"]:has-text("Sair")'); await p.waitForTimeout(1200);
  verdade('pergunta antes de sair', perguntas.some(t => /Sair desta conta/.test(t)), perguntas.join(' | '));
  const b = await botao(p);
  igual('saiu: o boneco volta', [b.boneco, b.txt, b.ini], [true, 'Entrar', null]);
  igual('e a conta não fica guardada no aparelho', await p.evaluate(() =>
    [localStorage.getItem('agendapro.cliente.v1'), logada()]), [null, false]);
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════ */
secao('5. Lembrada só neste aparelho (marcou sem conta)');
{
  const { ctx, p } = await link(SEM_FOTO, { lembrada: { nome: 'Joana Lima', telefone: tel() } });
  const b = await botao(p);
  igual('a inicial e o nome dela', [b.ini, b.txt], ['J', 'Joana']);
  await p.click('#btEu'); await p.waitForTimeout(300);
  const mn = await menu(p);
  verdade('o menu diz que ela é lembrada neste aparelho', mn.txt.includes('Lembrada neste aparelho'), mn.txt);
  igual('e oferece entrar na conta (os horários em qualquer celular)', mn.itens, ['Meus horários', 'Entrar na minha conta', 'Sair']);
  await p.click('#euMenu [role="menuitem"]:has-text("Entrar na minha conta")'); await p.waitForTimeout(400);
  igual('que leva a entrar', await p.evaluate(() => tela), 'conta');
  await ctx.close();
}

/* ══════════════════════════════════════════════════════════════════════════ */
secao('6. Sem erro');
igual('nenhum erro de página', erros, []);

await nav.close();
console.log(`\n${falhou ? '✗' : '✓'} ${passou} passaram, ${falhou} falharam`);
process.exit(falhou ? 1 : 0);
