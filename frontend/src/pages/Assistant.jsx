import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, DEFAULT_CATEGORIES, PageHead, UNITS, fmtDate, fmtEur, fmtNum } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import {
  ChangeWhen, IngredientRows, PlanDays, buildItems, factorOf, norm, okQty, rowFromPerDose, sameItems, toNum, unitOptions,
} from '../lib/recipeTools.jsx';
import { planFlows } from '../assistant/planFlow.jsx';
import { productFlows } from '../assistant/productFlow.jsx';
import { orderFlows } from '../assistant/orderFlow.jsx';
import { supplierFlows } from '../assistant/supplierFlow.jsx';

// Botões que não respondem à pergunta (navegam: voltar, terminar, fazer outra coisa): contorno laranja
const NAV = ['Voltar', 'Fazer outra coisa', 'Terminar', 'Procurar outra vez', 'Procurar outra', 'Escrever outro nome', 'Ver outro produto'];
const isNav = (label) => NAV.includes(label);

// "2 kg", "200 g", "1,5" (na unidade do produto) -> quantidade na unidade do produto
function parseQty(text, unit) {
  const m = /^(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)?$/.exec(String(text).trim());
  if (!m) return { error: `Escreva um número, ex.: 2 ${unit} ou 1,5` };
  const u = (m[2] || unit).toLowerCase();
  if (!unitOptions(unit).includes(u)) return { error: `Este produto mede-se em ${unitOptions(unit).join(' ou ')}.` };
  const value = toNum(m[1]);
  if (!(value > 0)) return { error: 'A quantidade tem de ser maior que zero.' };
  return { base: value / factorOf(unit, u) };
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Assistente guiado: uma pergunta de cada vez, com botões; mostra um resumo e só grava quando se confirma.
// Faz o mesmo que as páginas (receitas, plano, produtos, encomendas), para quem não sabe onde está cada coisa.
export default function Assistant() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [msgs, setMsgs] = useState([]);
  const [step, setStep] = useState(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const endRef = useRef(null);
  const logRef = useRef(null);
  const seq = useRef(0);

  const say = (content, from = 'bot') => setMsgs((m) => [...m, { id: ++seq.current, from, content }]);
  const ask = (s) => setStep(s);
  // As conversas de cada tema estão em ../assistant/*.jsx e usam estas funções
  const bot = { say, ask, setStep, can, guard: (fn) => guard(fn), again: (...x) => again(...x), start: (...x) => start(...x) };
  const plan = planFlows(bot);
  const product = productFlows(bot);
  const order = orderFlows(bot);
  const supplier = supplierFlows(bot);

  // Só a conversa faz scroll (a página não mexe): desce para a última mensagem
  useEffect(() => { const el = logRef.current; if (el) el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' }); }, [msgs, step]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const f = params.get('fluxo');
    if (f === 'receita' && can('recipes:write')) recipeFlow();
    else if (f === 'plano' && can('plan:read')) plan.planFlow();
    else if (f === 'doses' && can('plan:write')) plan.suggestionsFlow();
    else start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function start(greeting = 'O que quer fazer?') {
    const options = [
      can('recipes:write') && ['Receitas: ver, criar ou editar', recipeFlow],
      can('plan:read') && [can('plan:write') ? 'Planeamento da semana: ver ou alterar' : 'Ver o planeamento da semana', plan.planFlow],
      can('stock:read') && [can('stock:write') ? 'Produtos: ver, criar ou editar' : 'Ver um produto', product.productFlow],
      can('orders:read') && ['Encomendas', order.orderMenu],
      can('suppliers:write') && ['Fornecedores: ver, criar ou editar', supplier.supplierFlow],
      can('stock:read') && ['Ver o que precisa de atenção', attentionFlow],
    ].filter(Boolean);
    say(greeting);
    ask({ kind: 'choice', options: options.map(([label]) => label), onAnswer: (label) => options.find(([l]) => l === label)[1]() });
  }

  function again(text, extra = []) {
    say(text);
    ask({ kind: 'choice', options: [...extra.map((e) => e[0]), 'Fazer outra coisa', 'Terminar'], onAnswer: (l) => {
      if (l === 'Fazer outra coisa') return start();
      const e = extra.find((x) => x[0] === l);
      if (e) return e[1]();
      say('Até já!');
      return null;
    } });
  }

  async function guard(fn) {
    setBusy(true);
    try { await fn(); } catch (e) { say(e.message); again('Quer tentar outra vez ou fazer outra coisa?'); } finally { setBusy(false); }
  }

  // ---------------- Receitas: procurar pelo nome, ver, criar ou editar ----------------
  function recipeFlow() {
    const write = can('recipes:write');
    say('Qual é o nome da receita?');
    ask({
      kind: 'text', placeholder: 'Ex.: Bacalhau com broa', maxLength: 100,
      onAnswer: (name) => guard(async () => {
        const list = await get('/recipes');
        const n = norm(name);
        const exact = list.find((r) => norm(r.name) === n);
        const similar = list.filter((r) => r !== exact && (norm(r.name).includes(n) || n.includes(norm(r.name)))).slice(0, 4);
        if (exact) {
          say(`Encontrei a receita "${exact.name}".`);
          ask({ kind: 'choice', options: [write ? 'Ver ou editar' : 'Ver', 'Procurar outra', 'Voltar'], onAnswer: (l) => {
            if (l === 'Procurar outra') return recipeFlow();
            if (l === 'Voltar') return start();
            return openRecipe(exact.id);
          } });
          return;
        }
        const opts = [...similar.map((r) => r.name), ...(write ? [`Criar "${name}"`] : []), 'Escrever outro nome', 'Voltar'];
        say(similar.length ? `Não há nenhuma receita chamada "${name}", mas encontrei parecidas.` : `Ainda não existe a receita "${name}".`);
        ask({ kind: 'choice', options: opts, onAnswer: (l) => {
          const r = similar.find((x) => x.name === l);
          if (r) return openRecipe(r.id);
          if (l === 'Escrever outro nome') return recipeFlow();
          if (l === 'Voltar') return start();
          return createRecipe(name);
        } });
      }),
    });
  }

  function recipeLinks(id) {
    return <div style={{ marginTop: '.5rem' }}><Link to={`/planeamento?tab=receitas&receita=${id}`}>Ver na página de receitas →</Link></div>;
  }

  function openRecipe(id) {
    guard(async () => {
      const rec = await get(`/recipes/${id}`);
      say(<>
        <strong>{rec.name}</strong> (por dose):
        <ul className="plain">{rec.items.map((i) => <li key={i.product_id}>{i.name}: {fmtQty(i.qty, i.unit)}</li>)}</ul>
        {rec.sale_price != null && <div>Preço de venda: {fmtEur(rec.sale_price)}</div>}
        {rec.scheduled?.length > 0 && <div className="muted">Tem uma alteração marcada para {rec.scheduled.map((s) => fmtDate(s.valid_from)).join(', ')}.</div>}
        {recipeLinks(id)}
      </>);
      if (!can('recipes:write')) return again('Mais alguma coisa?', [['Ver outra receita', recipeFlow]]);
      say('O que quer fazer com esta receita?');
      return ask({ kind: 'choice', options: ['Mudar ingredientes ou quantidades', 'Mudar o nome ou o preço', ...(can('plan:write') ? ['Adicionar ao plano'] : []), 'Voltar'], onAnswer: (l) => {
        if (l === 'Mudar ingredientes ou quantidades') return editIngredients(rec);
        if (l === 'Mudar o nome ou o preço') return editNamePrice(rec);
        if (l === 'Adicionar ao plano') return askPlanDoses(rec);
        return start();
      } });
    });
  }

  // ----- Criar: doses -> ingredientes um a um -> resumo -> guardar -> plano -----
  function createRecipe(rawName) {
    const name = cap(rawName.trim());
    say('Para quantas doses são as quantidades que vai escrever?');
    ask({ kind: 'text', placeholder: 'Ex.: 10', maxLength: 4,
      validate: (v) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1000 ? '' : 'Escreva um número de 1 a 1000.'),
      onAnswer: (v) => guard(async () => {
        const [products, averages] = await Promise.all([get('/products'), get('/recipes/ingredient-averages')]);
        const ctx = { name, doses: Number(v), items: [], products, averages };
        say(`Combinado: as quantidades são para ${ctx.doses} doses. Eu faço a conta por dose.`);
        askIngredient(ctx);
      }) });
  }

  function askIngredient(ctx) {
    const first = ctx.items.length === 0;
    say(first ? 'Qual é o primeiro ingrediente? Escreva parte do nome.' : 'Próximo ingrediente? Escreva parte do nome, ou carregue em "Já está".');
    ask({ kind: 'text', placeholder: 'Ex.: bacalhau', maxLength: 60,
      extra: first ? [['Cancelar', () => again('Receita cancelada.')]] : [['Já está, não há mais', () => reviewRecipe(ctx)]],
      onAnswer: (term) => {
        const n = norm(term);
        const found = ctx.products.filter((p) => p.track_mode !== 'nivel' && norm(p.name).includes(n)).slice(0, 6);
        say(found.length ? 'Qual destes?' : `Não encontrei "${term}" no stock.`);
        ask({ kind: 'choice', options: [...found.map((p) => p.name), `Criar produto "${cap(term)}"`, 'Procurar outra vez'], onAnswer: (l) => {
          const p = found.find((x) => x.name === l);
          if (p) return askQty(ctx, p);
          if (l === 'Procurar outra vez') return askIngredient(ctx);
          return newProduct(ctx, cap(term));
        } });
      } });
  }

  function newProduct(ctx, name) {
    say(`Vou criar o produto "${name}" no stock (com quantidade 0). Em que unidade se mede?`);
    ask({ kind: 'choice', options: UNITS, onAnswer: (unit) => {
      say('Em que categoria fica?');
      ask({ kind: 'choice', options: ['Por classificar', ...DEFAULT_CATEGORIES], onAnswer: (category) => guard(async () => {
        const r = await post('/products', { name, category, unit });
        const p = { id: r.id, name, unit, category, track_mode: 'quantidade' };
        ctx.products.push(p);
        say(`Produto "${name}" criado.`);
        askQty(ctx, p);
      }) });
    } });
  }

  function askQty(ctx, p) {
    const a = ctx.averages.find((x) => x.product_id === p.id);
    const sug = a ? fmtQty(a.avg_qty * ctx.doses, p.unit) : null;
    say(`Quanto ${p.name} para ${ctx.doses} doses? Pode escrever a unidade, ex.: 2 ${p.unit}${unitOptions(p.unit)[1] ? ` ou 200 ${unitOptions(p.unit)[1]}` : ''}.${a ? ` Nos seus pratos usa em média ${fmtQty(a.avg_qty, p.unit)} por dose (${sug} para ${ctx.doses}).` : ''}`);
    ask({ kind: 'text', placeholder: sug || `Ex.: 2 ${p.unit}`, maxLength: 20,
      extra: a ? [[`Usar ${sug}`, () => addIngredient(ctx, p, a.avg_qty)]] : [],
      validate: (v) => parseQty(v, p.unit).error || '',
      onAnswer: (v) => addIngredient(ctx, p, parseQty(v, p.unit).base / ctx.doses) });
  }

  function addIngredient(ctx, p, perDose) {
    const qty = Math.round(perDose * 1000) / 1000;
    if (qty <= 0) { say(`A quantidade é demasiado pequena para ${ctx.doses} doses.`); askQty(ctx, p); return; }
    const had = ctx.items.some((i) => i.product_id === p.id);
    ctx.items = [...ctx.items.filter((i) => i.product_id !== p.id), { product_id: p.id, qty, name: p.name, unit: p.unit }];
    say(`${had ? 'Atualizei' : 'Acrescentei'} ${p.name}: ${fmtQty(qty * ctx.doses, p.unit)} para ${ctx.doses} doses (${fmtQty(qty, p.unit)} por dose).`);
    askIngredient(ctx);
  }

  function reviewRecipe(ctx) {
    say('Aqui está o resumo. Corrija o que for preciso e guarde.');
    ask({ kind: 'custom', render: () => (
      <RecipeReview ctx={ctx} showPrice={can('stats:read')}
        onCancel={() => { setStep(null); say('Cancelar', 'user'); again('Receita cancelada.'); }}
        onSaved={(id) => { setStep(null); say('Guardar receita', 'user'); say(<>Receita "{ctx.name}" criada.{recipeLinks(id)}</>); afterRecipe({ id, name: ctx.name, doses: ctx.doses }); }} />
    ) });
  }

  // ----- Depois de criar: adicionar ao plano? -----
  function afterRecipe(rec) {
    if (!can('plan:write')) return again('Mais alguma coisa?', [['Criar outra receita', recipeFlow]]);
    say('Quer adicionar este prato ao plano? Pode escolher vários dias, desta semana, da próxima ou outra data.');
    return ask({ kind: 'choice', options: ['Esta semana', 'Próxima semana', 'Outra data', 'Não quero adicionar para já'], onAnswer: (l) => {
      if (l === 'Não quero adicionar para já') return again('Combinado.', [['Criar outra receita', recipeFlow]]);
      return planDays(rec, rec.doses, l);
    } });
  }

  function askPlanDoses(rec) {
    say('Quantas doses por dia?');
    ask({ kind: 'text', placeholder: 'Ex.: 20', maxLength: 4,
      validate: (v) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1000 ? '' : 'Escreva um número de 1 a 1000.'),
      onAnswer: (v) => planDays(rec, Number(v), 'Outra data') });
  }

  function planDays(rec, doses, hint) {
    say(hint === 'Outra data' ? 'Escolha os dias (em "Outra data" pode escolher qualquer dia a partir de hoje).' : 'Escolha os dias. Os dias que já passaram não se podem escolher.');
    ask({ kind: 'custom', render: () => (
      <PlanDays rec={rec} doses={doses}
        onCancel={() => { setStep(null); say('Cancelar', 'user'); again('Não acrescentei ao plano.'); }}
        onDone={(text) => { setStep(null); say('Confirmar', 'user'); again(text, [['Ver o plano', () => { say(<Link to="/planeamento" className="go-inline">Abrir o planeamento ›</Link>); again('Mais alguma coisa?'); }]]); }} />
    ) });
  }

  // ----- Editar -----
  function editIngredients(rec) {
    say('Mude as quantidades, acrescente ou tire ingredientes. Depois escolhe a partir de quando valem.');
    ask({ kind: 'custom', render: () => (
      <EditIngredients rec={rec}
        onCancel={() => { setStep(null); say('Cancelar', 'user'); again('Nada mudou.'); }}
        onSaved={(text) => { setStep(null); say('Guardar alteração', 'user'); say(<>{text}{recipeLinks(rec.id)}</>); again('Mais alguma coisa?', [['Adicionar ao plano', () => askPlanDoses(rec)]]); }} />
    ) });
  }

  function editNamePrice(rec) {
    const body = (patch) => ({ name: rec.name, instructions: rec.instructions || null, sale_price: rec.sale_price ?? null, weekly_portions: rec.weekly_portions ?? null,
      items: rec.items.map((i) => ({ product_id: i.product_id, qty: i.qty })), ...patch });
    say('O que quer mudar?');
    ask({ kind: 'choice', options: ['O nome', ...(can('stats:read') ? ['O preço de venda'] : []), 'Voltar'], onAnswer: (l) => {
      if (l === 'Voltar') return openRecipe(rec.id);
      if (l === 'O nome') {
        say(`Nome atual: "${rec.name}". Qual é o novo nome?`);
        return ask({ kind: 'text', maxLength: 100, onAnswer: (name) => guard(async () => {
          await put(`/recipes/${rec.id}`, body({ name: cap(name) }));
          again(`Nome mudado para "${cap(name)}".`);
        }) });
      }
      say(`Preço atual: ${fmtEur(rec.sale_price)}. Qual é o novo preço de venda (€)?`);
      return ask({ kind: 'text', placeholder: 'Ex.: 8,50', maxLength: 10,
        validate: (v) => (/^\d+([.,]\d{1,2})?$/.test(v) ? '' : 'Escreva um valor, ex.: 8,50'),
        onAnswer: (v) => guard(async () => {
          await put(`/recipes/${rec.id}`, body({ sale_price: v.replace(',', '.') }));
          again(`Preço mudado para ${fmtEur(toNum(v))}.`);
        }) });
    } });
  }

  // ---------------- Atenção ----------------
  function attentionFlow() {
    guard(async () => {
      const [a, sugg] = await Promise.all([
        get('/alerts'),
        can('plan:write') ? get('/plans/dose-suggestions').then((r) => r.suggestions).catch(() => []) : Promise.resolve([]),
      ]);
      const lines = [];
      const manager = can('orders:read');
      if (manager) {
        const n = a.to_order_count + (a.pending || []).length;
        const arriving = (a.arriving || []).length + (a.daily || []).length;
        lines.push(n ? `${n} produto(s) por encomendar${arriving ? ` e ${arriving} a chegar` : ''}.` : 'Nada por encomendar.');
      }
      else lines.push(a.to_buy_count ? `${a.to_buy_count} compra(s) por fazer no supermercado.` : 'Nada para comprar.');
      lines.push(a.low.length ? `Stock baixo (hoje e amanhã): ${a.low.map((p) => p.name).join(', ')}.` : 'Nada em falta para hoje e amanhã.');
      if (can('plan:write')) lines.push(sugg.length ? `${sugg.length} prato(s) com doses a rever pelas vendas.` : 'As doses planeadas estão de acordo com as vendas.');
      say(<>{lines.map((l) => <div key={l}>{l}</div>)}<div style={{ marginTop: '.5rem' }}>
        {manager && <><Link to="/encomendas" className="go-inline">Encomendas ›</Link> · </>}
        <Link to={manager ? '/lista-compras' : '/compras'} className="go-inline">{manager ? 'Lista de compras ›' : 'Checklist de compras ›'}</Link>
      </div></>);
      again('Mais alguma coisa?', [
        ...(manager && (a.to_order_count || a.pending?.length || a.arriving?.length) ? [['Tratar das encomendas', order.orderMenu]] : []),
        ...(sugg.length ? [['Ver sugestões de doses', plan.suggestionsFlow]] : []),
      ]);
    });
  }

  function submitChoice(label) { say(label, 'user'); setStep(null); step.onAnswer(label); }
  function submitExtra([label, fn]) { say(label, 'user'); setStep(null); fn(); }

  return (
    <>
      <PageHead title="Assistente" />
      <div className="chat card">
        <div className="chat-log" ref={logRef}>
          {msgs.map((m) => <div key={m.id} className={`bubble ${m.from}`}>{m.content}</div>)}
          {busy && <div className="bubble bot muted">…</div>}
          <div ref={endRef} />
        </div>
        <div className="chat-answer">
        {step?.kind === 'choice' && !busy && (
          <div className="chat-options">{step.options.map((o) => <button key={o} className={`btn ${isNav(o) ? 'nav' : ''}`} onClick={() => submitChoice(o)}>{o}</button>)}</div>
        )}
        {step?.kind === 'text' && !busy && (
          <TextAnswer step={step} onSend={(v) => { say(v, 'user'); setStep(null); step.onAnswer(v); }} onError={(e) => say(e)} onExtra={submitExtra} />
        )}
        {step?.kind === 'custom' && !busy && step.render()}
        </div>
      </div>
    </>
  );
}

function TextAnswer({ step, onSend, onError, onExtra }) {
  const [v, setV] = useState('');
  function submit(e) {
    e.preventDefault();
    const t = v.trim();
    if (!t) return;
    const err = step.validate?.(t);
    if (err) { onError(err); return; }
    onSend(t);
  }
  return (
    <>
      <form className="chat-input" onSubmit={submit}>
        <input value={v} onChange={(e) => setV(e.target.value)} placeholder={step.placeholder || 'Escreva aqui…'} maxLength={step.maxLength || 100} autoFocus aria-label="Resposta" />
        <button className="btn primary">Enviar</button>
      </form>
      {step.extra?.length > 0 && (
        <div className="chat-options">{step.extra.map((x) => <button key={x[0]} className={`btn ${isNav(x[0]) ? 'nav' : ''}`} onClick={() => onExtra(x)}>{x[0]}</button>)}</div>
      )}
    </>
  );
}

// Resumo da receita nova: corrigir, preço (opcional) e guardar
function RecipeReview({ ctx, showPrice, onCancel, onSaved }) {
  const [doses, setDoses] = useState(String(ctx.doses));
  const [products, setProducts] = useState(ctx.products);
  const [rows, setRows] = useState(() => ctx.items.map((i) => rowFromPerDose(i.product_id, i.qty, i.unit, ctx.doses)));
  const [price, setPrice] = useState('');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const built = buildItems(rows, products, doses);

  async function save() {
    setError('');
    if (built.error) { setError(built.error); return; }
    if (price && !/^\d+([.,]\d{1,2})?$/.test(price.trim())) { setError('Preço inválido, ex.: 8,50'); return; }
    setSaving(true);
    try {
      const r = await post('/recipes', { name: ctx.name, items: built.items, sale_price: price ? price.replace(',', '.') : null });
      ctx.doses = Math.round(toNum(doses));
      onSaved(r.id);
    } catch (e) { setError(e.message); setSaving(false); }
  }

  const pName = (id) => products.find((p) => p.id === id);
  return (
    <div className="review">
      <p><strong>{ctx.name}</strong> — quantidades para {doses} doses</p>
      {editing ? (
        <>
          <div className="entry"><span>Quantidades para</span><input className="qty" type="number" min="1" max="1000" value={doses} onChange={(e) => setDoses(e.target.value)} aria-label="Doses" /><span>doses</span></div>
          <IngredientRows rows={rows} setRows={setRows} products={products} setProducts={setProducts} averages={ctx.averages} doses={doses} />
        </>
      ) : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Ingrediente</th><th className="num">Para {doses} doses</th><th className="num">Por dose</th></tr></thead>
            <tbody>
              {(built.items || []).map((i) => {
                const p = pName(i.product_id);
                return <tr key={i.product_id}><td data-label="Ingrediente">{p?.name}</td><td data-label={`Para ${doses} doses`} className="num">{fmtQty(i.qty * toNum(doses), p?.unit)}</td><td data-label="Por dose" className="num">{fmtQty(i.qty, p?.unit)}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
      {showPrice && (
        <div className="entry"><span>Preço de venda (opcional)</span><input className="qty" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="8,50" aria-label="Preço de venda" /><span>€</span></div>
      )}
      <Alert>{error}</Alert>
      <div className="actions" style={{ marginTop: '.75rem' }}>
        <button className="btn primary" onClick={save} disabled={saving}>{saving ? 'A guardar…' : 'Guardar receita'}</button>
        {!editing && <button className="btn" onClick={() => setEditing(true)} disabled={saving}>Corrigir</button>}
        <button className="btn" onClick={onCancel} disabled={saving}>Cancelar</button>
      </div>
    </div>
  );
}

// Editar os ingredientes de uma receita e escolher a partir de quando valem
function EditIngredients({ rec, onCancel, onSaved }) {
  const [products, setProducts] = useState(null);
  const [averages, setAverages] = useState([]);
  const [doses, setDoses] = useState('1');
  const [rows, setRows] = useState(() => rec.items.map((i) => rowFromPerDose(i.product_id, i.qty, i.unit, 1)));
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([get('/products'), get('/recipes/ingredient-averages')]).then(([p, a]) => { setProducts(p); setAverages(a); }).catch((e) => setError(e.message));
  }, []);

  function changeDoses(v) {
    if (products && okQty(v) && okQty(doses)) {
      const b = buildItems(rows, products, doses);
      if (b.items) setRows(b.items.map((it) => rowFromPerDose(it.product_id, it.qty, products.find((p) => p.id === it.product_id)?.unit, Math.round(toNum(v)))));
    }
    setDoses(v);
  }
  function next() {
    const b = buildItems(rows, products, doses);
    if (b.error) { setError(b.error); return; }
    if (sameItems(b.items, rec.items)) { setError('Os ingredientes estão iguais: não há nada para guardar.'); return; }
    setError(''); setItems(b.items);
  }
  async function confirm(opts) {
    setBusy(true); setError('');
    try {
      await put(`/recipes/${rec.id}`, { name: rec.name, instructions: rec.instructions || null, sale_price: rec.sale_price ?? null, weekly_portions: rec.weekly_portions ?? null, items, ...opts });
      onSaved(`Receita "${rec.name}" atualizada: os ingredientes novos valem a partir de ${fmtDate(opts.valid_from)}.`);
    } catch (e) { setError(e.message); setBusy(false); }
  }

  if (!products) return <div className="review"><Alert>{error}</Alert><p className="muted">A carregar…</p></div>;
  if (items) {
    return (
      <div className="review">
        <Alert>{error}</Alert>
        <ChangeWhen recipe={rec} items={items} busy={busy} onConfirm={confirm} onBack={() => setItems(null)} />
      </div>
    );
  }
  return (
    <div className="review">
      <div className="entry"><span>Quantidades para</span><input className="qty" type="number" min="1" max="1000" value={doses} onChange={(e) => changeDoses(e.target.value)} aria-label="Doses" /><span>dose(s)</span></div>
      <IngredientRows rows={rows} setRows={setRows} products={products} setProducts={setProducts} averages={averages} doses={doses} />
      <Alert>{error}</Alert>
      <div className="actions" style={{ marginTop: '.75rem' }}>
        <button className="btn primary" onClick={next}>Continuar</button>
        <button className="btn" onClick={onCancel}>Cancelar</button>
      </div>
    </div>
  );
}
