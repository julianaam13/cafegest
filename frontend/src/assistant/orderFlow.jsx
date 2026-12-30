// Assistente: encomendas (criar, mudar o estado, ver as que estão em curso).
import { Link } from 'react-router-dom';
import { get, patch, post } from '../api.js';
import { UNITS, fmtEur } from '../ui.jsx';
import { fmtPack, fmtQty, unitLabel } from '../lib/units.js';
import { cap, findByName, helpers } from './common.jsx';

const STATE = { pendente: 'por encomendar', encomendado: 'à espera de chegar' };
const orderLabel = (o) => `${o.item_name} ${fmtQty(o.qty, o.unit)}${o.supplier_name ? ` · ${o.supplier_name}` : ''} — ${STATE[o.status]}`;

export function orderFlows(bot) {
  const { say, ask, guard, again, can } = bot;
  const h = helpers(bot);

  function orderMenu() {
    const opts = [
      ...(can('orders:create') ? [['Criar uma encomenda', createOrder]] : []),
      ...(can('orders:update') ? [['Mudar o estado de uma encomenda (já encomendei, chegou, cancelar)', changeStatus]] : []),
      ['Ver as encomendas em curso', listOpen],
      ['Voltar', () => bot.start()],
    ];
    say('Encomendas: o que quer fazer?');
    ask({ kind: 'choice', options: opts.map((o) => o[0]), onAnswer: (l) => opts.find((o) => o[0] === l)[1]() });
  }

  async function openOrders() {
    return (await get('/orders')).filter((o) => o.status === 'pendente' || o.status === 'encomendado');
  }

  function listOpen() {
    guard(async () => {
      const list = await openOrders();
      say(list.length ? <>
        <ul className="plain">{list.map((o) => <li key={o.id}>{orderLabel(o)}</li>)}</ul>
        <Link to="/encomendas" className="go-inline">Ver na página de encomendas ›</Link>
      </> : 'Não há encomendas em curso.');
      again('Mais alguma coisa?', [['Encomendas', orderMenu]]);
    });
  }

  // ----- Criar: produto (ou item avulso) -> quantidade -> resumo -> confirmar -----
  function createOrder() {
    h.askText('Que produto quer encomendar? Escreva parte do nome.', { maxLength: 50, extra: [['Voltar', orderMenu]], onAnswer: (term) => guard(async () => {
      // só produtos de fornecedores de encomenda (o supermercado vai para a lista de compras)
      const all = await get(`/products?search=${encodeURIComponent(term)}`);
      const list = all.filter((p) => p.supplier_kind === 'encomenda');
      if (!list.length && all.length) say(`${all[0].name} é do supermercado: não se encomenda, vai para a lista de compras.`);
      const { exact, similar } = findByName(list, term);
      const found = exact ? [exact, ...similar] : similar;
      say(found.length ? 'Qual destes?' : 'Não encontrei nenhum produto com esse nome.');
      h.pick(null, found, (p) => p.name, (p) => orderQty({ product_id: p.id, name: p.name, unit: p.unit, supplier: p.supplier_name, usual: p.pack_size, packName: p.pack_name }),
        [['Item avulso (não está no stock)', () => avulso(term)], ['Procurar outra vez', createOrder], ['Voltar', orderMenu]]);
    }) });
  }
  function avulso(term) {
    h.askText('Como se chama o item?', { placeholder: cap(term), maxLength: 120, onAnswer: (name) => {
      h.pick('Em que unidade?', UNITS, (u) => u, (unit) => orderQty({ item_name: cap(name), name: cap(name), unit }));
    } });
  }
  // Com embalagem (pack, grade, caixa) pergunta-se em embalagens: 20 grades = 480 un
  function orderQty(item) {
    const usual = item.usual ? Number(item.usual) : null;
    if (usual) {
      const pack = item.packName || 'caixa';
      h.askNumber(`${['caixa', 'grade', 'embalagem', 'garrafa', 'lata'].includes(pack) ? 'Quantas' : 'Quantos'} ${unitLabel(pack, 2)} de "${item.name}" (${pack} de ${fmtQty(usual, item.unit)})?`, {
        placeholder: 'Ex.: 2',
        onAnswer: (n) => confirmOrder(n * usual),
      });
      return;
    }
    h.askNumber(`Que quantidade de "${item.name}" (${item.unit})?`, {
      placeholder: 'Ex.: 5',
      onAnswer: (n) => confirmOrder(n),
    });
    function confirmOrder(n) {
      h.confirm(`Encomendar ${fmtPack(n, item.unit, item.usual, item.packName)} de ${item.name}${item.supplier ? ` (${item.supplier})` : ''}?`, () => guard(async () => {
        await post('/orders', { items: [{ product_id: item.product_id, item_name: item.item_name, qty: n, unit: item.unit }] });
        say(<>Encomenda criada: {fmtPack(n, item.unit, item.usual, item.packName)} de {item.name}. Fica "por encomendar" até alguém contactar o fornecedor. <Link to="/encomendas" className="go-inline">Ir para encomendas ›</Link></>);
        again('Mais alguma coisa?', [['Fazer outra encomenda', createOrder]]);
      }), () => orderMenu(), 'Encomendar');
    }
  }

  // ----- Estado: escolher a encomenda -> ação -> (preço) -> confirmar -----
  function changeStatus() {
    guard(async () => {
      const list = (await openOrders()).slice(0, 15);
      if (!list.length) { say('Não há encomendas em curso.'); return orderMenu(); }
      return h.pick('Qual encomenda?', list, orderLabel, actions, [['Voltar', orderMenu]]);
    });
  }
  function actions(o) {
    const opts = o.status === 'pendente'
      ? [['Já encomendei ao fornecedor', () => setStatus(o, 'encomendado', `${o.item_name}: marcada como encomendada.`)], ['Cancelar a encomenda', () => cancel(o)]]
      : [['Chegou', () => arrived(o)], ['Cancelar a encomenda', () => cancel(o)]];
    h.pick(`${orderLabel(o)}. O que aconteceu?`, opts, (x) => x[0], (x) => x[1](), [['Voltar', changeStatus]]);
  }
  function cancel(o) {
    h.confirm(`Cancelar a encomenda de ${o.item_name}?`, () => setStatus(o, 'cancelado', 'Encomenda cancelada.'), () => actions(o), 'Cancelar a encomenda');
  }
  function arrived(o) {
    const askPrice = () => h.askText(`Quanto custou cada ${o.unit} de ${o.item_name}? (€)`, {
      placeholder: 'Ex.: 8,20', maxLength: 12, optional: true, skipLabel: 'Sem preço',
      validate: (v) => (/^\d+([.,]\d{1,4})?$/.test(v) ? '' : 'Escreva um valor, ex.: 8,20'),
      onAnswer: (v) => {
        const price = v == null ? null : Number(v.replace(',', '.'));
        h.confirm(`Chegou: ${fmtQty(o.qty, o.unit)} de ${o.item_name}${price != null ? ` a ${fmtEur(price)} / ${o.unit}` : ''}. O stock vai subir.`,
          () => send(price, false), () => actions(o), 'Confirmar chegada');
      },
    });
    const send = (price, confirmed) => guard(async () => {
      try {
        await patch(`/orders/${o.id}/status`, { status: 'recebido', ...(price != null ? { unit_price: price } : {}), ...(confirmed ? { confirm_price: true } : {}) });
        say(`${o.item_name}: entrou no stock.`);
        again('Mais alguma coisa?', [['Mudar outra encomenda', changeStatus]]);
      } catch (e) {
        if (e.details?.code === 'PRICE_CONFIRM') {
          say(e.message);
          return ask({ kind: 'choice', options: ['Está certo', 'Corrigir o preço', 'Cancelar'], onAnswer: (l) => {
            if (l === 'Está certo') return send(price, true);
            if (l === 'Corrigir o preço') return askPrice();
            return actions(o);
          } });
        }
        if (e.status === 400 && price != null) { say(e.message); return askPrice(); }
        throw e;
      }
    });
    askPrice();
  }
  function setStatus(o, status, text) {
    guard(async () => {
      await patch(`/orders/${o.id}/status`, { status });
      say(text);
      again('Mais alguma coisa?', [['Mudar outra encomenda', changeStatus]]);
    });
  }

  return { orderMenu };
}
