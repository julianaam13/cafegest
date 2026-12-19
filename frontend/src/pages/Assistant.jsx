import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post, put } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, DEFAULT_CATEGORIES, PageHead, UNITS, fmtDate, fmtEur, fmtNum } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import {
  ChangeWhen, ConflictChoices, DayPicker, IngredientRows, addToPlan, buildItems, dayLong, daysError, factorOf, norm, okQty,
  rowFromPerDose, sameItems, toNum, unitOptions,
} from '../lib/recipeTools.jsx';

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
  const seq = useRef(0);

  const say = (content, from = 'bot') => setMsgs((m) => [...m, { id: ++seq.current, from, content }]);
  const ask = (s) => setStep(s);

  useEffect(() => { endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }); }, [msgs, step]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (params.get('fluxo') === 'receita' && can('recipes:read')) recipeFlow(); else start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function start(greeting = 'O que quer fazer?') {
    const options = [
      can('recipes:read') && [can('recipes:write') ? 'Receitas: ver, criar ou editar' : 'Ver uma receita', recipeFlow],
      can('stock:write') && ['Adicionar um produto ao stock', productFlow],
      can('orders:create') && ['Fazer uma encomenda', orderFlow],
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
        const r = await post('/products', { name, category, unit, min_qty: 0 });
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
        onDone={(text) => { setStep(null); say('Confirmar', 'user'); again(text, [['Ver o plano', () => { say(<Link to="/planeamento">Abrir o planeamento →</Link>); again('Mais alguma coisa?'); }]]); }} />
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

  // ---------------- Produto ----------------
  async function productFlow() {
    const cats = await get('/products/categories').catch(() => []);
    const categories = [...new Set([...DEFAULT_CATEGORIES, ...cats])];
    const p = {};
    const finish = () => guard(async () => {
      await post('/products', {
        name: p.name, category: p.category, unit: p.unit, track_mode: p.mode,
        ...(p.mode === 'quantidade' ? { min_qty: p.min || 0, ...(p.qty ? { qty: p.qty } : {}) } : {}),
      });
      again(`"${p.name}" adicionado ao stock.`, [['Adicionar outro produto', productFlow]]);
    });
    const choiceOrOther = (question, options, key, next, otherText) => {
      say(question);
      ask({ kind: 'choice', options: [...options, 'Outra…'], onAnswer: (v) => {
        if (v !== 'Outra…') { p[key] = v; return next(); }
        say(otherText);
        return ask({ kind: 'text', maxLength: 50, onAnswer: (t) => { p[key] = t; next(); } });
      } });
    };
    const askQty = () => {
      say('Quantidade mínima? (abaixo disto aparece o alerta; escreva 0 se não interessa)');
      ask({ kind: 'text', placeholder: '0', validate: (v) => (/^\d+([.,]\d{1,3})?$/.test(v.trim()) ? '' : 'Escreva um número, ex.: 2 ou 1,5'),
        onAnswer: (v) => { p.min = v.replace(',', '.'); say('Quantidade que há agora em stock? (0 se ainda não chegou)');
          ask({ kind: 'text', placeholder: '0', validate: (x) => (/^\d+([.,]\d{1,3})?$/.test(x.trim()) ? '' : 'Escreva um número, ex.: 10'),
            onAnswer: (x) => { p.qty = x.replace(',', '.'); finish(); } }); } });
    };
    say('Qual é o nome do produto?');
    ask({ kind: 'text', maxLength: 100, onAnswer: (name) => {
      p.name = name;
      choiceOrOther('Em que categoria fica?', categories, 'category', () => {
        choiceOrOther('Em que unidade se mede?', UNITS, 'unit', () => {
          say('Como quer controlar o stock?');
          ask({ kind: 'choice', options: ['Por quantidade', 'Por nível (há / pouco / acabou)'], onAnswer: (m) => {
            p.mode = m === 'Por quantidade' ? 'quantidade' : 'nivel';
            if (p.mode === 'quantidade') askQty(); else finish();
          } });
        }, 'Escreva a unidade:');
      }, 'Escreva o nome da nova categoria:');
    } });
  }

  // ---------------- Encomenda ----------------
  function orderFlow() {
    say('Que produto quer encomendar? Escreva parte do nome.');
    ask({ kind: 'text', maxLength: 50, onAnswer: (term) => guard(async () => {
      const found = (await get(`/products?search=${encodeURIComponent(term)}`)).slice(0, 6);
      const labels = found.map((p) => p.name);
      say(found.length ? 'Encontrei isto. Qual deles?' : 'Não encontrei nenhum produto com esse nome.');
      ask({ kind: 'choice', options: [...labels, 'Outro (item avulso)'], onAnswer: (l) => {
        const prod = found.find((p) => p.name === l);
        if (prod) return orderQty({ product_id: prod.id, name: prod.name, unit: prod.unit });
        say('Como se chama o item?');
        return ask({ kind: 'text', maxLength: 120, onAnswer: (name) => {
          say('Em que unidade?');
          ask({ kind: 'choice', options: UNITS.slice(0, 6), onAnswer: (unit) => orderQty({ item_name: name, name, unit }) });
        } });
      } });
    }) });
  }
  function orderQty(item) {
    say(`Que quantidade de "${item.name}" (${item.unit})?`);
    ask({ kind: 'text', placeholder: 'Ex.: 5', validate: (v) => (okQty(v) ? '' : 'Escreva um número maior que zero.'),
      onAnswer: (qty) => guard(async () => {
        await post('/orders', { items: [{ product_id: item.product_id, item_name: item.item_name, qty: qty.trim(), unit: item.unit }] });
        again(`Encomenda criada: ${fmtNum(toNum(qty))} ${item.unit} de ${item.name}.`, [['Fazer outra encomenda', orderFlow]]);
        say(<Link to="/encomendas">Ir para encomendas →</Link>);
      }) });
  }

  // ---------------- Atenção ----------------
  function attentionFlow() {
    guard(async () => {
      const a = await get('/alerts');
      const lines = [];
      lines.push(a.to_order_count ? `${a.to_order_count} encomenda(s) por fazer${a.waiting_count ? ` e ${a.waiting_count} à espera de chegar` : ''}.` : 'Nada por encomendar.');
      lines.push(a.low.length ? `Stock baixo: ${a.low.map((p) => p.name).join(', ')}.` : 'Nenhum produto abaixo do mínimo.');
      lines.push((a.shelf || []).length ? `Prazo ultrapassado: ${a.shelf.map((p) => p.name).join(', ')}.` : 'Nenhum produto com o prazo ultrapassado.');
      say(<>{lines.map((l) => <div key={l}>{l}</div>)}<div style={{ marginTop: '.5rem' }}><Link to="/encomendas">Encomendas</Link> · <Link to="/planeamento">Lista de compras</Link></div></>);
      again('Mais alguma coisa?');
    });
  }

  function submitChoice(label) { say(label, 'user'); setStep(null); step.onAnswer(label); }
  function submitExtra([label, fn]) { say(label, 'user'); setStep(null); fn(); }

  return (
    <>
      <PageHead title="Assistente" />
      <div className="chat card">
        {msgs.map((m) => <div key={m.id} className={`bubble ${m.from}`}>{m.content}</div>)}
        {busy && <div className="bubble bot muted">…</div>}
        {step?.kind === 'choice' && !busy && (
          <div className="chat-options">{step.options.map((o) => <button key={o} className="btn" onClick={() => submitChoice(o)}>{o}</button>)}</div>
        )}
        {step?.kind === 'text' && !busy && (
          <TextAnswer step={step} onSend={(v) => { say(v, 'user'); setStep(null); step.onAnswer(v); }} onError={(e) => say(e)} onExtra={submitExtra} />
        )}
        {step?.kind === 'custom' && !busy && step.render()}
        <div ref={endRef} />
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
        <div className="chat-options">{step.extra.map((x) => <button key={x[0]} className="btn" onClick={() => onExtra(x)}>{x[0]}</button>)}</div>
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

// Escolher os dias (com doses), confirmar e resolver pratos repetidos
function PlanDays({ rec, doses, onCancel, onDone }) {
  const [days, setDays] = useState([]);
  const [stage, setStage] = useState('pick'); // pick | confirm | conflicts
  const [conflicts, setConflicts] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(choices = {}) {
    setBusy(true); setError('');
    try {
      const r = await addToPlan(rec.id, days, choices);
      if (r.conflicts) { setConflicts(r.conflicts); setStage('conflicts'); setBusy(false); return; }
      const n = days.filter((d) => choices[d.date] !== 'skip').length;
      onDone(n ? `Pronto: "${rec.name}" está no plano em ${n} dia(s).` : 'Não acrescentei nenhum dia.');
    } catch (e) { setError(e.message); setBusy(false); }
  }

  if (stage === 'conflicts') return <ConflictChoices conflicts={conflicts} onDone={send} onCancel={onCancel} />;
  if (stage === 'confirm') {
    return (
      <div className="review">
        <p>Vou acrescentar <strong>{rec.name}</strong>:</p>
        <ul className="plain">{days.map((d) => <li key={d.date}>{dayLong(d.date)}: {d.portions} doses</li>)}</ul>
        <Alert>{error}</Alert>
        <div className="actions">
          <button className="btn primary" onClick={() => send()} disabled={busy}>Confirmar</button>
          <button className="btn" onClick={() => setStage('pick')} disabled={busy}>Corrigir</button>
          <button className="btn" onClick={onCancel} disabled={busy}>Cancelar</button>
        </div>
      </div>
    );
  }
  return (
    <div className="review">
      <DayPicker days={days} onChange={setDays} defaultPortions={doses} />
      <Alert>{error}</Alert>
      <div className="actions">
        <button className="btn primary" disabled={!days.length} onClick={() => { const e = daysError(days); if (e) setError(e); else { setError(''); setStage('confirm'); } }}>Continuar</button>
        <button className="btn" onClick={onCancel}>Cancelar</button>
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
