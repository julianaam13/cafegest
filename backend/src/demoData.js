// Dados de demonstração (fictícios). Receitas e plano semanal baseados no "Plano Semanal" do café:
//  - segunda-feira: quantidades do PDF convertidas em doses (ver DOSES abaixo);
//  - terça a sábado: estimativas (marcadas "rever") até haver as quantidades reais.

// nome, telefone, email, dias de entrega, horário, tipo
export const SUPPLIERS = [
  ['Supermercado', '210 000 001', null, null, null, 'compra'],
  ['Talho', '910 000 002', 'talho@exemplo.pt', 'Seg, Qua, Sex', '07:00-09:00', 'encomenda'],
  ['Pastelaria', '910 000 003', 'pastelaria@exemplo.pt', 'Todos os dias', '06:30-07:30', 'encomenda'],
  ['Padaria', '910 000 004', 'padaria@exemplo.pt', 'Todos os dias', '06:00-07:30', 'encomenda'],
  ['Bebidas', '910 000 005', 'bebidas@exemplo.pt', 'Ter, Qui', '09:00-12:00', 'encomenda'],
];

// nome, categoria, unidade, stock, mínimo, fornecedor, custo médio (EUR), extras
// extras: { sale: aparece em Vendas, shelf: dura N dias, ago: última entrega há N dias, order: quantidade habitual, level: controlo por nível }
const SUP = 'Supermercado';
const TAL = 'Talho';
export const PRODUCTS = [
  // Mercearia
  ['Açúcar', 'Mercearia', 'kg', 0, 0, SUP, 1.1, { level: true }],
  ['Sal', 'Mercearia', 'kg', 0, 0, SUP, 0.5, { level: true }],
  ['Farinha de trigo', 'Mercearia', 'kg', 8, 5, SUP, 0.9, { order: 10 }],
  ['Arroz', 'Mercearia', 'kg', 18, 4, SUP, 1.4, { order: 10 }],
  ['Massa esparguete', 'Mercearia', 'kg', 5.5, 3, SUP, 1.3, { order: 5 }],
  ['Atum em lata', 'Mercearia', 'un', 20, 10, SUP, 1.2, { order: 24 }],
  ['Azeite', 'Mercearia', 'l', 4, 2, SUP, 6.5, { order: 5 }],
  ['Feijão', 'Mercearia', 'kg', 7, 2, SUP, 2.4, { order: 5 }],
  ['Grão-de-bico', 'Mercearia', 'kg', 3, 1, SUP, 2.2, { order: 3 }],
  ['Chocolate em pó', 'Mercearia', 'kg', 2, 1, SUP, 7, { order: 2 }],
  ['Batata frita', 'Congelados', 'kg', 15.5, 5, SUP, 2.2, { order: 15 }],
  ['Panados', 'Congelados', 'kg', 20, 6, SUP, 5.5, { order: 18 }],
  // Laticínios e ovos
  ['Leite', 'Laticínios', 'l', 30, 20, SUP, 0.85, { order: 24 }],
  ['Manteiga', 'Laticínios', 'kg', 2, 1.5, SUP, 9.5, { order: 2 }],
  ['Queijo fatiado', 'Laticínios', 'kg', 1.2, 1, SUP, 9, { order: 2 }],
  ['Ovos', 'Laticínios', 'un', 60, 30, SUP, 0.25, { order: 60 }],
  // Frescos (legumes e peixe)
  ['Tomate', 'Frescos', 'kg', 3, 2, SUP, 1.9, { order: 5 }],
  ['Alface', 'Frescos', 'un', 4, 3, SUP, 0.8, { order: 6 }],
  ['Cebola', 'Frescos', 'kg', 9, 2, SUP, 1.1, { order: 10 }],
  ['Batata', 'Frescos', 'kg', 60, 10, SUP, 0.9, { order: 25 }],
  ['Couve-coração', 'Frescos', 'un', 3, 2, SUP, 1.2, { order: 6 }],
  ['Couve', 'Frescos', 'un', 4, 2, SUP, 1, { order: 6 }],
  ['Cenoura', 'Frescos', 'kg', 6, 2, SUP, 1, { order: 5 }],
  ['Nabos', 'Frescos', 'kg', 2, 1, SUP, 1.2, { order: 5 }],
  ['Ervilhas', 'Frescos', 'kg', 0.5, 0.2, SUP, 3.2, {}],
  ['Grelos', 'Frescos', 'ramo', 2, 1, SUP, 1, {}],
  ['Salsa', 'Frescos', 'ramo', 3, 2, SUP, 0.5, {}],
  ['Carapau', 'Frescos', 'kg', 5.5, 2, SUP, 4.8, { order: 6 }],
  ['Bacalhau', 'Frescos', 'kg', 1, 0.5, SUP, 11, { order: 3 }],
  ['Amêijoas', 'Frescos', 'kg', 1, 0.5, SUP, 14, { order: 3 }],
  // Talho
  ['Fiambre (bloco)', 'Charcutaria', 'kg', 0.8, 1, TAL, 8, { order: 3 }],
  ['Frango', 'Carnes', 'kg', 36, 3, TAL, 5.2, { order: 15 }],
  ['Filetes', 'Carnes', 'kg', 2, 1, TAL, 7.5, { order: 4 }],
  ['Costela de porco', 'Carnes', 'kg', 12.5, 3, TAL, 5.9, { order: 12 }],
  ['Carne de porco', 'Carnes', 'kg', 12.5, 3, TAL, 6.2, { order: 8 }],
  ['Carne de vaca', 'Carnes', 'kg', 15, 3, TAL, 9.5, { order: 8 }],
  ['Orelha fumada', 'Carnes', 'un', 2, 1, TAL, 1.8, { order: 4 }],
  ['Bacon', 'Charcutaria', 'kg', 0.5, 0.25, TAL, 9, { order: 1 }],
  ['Chouriça', 'Charcutaria', 'un', 12, 4, TAL, 2.2, { order: 10 }],
  ['Costeletas', 'Carnes', 'kg', 6, 2, TAL, 6.8, { order: 6 }],
  ['Lombo de porco', 'Carnes', 'kg', 6.5, 2, TAL, 7.5, { order: 8 }],
  ['Alheiras', 'Charcutaria', 'un', 15, 8, TAL, 0.9, { order: 20 }],
  ['Fígado', 'Carnes', 'kg', 4.5, 1, TAL, 6.5, { order: 5 }],
  ['Tripas', 'Carnes', 'kg', 2, 1, TAL, 4.5, { order: 5 }],
  ['Peru', 'Carnes', 'kg', 6.5, 2, TAL, 6.9, { order: 7 }],
  // Padaria e pastelaria
  ['Pão de forma', 'Padaria', 'un', 6, 4, 'Padaria', 0.2, { order: 10 }],
  ['Pão', 'Padaria', 'un', 40, 30, 'Padaria', 0.18, { sale: true, order: 80, shelf: 1, ago: 0 }],
  ['Pastel de nata', 'Pastelaria', 'un', 30, 20, 'Pastelaria', 0.45, { sale: true, order: 60, shelf: 2, ago: 1 }],
  ['Croissant', 'Pastelaria', 'un', 20, 15, 'Pastelaria', 0.4, { sale: true, order: 30, shelf: 2, ago: 1 }],
  ['Bola de Berlim', 'Pastelaria', 'un', 10, 8, 'Pastelaria', 0.5, { sale: true, order: 20, shelf: 2, ago: 6 }],
  // Bebidas
  ['Café em grão', 'Bebidas', 'kg', 10, 4, 'Bebidas', 14, { order: 10 }],
  ['Compal Tutti Frutti', 'Bebidas', 'un', 24, 12, 'Bebidas', 0.7, { sale: true, order: 48 }],
  ['Cerveja', 'Bebidas', 'caixa', 3, 2, 'Bebidas', 11, { order: 2 }],
];

// Receitas: [nome, preço de venda, pratos/semana (estimativa), rever, [[produto, quantidade por dose], ...]]
// Segunda-feira: quantidades do PDF / doses assumidas (filetes 20, iscas 20, massa 20, costela 30, sopas 40).
export const RECIPES = [
  ['Filetes com arroz à primavera', 8.5, 20, false, [['Filetes', 0.15], ['Couve-coração', 0.05], ['Cenoura', 0.01], ['Couve', 0.05], ['Ervilhas', 0.01]]],
  ['Iscas com arroz', 8, 20, false, [['Bacalhau', 0.02], ['Farinha de trigo', 0.05], ['Ovos', 0.15], ['Salsa', 0.05], ['Cebola', 0.0075]]],
  ['Massa à lavrador', 8, 20, false, [['Carne de porco', 0.075], ['Carne de vaca', 0.075], ['Orelha fumada', 0.05], ['Bacon', 0.0125], ['Chouriça', 0.05], ['Cenoura', 0.015], ['Massa esparguete', 0.05], ['Couve-coração', 0.05]]],
  ['Costela assada no forno', 9, 30, false, [['Costela de porco', 0.4], ['Batata', 0.167]]],
  ['Sopa de legumes', 2, 40, false, [['Couve-coração', 0.025], ['Cenoura', 0.01], ['Nabos', 0.01], ['Cebola', 0.0075], ['Batata', 0.05]]],
  ['Sopa de nabos', 2, 40, false, [['Nabos', 0.025], ['Feijão', 0.0125], ['Batata', 0.05], ['Grelos', 0.025]]],
  // Acompanhamentos de todos os dias (1 dose = 1 dia), do PDF: arroz branco 2 kg, batata frita 2 pacotes (~2,5 kg).
  // A salada é uma estimativa (rever) até se saber a composição.
  ['Arroz branco', null, null, false, [['Arroz', 2]]],
  ['Batata frita', null, null, false, [['Batata frita', 2.5]]],
  ['Salada', null, null, true, [['Alface', 3], ['Tomate', 1], ['Cebola', 0.3]]],
  // Panados: não é acompanhamento, é um prato feito todos os dias (12 por dia, ~3 kg -> 0,25 kg por dose)
  ['Panados', null, null, false, [['Panados', 0.25]]],
  // terça a sábado: estimativas (rever)
  ['Feijoada à transmontana', 8.5, 25, true, [['Feijão', 0.1], ['Chouriça', 0.05], ['Carne de porco', 0.1], ['Couve', 0.04]]],
  ['Frango no forno', 7.5, 25, true, [['Frango', 0.35], ['Batata', 0.2], ['Cebola', 0.03]]],
  ['Costeletas à salsicheiro', 8, 20, true, [['Costeletas', 0.25], ['Chouriça', 0.03], ['Batata', 0.2]]],
  ['Canja', 2, 30, true, [['Frango', 0.05], ['Arroz', 0.02], ['Cebola', 0.01]]],
  ['Lombo no forno', 8.5, 25, true, [['Lombo de porco', 0.25], ['Batata', 0.2]]],
  ['Alheiras', 7.5, 20, true, [['Alheiras', 1]]],
  ['Carapau com arroz de feijão', 8, 20, true, [['Carapau', 0.25], ['Arroz', 0.08], ['Feijão', 0.04]]],
  ['Fígado de cebolada com batata cozida', 8, 20, true, [['Fígado', 0.2], ['Cebola', 0.1], ['Batata', 0.2]]],
  ['Rancho', 8.5, 25, true, [['Carne de vaca', 0.1], ['Grão-de-bico', 0.05], ['Massa esparguete', 0.05], ['Chouriça', 0.03]]],
  ['Papas de sarrabulho', 8, 20, true, [['Carne de porco', 0.15], ['Chouriça', 0.05], ['Farinha de trigo', 0.05]]],
  ['Tripas', 8, 20, true, [['Tripas', 0.25], ['Feijão', 0.08], ['Chouriça', 0.03]]],
  ['Frango estufado com esparguete', 7.5, 25, true, [['Frango', 0.3], ['Massa esparguete', 0.1], ['Cebola', 0.03]]],
  ['Peru no forno', 8.5, 20, true, [['Peru', 0.3], ['Batata', 0.2]]],
  ['Carne guisada', 8.5, 20, true, [['Carne de vaca', 0.2], ['Batata', 0.15], ['Cebola', 0.05], ['Cenoura', 0.02]]],
  ['Caldo-verde', 2, 40, true, [['Batata', 0.06], ['Couve', 0.02], ['Chouriça', 0.01], ['Azeite', 0.005]]],
  ['Cozido à portuguesa', 10, 30, true, [['Carne de vaca', 0.2], ['Chouriça', 0.05], ['Batata', 0.2], ['Cenoura', 0.05], ['Couve-coração', 0.05]]],
  ['Frango na brasa', 8, 30, true, [['Frango', 0.5]]],
  ['Carne à alentejana', 9, 25, true, [['Carne de porco', 0.15], ['Amêijoas', 0.12], ['Batata', 0.2], ['Cebola', 0.04], ['Azeite', 0.02]]],
  // lanches (fora do plano de almoços)
  ['Tosta mista', 3.2, 60, false, [['Pão de forma', 2], ['Queijo fatiado', 0.03], ['Fiambre (bloco)', 0.03], ['Manteiga', 0.01]]],
  ['Sandes de atum', 3.5, 40, false, [['Pão', 1], ['Atum em lata', 0.5], ['Alface', 0.1], ['Tomate', 0.04]]],
];

// Tipo de cada receita no plano: prato (por omissão), sopa ou "todos os dias" (acompanhamentos diários)
export const SOUPS = ['Sopa de legumes', 'Sopa de nabos', 'Canja', 'Caldo-verde', 'Papas de sarrabulho'];
export const DAILY = ['Arroz branco', 'Batata frita', 'Salada'];
// Pratos que entram no plano todos os dias (segunda a sábado), com as doses de cada dia
export const EVERY_DAY = [['Panados', 12]];
export const kindOf = (name) => (SOUPS.includes(name) ? 'sopa' : DAILY.includes(name) ? 'diario' : 'prato');

// Plano semanal: dia (1 = segunda) -> [[receita, doses]]. Os acompanhamentos (DAILY) entram com 1 dose por dia
// e os pratos de todos os dias (EVERY_DAY) com as suas doses.
export const PLAN = {
  1: [['Filetes com arroz à primavera', 20], ['Iscas com arroz', 20], ['Massa à lavrador', 20], ['Costela assada no forno', 30], ['Sopa de legumes', 40], ['Sopa de nabos', 40]],
  2: [['Feijoada à transmontana', 25], ['Frango no forno', 25], ['Costeletas à salsicheiro', 20], ['Sopa de legumes', 40], ['Canja', 30]],
  3: [['Lombo no forno', 25], ['Alheiras', 20], ['Carapau com arroz de feijão', 20], ['Sopa de legumes', 40]],
  4: [['Fígado de cebolada com batata cozida', 20], ['Rancho', 25], ['Papas de sarrabulho', 20], ['Sopa de legumes', 40]],
  5: [['Tripas', 20], ['Frango estufado com esparguete', 25], ['Peru no forno', 20], ['Carne guisada', 20], ['Caldo-verde', 40], ['Sopa de legumes', 40]],
  6: [['Cozido à portuguesa', 30], ['Frango na brasa', 30], ['Carne à alentejana', 25], ['Sopa de legumes', 40]],
};

// Pratos vendidos por dia da semana (para o histórico de pratos): receita -> dias em que se vende
export function recipeDays() {
  const m = new Map();
  for (const [day, list] of Object.entries(PLAN)) for (const [name] of list) m.set(name, [...(m.get(name) || []), Number(day)]);
  return m;
}

// Necessário por semana de cada produto (soma de doses x quantidade por dose), para afinar o stock da demonstração
export function weeklyNeed() {
  const rec = new Map(RECIPES.map((r) => [r[0], r]));
  const need = new Map();
  const add = (name, doses) => { for (const [p, q] of rec.get(name)[4]) need.set(p, (need.get(p) || 0) + q * doses); };
  for (const list of Object.values(PLAN)) for (const [name, doses] of list) add(name, doses);
  for (const name of DAILY) add(name, 6);
  for (const [name, doses] of EVERY_DAY) add(name, doses * 6);
  return need;
}
