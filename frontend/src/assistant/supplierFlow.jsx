// Assistente: fornecedores (procurar, ver, criar, editar).
import { Link } from 'react-router-dom';
import { get, post, put } from '../api.js';
import { cap, findByName, helpers } from './common.jsx';

const KIND = { encomenda: 'Encomenda (o fornecedor entrega)', compra: 'Compra (vamos nós à loja)' };
const FIELDS = [
  ['phone', 'o telefone', 'Telefone', 30],
  ['email', 'o email', 'Email', 120],
  ['delivery_days', 'os dias de entrega', 'Dias de entrega (ex.: Seg, Qua, Sex)', 100],
  ['delivery_hours', 'o horário de entrega', 'Horário de entrega (ex.: 8h-10h)', 50],
  ['notes', 'as notas', 'Notas', 255],
];
const bodyOf = (s, patch = {}) => ({
  name: s.name, phone: s.phone || null, email: s.email || null, delivery_days: s.delivery_days || null,
  delivery_hours: s.delivery_hours || null, notes: s.notes || null, kind: s.kind || 'encomenda', ...patch,
});

export function supplierFlows(bot) {
  const { say, ask, guard, again, can } = bot;
  const h = helpers(bot);
  const write = () => can('suppliers:write');

  function supplierFlow() {
    h.askText('Que fornecedor? Escreva parte do nome.', { placeholder: 'Ex.: talho', maxLength: 60, extra: [['Ver todos', () => listAll()], ['Voltar', () => bot.start()]], onAnswer: (term) => guard(async () => {
      const list = await get('/suppliers');
      const { exact, similar } = findByName(list, term);
      if (exact) return showSupplier(exact);
      const extra = [...(write() ? [[`Criar o fornecedor "${cap(term)}"`, () => createSupplier(cap(term))]] : []), ['Procurar outra vez', supplierFlow], ['Voltar', () => bot.start()]];
      say(similar.length ? `Não há nenhum fornecedor chamado "${term}", mas encontrei estes.` : `Não encontrei nenhum fornecedor com "${term}".`);
      return h.pick(null, similar, (s) => s.name, showSupplier, extra);
    }) });
  }

  function listAll() {
    guard(async () => {
      const list = await get('/suppliers');
      h.pick('Qual?', list, (s) => s.name, showSupplier, [['Voltar', () => bot.start()]]);
    });
  }

  function showSupplier(s) {
    say(<>
      <strong>{s.name}</strong>
      <ul className="plain">
        <li>Tipo: {KIND[s.kind] || s.kind}</li>
        <li>Telefone: {s.phone || '—'}</li>
        <li>Email: {s.email || '—'}</li>
        <li>Entrega: {s.delivery_days || '—'}{s.delivery_hours ? `, ${s.delivery_hours}` : ''}</li>
        {s.notes && <li>Notas: {s.notes}</li>}
        <li>Produtos: {s.n_products ?? 0}</li>
      </ul>
      <Link to="/fornecedores" className="go-inline">Ver na página de fornecedores ›</Link>
    </>);
    if (!write()) return again('Mais alguma coisa?', [['Ver outro fornecedor', supplierFlow]]);
    const opts = [
      ['Mudar o tipo (encomenda ou compra)', () => h.pick('Que tipo?', ['encomenda', 'compra'], (k) => KIND[k], (k) => save(s, { kind: k }, 'Tipo mudado.'), [['Voltar', () => showSupplier(s)]])],
      ...FIELDS.map(([f, what, label, max]) => [`Mudar ${what}`, () => h.askText(`${label}?${s[f] ? ` (agora: ${s[f]})` : ''}`, {
        maxLength: max, optional: !!s[f], skipLabel: 'Apagar este dado', extra: [['Voltar', () => showSupplier(s)]],
        onAnswer: (v) => save(s, { [f]: v }, v == null ? 'Apagado.' : 'Guardado.'),
      })]),
      ['Mudar o nome', () => h.askText(`Nome atual: "${s.name}". Qual é o novo nome?`, { maxLength: 100, extra: [['Voltar', () => showSupplier(s)]], onAnswer: (n) => save(s, { name: cap(n) }, 'Nome mudado.') })],
      ['Ver outro fornecedor', supplierFlow],
      ['Fazer outra coisa', () => bot.start()],
    ];
    say('O que quer fazer?');
    return ask({ kind: 'choice', options: opts.map((o) => o[0]), onAnswer: (l) => opts.find((o) => o[0] === l)[1]() });
  }

  function save(s, patch, text) {
    guard(async () => {
      await put(`/suppliers/${s.id}`, bodyOf(s, patch));
      say(text);
      const list = await get('/suppliers');
      showSupplier(list.find((x) => x.id === s.id) || { ...s, ...patch });
    });
  }

  // Criar: tipo, telefone, email e dias de entrega (os três últimos podem saltar-se) -> resumo -> confirmar
  function createSupplier(name) {
    const s = { name };
    h.pick(`Que tipo de fornecedor é "${name}"?`, ['encomenda', 'compra'], (k) => KIND[k], (k) => {
      s.kind = k;
      h.askText('Telefone?', { maxLength: 30, optional: true, onAnswer: (phone) => {
        s.phone = phone;
        h.askText('Email?', { maxLength: 120, optional: true, onAnswer: (email) => {
          s.email = email;
          h.askText('Em que dias entrega? (ex.: Seg, Qua, Sex)', { maxLength: 100, optional: true, onAnswer: (days) => {
            s.delivery_days = days;
            const lines = [`Fornecedor "${s.name}"`, KIND[s.kind], s.phone && `tel. ${s.phone}`, s.email, s.delivery_days && `entrega ${s.delivery_days}`].filter(Boolean);
            h.confirm(`${lines.join(', ')}. Criar?`, () => guard(async () => {
              const r = await post('/suppliers', bodyOf(s));
              say(`Fornecedor "${s.name}" criado.`);
              showSupplier({ ...s, id: r.id, n_products: 0 });
            }), () => again('Fornecedor não criado.'), 'Criar');
          } });
        } });
      } });
    });
  }

  return { supplierFlow };
}
