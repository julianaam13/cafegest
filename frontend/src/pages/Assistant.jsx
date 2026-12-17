import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { get, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, DEFAULT_CATEGORIES, PageHead, UNITS, fmtNum } from '../ui.jsx';

const toNum = (v) => Number(String(v).trim().replace(',', '.'));
const okQty = (v) => String(v ?? '').trim() !== '' && Number.isFinite(toNum(v)) && toNum(v) > 0;

// Assistente guiado: pergunta passo a passo e cria receitas, produtos e encomendas.
// Nada é guardado sem o utilizador confirmar.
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
    if (params.get('fluxo') === 'receita' && can('recipes:write')) { say('Vamos criar uma receita.'); recipeFlow(); } else start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function start(greeting = 'O que quer fazer?') {
    const options = [
      can('stock:read') && ['Vou cozinhar um prato', cookFlow],
      can('recipes:write') && ['Criar uma receita', recipeFlow],
      can('stock:write') && ['Adicionar um produto ao stock', productFlow],
      can('orders:create') && ['Fazer uma encomenda', orderFlow],
      can('stock:read') && ['Ver o que precisa de atenção', attentionFlow],
    ].filter(Boolean);
    say(greeting);
    ask({ kind: 'choice', options: options.map(([label]) => label), onAnswer: (label) => options.find(([l]) => l === label)[1]() });
  }

  function again(text, extra = []) {
    say(text);
    ask({ kind: 'choice', options: ['Fazer outra coisa', ...extra.map((e) => e[0]), 'Terminar'], onAnswer: (l) => {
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

  // ---------------- Receita ----------------
  function recipeFlow() {
    say('Qual é o nome da receita?');
    ask({
      kind: 'text', placeholder: 'Ex.: Bacalhau com natas', maxLength: 100,
      onAnswer: (name) => guard(async () => {
        say('A pensar nos ingredientes…');
        const r = await post('/assistant/recipe', { name });
        if (r.ai_error) say(r.ai_error);
        if (r.source === 'nenhuma') say('Não tenho sugestão para este prato. Adicione os ingredientes à mão: ingrediente, quantidade por dose e unidade.');
        else say(`Aqui tem uma proposta ${r.source === 'ia' ? '(gerada por IA)' : '(da base de receitas)'} para uma dose. Reveja e corrija o que for preciso.`);
        if (r.ignored?.length) say(`Não entram na receita (controlados por nível): ${r.ignored.map((x) => x.name).join(', ')}.`);
        const products = await get('/products');
        ask({
          kind: 'custom',
          render: () => (
            <IngredientReview
              name={name} initial={r.ingredients} instructions={r.instructions} products={products.filter((p) => p.track_mode !== 'nivel')}
              onCancel={() => { setStep(null); say('Receita cancelada.', 'user'); again('Sem problema. O que quer fazer a seguir?'); }}
              onSaved={() => { setStep(null); say('Guardar receita', 'user'); again(`Receita "${name}" criada.`, [['Criar outra receita', recipeFlow]]); }}
            />
          ),
        });
      }),
    });
  }

  // ---------------- Vou cozinhar um prato ----------------
  function cookFlow() {
    say('Que prato vai fazer, e para quantas pessoas? Por exemplo: carne alentejana para 12 pessoas.');
    ask({
      kind: 'text', placeholder: 'Ex.: carne alentejana para 12 pessoas', maxLength: 200,
      onAnswer: (text) => guard(async () => {
        const r = await post('/assistant/cook', { text });
        if (r.ai_error) say(r.ai_error);
        if (r.source === 'nenhuma') {
          say('Não conheço este prato. Crie a receita primeiro (ingrediente, quantidade por dose) e depois consigo comparar com o stock.');
          return again('O que quer fazer a seguir?', [['Criar uma receita', recipeFlow]]);
        }
        const origem = r.source === 'receita' ? 'a sua receita' : r.source === 'ia' ? 'uma proposta gerada por IA' : 'a base de receitas';
        say(`Para ${r.name} usei ${origem}. Pode ajustar o número de doses.`);
        if (r.ignored?.length) say(`Não contam (controlados por nível): ${r.ignored.map((x) => x.name).join(', ')}.`);
        return ask({
          kind: 'custom',
          render: () => (
            <CookResult
              result={r} canOrder={can('orders:create')}
              onDone={(txt) => { setStep(null); say('Fechar', 'user'); again(txt, [['Fazer outro prato', cookFlow]]); }}
            />
          ),
        });
      }),
    });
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

  return (
    <>
      <PageHead title="Assistente" />
      <div className="chat card">
        {msgs.map((m) => <div key={m.id} className={`bubble ${m.from}`}>{m.content}</div>)}
        {busy && <div className="bubble bot muted">…</div>}
        {step?.kind === 'choice' && !busy && (
          <div className="chat-options">{step.options.map((o) => <button key={o} className="btn" onClick={() => submitChoice(o)}>{o}</button>)}</div>
        )}
        {step?.kind === 'text' && !busy && <TextAnswer step={step} onSend={(v) => { say(v, 'user'); setStep(null); step.onAnswer(v); }} onError={(e) => say(e)} />}
        {step?.kind === 'custom' && !busy && step.render()}
        <div ref={endRef} />
      </div>
    </>
  );
}

// Resultado de "vou cozinhar": o que é preciso, o que há em stock e o que falta comprar.
function CookResult({ result, canOrder, onDone }) {
  const [portions, setPortions] = useState(String(result.portions));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const n = Math.max(1, Math.min(500, Math.round(toNum(portions)) || 1));
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const rows = result.items.map((i) => {
    const need = r3(i.qty * n);
    if (i.status === 'rever_unidade') return { ...i, need, missing: null, state: 'unidade' };
    if (i.status === 'sem_produto') return { ...i, need, missing: need, state: 'novo' };
    const missing = r3(Math.max(0, need - i.stock));
    return { ...i, need, missing, state: missing > 0 ? 'falta' : 'ok' };
  });
  const toBuy = rows.filter((x) => x.state === 'falta' || x.state === 'novo');

  async function order() {
    setBusy(true); setError('');
    try {
      await post('/orders', { items: toBuy.map((x) => (x.product_id
        ? { product_id: x.product_id, qty: x.missing, unit: x.unit }
        : { item_name: x.name, qty: x.missing, unit: x.unit })) });
      onDone(`Encomenda criada com ${toBuy.length} item(ns) em falta para ${result.name}.`);
    } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="review">
      <div className="entry">
        <strong>{result.name}</strong>
        <span className="muted">para</span>
        <input className="qty" type="number" min="1" max="500" value={portions} onChange={(e) => setPortions(e.target.value)} aria-label="Número de doses" />
        <span className="muted">pessoas</span>
      </div>
      <div className="table-wrap">
        <table className="cook-table">
          <thead><tr><th>Ingrediente</th><th className="num">Preciso</th><th className="num">Tenho</th><th className="num">Falta</th></tr></thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.name}>
                <td data-label="Ingrediente">{x.name}</td>
                <td data-label="Preciso" className="num">{fmtNum(x.need)} {x.unit}</td>
                <td data-label="Tenho" className="num">{x.state === 'novo' ? <span className="muted">não está no stock</span> : `${fmtNum(x.stock)} ${x.unit}`}</td>
                <td data-label="Falta" className="num">
                  {x.state === 'ok' && <span className="muted">tenho que chegue</span>}
                  {x.state === 'unidade' && <span className="muted">rever unidade</span>}
                  {(x.state === 'falta' || x.state === 'novo') && <strong>{fmtNum(x.missing)} {x.unit}</strong>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{toBuy.length === 0 ? 'Tem tudo o que é preciso.' : `Falta comprar ${toBuy.length} ingrediente(s).`}</p>
      <Alert>{error}</Alert>
      <div className="actions">
        {canOrder && toBuy.length > 0 && <button className="btn primary" onClick={order} disabled={busy}>{busy ? 'A criar…' : 'Encomendar o que falta'}</button>}
        <button className="btn" onClick={() => onDone('Feito.')} disabled={busy}>Fechar</button>
      </div>
    </div>
  );
}

function TextAnswer({ step, onSend, onError }) {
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
    <form className="chat-input" onSubmit={submit}>
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder={step.placeholder || 'Escreva aqui…'} maxLength={step.maxLength || 100} autoFocus />
      <button className="btn primary">Enviar</button>
    </form>
  );
}

// Revisão dos ingredientes propostos: ingrediente – quantidade por dose – unidade
function IngredientReview({ name, initial, instructions, products, onCancel, onSaved }) {
  const [rows, setRows] = useState(() => (initial.length ? initial : [{ name: '', qty: '', unit: 'un' }]).map((i) => ({
    name: i.name, qty: String(i.qty ?? '').replace('.', ','), unit: i.unit, product_id: i.product_id ? String(i.product_id) : '',
  })));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const prodOf = (id) => products.find((p) => String(p.id) === id);

  function pick(i, id) {
    const p = prodOf(id);
    set(i, p ? { product_id: id, unit: p.unit } : { product_id: '' });
  }

  async function save() {
    setError('');
    const valid = rows.filter((r) => r.name.trim() || r.product_id);
    if (!valid.length) { setError('Adicione pelo menos um ingrediente.'); return; }
    if (valid.some((r) => !okQty(r.qty))) { setError('Cada ingrediente precisa de uma quantidade maior que zero.'); return; }
    setSaving(true);
    try {
      const merged = new Map();
      for (const r of valid) {
        let id = r.product_id ? Number(r.product_id) : null;
        if (!id) {
          // produto novo: cria-o no stock (a rever em Stock → categoria "Por classificar")
          const c = await post('/products', { name: r.name.trim(), category: 'Por classificar', unit: r.unit, min_qty: 0 });
          id = c.id;
        }
        merged.set(id, Math.round(((merged.get(id) || 0) + toNum(r.qty)) * 1000) / 1000);
      }
      await post('/recipes', { name, instructions: instructions || null, items: [...merged.entries()].map(([product_id, qty]) => ({ product_id, qty })) });
      onSaved();
    } catch (e) { setError(e.message); setSaving(false); }
  }

  return (
    <div className="review">
      <div className="review-head muted small-text"><span>Ingrediente</span><span>Qtd. por dose</span><span>Unidade</span><span /></div>
      {rows.map((r, i) => (
        <div className="review-row" key={i}>
          <div>
            <select value={r.product_id} onChange={(e) => pick(i, e.target.value)} aria-label="Produto do stock">
              <option value="">{r.name ? `Novo produto: ${r.name}` : '— novo produto —'}</option>
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {!r.product_id && <input value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Nome do novo produto" maxLength={100} />}
          </div>
          <input className="qty" inputMode="decimal" value={r.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantidade por dose" />
          <select value={r.unit} disabled={!!r.product_id} onChange={(e) => set(i, { unit: e.target.value })} aria-label="Unidade">
            {[...new Set([...UNITS, r.unit])].map((u) => <option key={u}>{u}</option>)}
          </select>
          <button type="button" className="icon" aria-label="Remover" onClick={() => setRows(rows.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => setRows([...rows, { name: '', qty: '', unit: 'un', product_id: '' }])}>+ Ingrediente</button>
      <Alert>{error}</Alert>
      <div className="actions" style={{ marginTop: '.75rem' }}>
        <button className="btn primary" onClick={save} disabled={saving}>{saving ? 'A guardar…' : 'Guardar receita'}</button>
        <button className="btn" onClick={onCancel} disabled={saving}>Cancelar</button>
      </div>
    </div>
  );
}
