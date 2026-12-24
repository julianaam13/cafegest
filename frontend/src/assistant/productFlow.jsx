// Assistente: produtos do stock (procurar, ver, criar, editar, registar entrada/saída/perda).
import { Link } from 'react-router-dom';
import { get, post, put } from '../api.js';
import { DEFAULT_CATEGORIES, UNITS, fmtEur } from '../ui.jsx';
import { fmtQty } from '../lib/units.js';
import { cap, findByName, helpers } from './common.jsx';

// O que o servidor espera num PUT /products/:id (o custo médio fica como está)
const bodyOf = (p, patch = {}) => ({
  name: p.name, category: p.category, unit: p.unit, min_qty: Number(p.min_qty) || 0, expiry_date: p.expiry_date || null,
  shelf_days: p.shelf_days ?? null, supplier_id: p.supplier_id ?? null, for_sale: !!p.for_sale, track_mode: p.track_mode,
  order_qty: p.order_qty ?? null, ...patch,
});

export function productFlows(bot) {
  const { say, ask, guard, again, can } = bot;
  const h = helpers(bot);
  const write = () => can('stock:write');

  function productFlow() {
    h.askText('Que produto? Escreva parte do nome.', { placeholder: 'Ex.: bacalhau', maxLength: 60, extra: [['Voltar', () => bot.start()]], onAnswer: (term) => guard(async () => {
      const list = await get(`/products?search=${encodeURIComponent(term)}`);
      const { exact, similar } = findByName(list, term);
      if (exact) { say(`Encontrei "${exact.name}".`); return showProduct(exact.id); }
      const extra = [...(write() ? [[`Criar o produto "${cap(term)}"`, () => createProduct(cap(term))]] : []), ['Procurar outra vez', productFlow], ['Voltar', () => bot.start()]];
      if (!similar.length) { say(`Não encontrei nenhum produto com "${term}".`); return h.pick(null, [], () => '', () => {}, extra); }
      return h.pick(`Não há nenhum produto chamado "${term}", mas encontrei estes.`, similar, (p) => p.name, (p) => showProduct(p.id), extra);
    }) });
  }

  function showProduct(id) {
    guard(async () => {
      const p = await get(`/products/${id}`);
      const level = { ok: 'há', pouco: 'pouco', acabou: 'acabou' };
      say(<>
        <strong>{p.name}</strong> <span className="muted">({p.category})</span>
        <ul className="plain">
          <li>Em stock: {p.track_mode === 'nivel' ? level[p.stock_level] : fmtQty(p.qty, p.unit)}{p.low && <strong> — abaixo do mínimo</strong>}</li>
          {p.track_mode !== 'nivel' && <li>Quantidade mínima: {fmtQty(p.min_qty, p.unit)}</li>}
          <li>Fornecedor: {p.supplier_name || '—'}</li>
          <li>Dura: {p.shelf_days ? `${p.shelf_days} dia(s) depois de chegar` : 'não se controla'}</li>
          <li>Quantidade habitual de encomenda: {p.order_qty ? fmtQty(p.order_qty, p.unit) : 'sem quantidade definida'}</li>
          {p.unit_cost !== undefined && <li>Custo médio: {p.unit_cost == null ? '—' : `${fmtEur(p.unit_cost)} / ${p.unit}`}</li>}
        </ul>
        <Link to={`/stock?produto=${encodeURIComponent(p.name)}`}>Ver no stock →</Link>
      </>);
      if (!write()) return again('Mais alguma coisa?', [['Ver outro produto', productFlow]]);
      // O stock regista movimentos em todos os produtos, mas só muda os dados dos produtos de compra
      const edit = can('orders:create') || (p.supplier_kind || 'compra') === 'compra';
      const opts = [
        ...(p.track_mode !== 'nivel' ? [['Registar entrada, saída ou perda', () => movement(p)]] : []),
        ...(edit ? [] : [['Ver outro produto', productFlow], ['Fazer outra coisa', () => bot.start()]]),
      ];
      if (!edit) {
        say('Este produto é de encomenda: os dados (mínimo, fornecedor, prazo) muda o gerente.');
        return ask({ kind: 'choice', options: opts.map((o) => o[0]), onAnswer: (l) => opts.find((o) => o[0] === l)[1]() });
      }
      opts.splice(opts.length, 0,
        ...(p.track_mode !== 'nivel' ? [['Mudar a quantidade mínima', () => editNumber(p, 'min_qty', 'Nova quantidade mínima', true)]] : []),
        ['Mudar a quantidade habitual de encomenda', () => editNumber(p, 'order_qty', 'Quantidade habitual de encomenda', false, true)],
        ['Mudar o fornecedor', () => editSupplier(p)],
        ['Mudar "dura N dias"', () => editShelf(p)],
        ['Mudar a categoria', () => editCategory(p)],
        ['Mudar o nome', () => editName(p)],
        ['Ver outro produto', productFlow],
        ['Fazer outra coisa', () => bot.start()],
      );
      say('O que quer fazer?');
      return ask({ kind: 'choice', options: opts.map((o) => o[0]), onAnswer: (l) => opts.find((o) => o[0] === l)[1]() });
    });
  }

  function saveProduct(p, patch, text) {
    guard(async () => {
      await put(`/products/${p.id}`, bodyOf(p, patch));
      say(text);
      showProduct(p.id);
    });
  }

  function editNumber(p, field, label, allowZero, clearable = false) {
    h.askNumber(`${label} (${p.unit})?`, {
      placeholder: 'Ex.: 5', allowZero, extra: [...(clearable ? [['Sem quantidade definida', () => confirmSet(null)]] : []), ['Voltar', () => showProduct(p.id)]],
      onAnswer: (n) => confirmSet(n),
    });
    function confirmSet(n) {
      h.confirm(`${p.name}: ${label.toLowerCase()} passa a ${n == null ? 'não definida' : fmtQty(n, p.unit)}.`, () => saveProduct(p, { [field]: n }, 'Guardado.'), () => showProduct(p.id));
    }
  }

  function editSupplier(p) {
    guard(async () => {
      const sups = (await get('/suppliers')).filter((s) => can('orders:create') || s.kind === 'compra');
      h.pick('Qual é o fornecedor?', sups, (s) => `${s.name} (${s.kind === 'compra' ? 'compra' : 'encomenda'})`,
        (s) => h.confirm(`${p.name}: fornecedor passa a ${s.name}.`, () => saveProduct(p, { supplier_id: s.id }, 'Guardado.'), () => showProduct(p.id)),
        [['Sem fornecedor', () => saveProduct(p, { supplier_id: null }, 'Fornecedor retirado.')], ['Voltar', () => showProduct(p.id)]]);
    });
  }

  function editShelf(p) {
    say('Quantos dias dura depois de chegar? (bolos, pão...)');
    ask({ kind: 'choice', options: ['1 dia', '2 dias', '3 dias', '5 dias', '7 dias', 'Outro', 'Não se estraga depressa (não controlar)', 'Voltar'], onAnswer: (l) => {
      if (l === 'Voltar') return showProduct(p.id);
      if (l.startsWith('Não se estraga')) return saveProduct(p, { shelf_days: null }, 'Deixou de se controlar o prazo.');
      if (l === 'Outro') return h.askNumber('Quantos dias?', { integer: true, max: 365, onAnswer: (n) => saveProduct(p, { shelf_days: n }, `Dura ${n} dia(s).`) });
      const n = Number(l.split(' ')[0]);
      return saveProduct(p, { shelf_days: n }, `Dura ${n} dia(s).`);
    } });
  }

  function editCategory(p) {
    guard(async () => {
      const cats = await get('/products/categories').catch(() => []);
      const all = [...new Set([...DEFAULT_CATEGORIES, ...cats])];
      h.pick(`Categoria atual: ${p.category}. Qual é a nova?`, all, (c) => c, (c) => saveProduct(p, { category: c }, 'Categoria mudada.'),
        [['Outra…', () => h.askText('Escreva a categoria:', { maxLength: 50, onAnswer: (c) => saveProduct(p, { category: cap(c) }, 'Categoria mudada.') })], ['Voltar', () => showProduct(p.id)]]);
    });
  }

  function editName(p) {
    h.askText(`Nome atual: "${p.name}". Qual é o novo nome?`, { maxLength: 100, extra: [['Voltar', () => showProduct(p.id)]],
      onAnswer: (n) => h.confirm(`O produto passa a chamar-se "${cap(n)}".`, () => saveProduct(p, { name: cap(n) }, 'Nome mudado.'), () => showProduct(p.id)) });
  }

  function movement(p) {
    const types = [['Entrada (chegou)', 'entrada'], ['Saída (gastou-se)', 'saida'], ['Perda (estragou-se)', 'perda']];
    h.pick('Que movimento?', types, (t) => t[0], ([label, type]) => {
      h.askNumber(`Quantidade (${p.unit})?`, { placeholder: 'Ex.: 2', onAnswer: (n) => h.confirm(`${label.split(' ')[0]} de ${fmtQty(n, p.unit)} de ${p.name}.`, () => guard(async () => {
        await post(`/products/${p.id}/movements`, { type, qty: n, note: 'Pelo assistente' });
        say('Registado.');
        showProduct(p.id);
      }), () => showProduct(p.id)) });
    }, [['Voltar', () => showProduct(p.id)]]);
  }

  // Criar: categoria, unidade, controlo, fornecedor, prazo, mínimo e stock inicial -> resumo -> confirmar
  function createProduct(name) {
    guard(async () => {
      const [cats, allSups] = await Promise.all([get('/products/categories').catch(() => []), get('/suppliers').catch(() => [])]);
      // O gestor de stock só cria produtos do supermercado (os de encomenda são do gerente)
      const sups = allSups.filter((s) => can('orders:create') || s.kind === 'compra');
      const p = { name };
      const categories = [...new Set([...DEFAULT_CATEGORIES, ...cats])];
      const summary = () => [
        `Produto "${p.name}"`, `categoria ${p.category}`, `unidade ${p.unit}`,
        p.track_mode === 'nivel' ? 'controlado por nível' : `mínimo ${p.min_qty} ${p.unit}, em stock ${p.qty} ${p.unit}`,
        `fornecedor ${p.supplier_name || '—'}`, p.shelf_days ? `dura ${p.shelf_days} dia(s)` : null,
      ].filter(Boolean).join(', ');
      const finish = () => h.confirm(`${summary()}. Criar?`, () => guard(async () => {
        const r = await post('/products', {
          name: p.name, category: p.category, unit: p.unit, track_mode: p.track_mode, supplier_id: p.supplier_id ?? null, shelf_days: p.shelf_days ?? null,
          ...(p.track_mode === 'quantidade' ? { min_qty: p.min_qty, qty: p.qty } : {}),
        });
        say(`"${p.name}" adicionado ao stock.`);
        showProduct(r.id);
      }), () => again('Produto não criado.'), 'Criar');
      const askShelf = () => {
        say('Estraga-se depressa? (bolos, pão...)');
        ask({ kind: 'choice', options: ['Não', '1 dia', '2 dias', '3 dias', 'Outro'], onAnswer: (l) => {
          if (l === 'Não') return finish();
          if (l === 'Outro') return h.askNumber('Quantos dias dura?', { integer: true, max: 365, onAnswer: (n) => { p.shelf_days = n; finish(); } });
          p.shelf_days = Number(l.split(' ')[0]); return finish();
        } });
      };
      const askSupplier = () => h.pick('Quem fornece?', sups, (s) => s.name, (s) => { p.supplier_id = s.id; p.supplier_name = s.name; askShelf(); }, [['Sem fornecedor', askShelf]]);
      const askQty = () => h.askNumber('Quantidade mínima? (abaixo disto aparece o alerta; 0 se não interessa)', { placeholder: '0', allowZero: true, onAnswer: (n) => {
        p.min_qty = n;
        h.askNumber('Quanto há agora em stock? (0 se ainda não chegou)', { placeholder: '0', allowZero: true, onAnswer: (q) => { p.qty = q; askSupplier(); } });
      } });
      h.pick('Em que categoria fica?', categories, (c) => c, (c) => { p.category = c; askUnit(); },
        [['Outra…', () => h.askText('Escreva a categoria:', { maxLength: 50, onAnswer: (c) => { p.category = cap(c); askUnit(); } })]]);
      function askUnit() {
        h.pick('Em que unidade se mede?', UNITS, (u) => u, (u) => {
          p.unit = u;
          say('Como quer controlar o stock?');
          ask({ kind: 'choice', options: ['Por quantidade', 'Por nível (há / pouco / acabou)'], onAnswer: (m) => {
            p.track_mode = m === 'Por quantidade' ? 'quantidade' : 'nivel';
            if (p.track_mode === 'quantidade') askQty(); else askSupplier();
          } });
        });
      }
    });
  }

  return { productFlow };
}
