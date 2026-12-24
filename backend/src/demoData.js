// Dados de demonstração (fictícios). Receitas e plano semanal baseados no "Plano Semanal" do café:
//  - segunda-feira: quantidades do PDF convertidas em doses (ver DOSES abaixo);
//  - terça a sábado: estimativas (marcadas "rever") até haver as quantidades reais.

// nome, telefone, email, dias de entrega, horário, tipo (fornecedores e contactos fictícios; distribuidores a confirmar)
export const SUPPLIERS = [
  ['Supermercado', null, null, null, null, 'compra'],
  ['Talho', '910 000 002', 'talho@exemplo.pt', 'Seg, Qua, Sex', '07:00-09:00', 'encomenda'],
  ['Pastelaria', '910 000 003', 'pastelaria@exemplo.pt', 'Todos os dias', '06:30-07:30', 'encomenda'],
  ['Padaria', '910 000 004', 'padaria@exemplo.pt', 'Todos os dias', '06:00-07:30', 'encomenda'],
  ['Salgados', '910 000 006', 'salgados@exemplo.pt', 'Seg, Qua, Sex', '07:00-08:00', 'encomenda'],
  ['Lanches', '910 000 007', 'lanches@exemplo.pt', 'Todos os dias', '06:30-07:30', 'encomenda'],
  ['Coca-Cola', '910 000 010', 'cocacola@exemplo.pt', 'Ter', '09:00-12:00', 'encomenda'],
  ['Sumol+Compal', '910 000 011', 'sumolcompal@exemplo.pt', 'Qui', '09:00-12:00', 'encomenda'],
  ['Super Bock', '910 000 012', 'superbock@exemplo.pt', 'Ter', '09:00-12:00', 'encomenda'],
  ['Luso', '910 000 013', 'luso@exemplo.pt', 'Qui', '09:00-12:00', 'encomenda'],
  ['Delta Cafés', '910 000 014', 'delta@exemplo.pt', 'Seg', '09:00-12:00', 'encomenda'],
  ['Olá', '910 000 015', 'ola@exemplo.pt', 'Qua', '10:00-12:00', 'encomenda'],
  ['Ferrero', '910 000 016', 'ferrero@exemplo.pt', 'Qua', '10:00-12:00', 'encomenda'],
  ['Mars', '910 000 017', 'mars@exemplo.pt', 'Qua', '10:00-12:00', 'encomenda'],
  ['Nestlé', '910 000 018', 'nestle@exemplo.pt', 'Qua', '10:00-12:00', 'encomenda'],
  ['Matutano', '910 000 019', 'matutano@exemplo.pt', 'Sex', '10:00-12:00', 'encomenda'],
  ['Pringles', '910 000 020', 'pringles@exemplo.pt', 'Sex', '10:00-12:00', 'encomenda'],
];

// nome, categoria, unidade, stock, mínimo, fornecedor, custo médio (EUR), extras
// mínimo: nos ingredientes dos pratos é o EXTRA além do que o plano da semana precisa (0 na carne e no peixe,
//   1 na despensa); nos produtos de venda ao balcão é o mínimo fixo que deve haver.
// extras: { sale: venda ao balcão (preço, procura/dia), shelf: dura N dias, ago: última entrega há N dias,
//   level: controlo por nível (há / pouco / acabou), made: feito no café (sem stock, só vendas) }
const SUP = 'Supermercado';
const TAL = 'Talho';
const sale = (price, perDay, more = {}) => ({ sale: { price, perDay }, ...more });
export const PRODUCTS = [
  // Mercearia
  ['Açúcar', 'Mercearia', 'kg', 0, 0, SUP, 1.1, { level: true }],
  ['Sal', 'Mercearia', 'kg', 0, 0, SUP, 0.5, { level: 'pouco' }],
  ['Farinha de trigo', 'Mercearia', 'kg', 8, 1, SUP, 0.9],
  ['Arroz', 'Mercearia', 'kg', 18, 1, SUP, 1.4],
  ['Massa esparguete', 'Mercearia', 'kg', 5.5, 1, SUP, 1.3],
  ['Azeite', 'Mercearia', 'l', 4, 1, SUP, 6.5],
  ['Feijão', 'Mercearia', 'kg', 7, 1, SUP, 2.4],
  ['Grão-de-bico', 'Mercearia', 'kg', 3, 1, SUP, 2.2],
  ['Chocolate em pó', 'Mercearia', 'kg', 2, 1, SUP, 7],
  ['Batata frita', 'Congelados', 'kg', 15.5, 1, SUP, 2.2],
  ['Panados', 'Congelados', 'kg', 20, 1, SUP, 5.5],
  // Laticínios e ovos
  ['Leite', 'Laticínios', 'l', 30, 12, SUP, 0.85],
  ['Manteiga', 'Laticínios', 'un', 6, 2, SUP, 2.4],
  ['Queijo fatiado', 'Laticínios', 'kg', 1.2, 1, SUP, 9],
  ['Ovos', 'Laticínios', 'un', 60, 12, SUP, 0.25],
  // Frescos (legumes e peixe)
  ['Tomate', 'Frescos', 'kg', 3, 1, SUP, 1.9],
  ['Alface', 'Frescos', 'un', 4, 1, SUP, 0.8],
  ['Cebola', 'Frescos', 'kg', 9, 1, SUP, 1.1],
  ['Batata', 'Frescos', 'kg', 60, 5, SUP, 0.9],
  ['Couve-coração', 'Frescos', 'un', 3, 1, SUP, 1.2],
  ['Couve', 'Frescos', 'un', 4, 1, SUP, 1],
  ['Cenoura', 'Frescos', 'un', 30, 5, SUP, 0.1],
  ['Nabos', 'Frescos', 'kg', 2, 1, SUP, 1.2],
  ['Ervilhas', 'Frescos', 'kg', 0.5, 0.2, SUP, 3.2],
  ['Grelos', 'Frescos', 'ramo', 2, 1, SUP, 1],
  ['Salsa', 'Frescos', 'ramo', 0, 0, SUP, 0.5, { level: 'acabou' }],
  ['Carapau', 'Frescos', 'kg', 5.5, 0, SUP, 4.8],
  ['Bacalhau', 'Frescos', 'kg', 1, 0, SUP, 11],
  ['Amêijoas', 'Frescos', 'kg', 1, 0, SUP, 14],
  // Talho (o mínimo é o extra: na carne compra-se só o que o plano precisa)
  ['Fiambre (bloco)', 'Charcutaria', 'kg', 0.8, 1, TAL, 8],
  ['Frango', 'Carnes', 'kg', 36, 0, TAL, 5.2],
  ['Filetes', 'Carnes', 'kg', 2, 0, TAL, 7.5],
  ['Costela de porco', 'Carnes', 'kg', 12.5, 0, TAL, 5.9],
  ['Carne de porco', 'Carnes', 'kg', 12.5, 0, TAL, 6.2],
  ['Carne de vaca', 'Carnes', 'kg', 15, 0, TAL, 9.5],
  ['Orelha fumada', 'Carnes', 'un', 2, 0, TAL, 1.8],
  ['Bacon', 'Charcutaria', 'kg', 0.5, 0, TAL, 9],
  ['Chouriça', 'Charcutaria', 'un', 12, 2, TAL, 2.2],
  ['Costeletas', 'Carnes', 'kg', 6, 0, TAL, 6.8],
  ['Lombo de porco', 'Carnes', 'kg', 6.5, 0, TAL, 7.5],
  ['Alheiras', 'Charcutaria', 'un', 15, 0, TAL, 0.9],
  ['Fígado', 'Carnes', 'kg', 4.5, 0, TAL, 6.5],
  ['Tripas', 'Carnes', 'kg', 2, 0, TAL, 4.5],
  ['Peru', 'Carnes', 'kg', 6.5, 0, TAL, 6.9],
  // Padaria (o pão de forma é para a tosta mista; não se vende sozinho)
  ['Pão de forma', 'Padaria', 'un', 6, 4, 'Padaria', 1.6],
  ['Pão', 'Padaria', 'un', 40, 30, 'Padaria', 0.18, sale(0.25, 90, { shelf: 1, ago: 0 })],
  ['Broa de milho', 'Padaria', 'un', 4, 2, 'Padaria', 1.8, sale(2.8, 4, { shelf: 3, ago: 1 })],
  ['Broa escura', 'Padaria', 'un', 3, 2, 'Padaria', 2, sale(3, 3, { shelf: 3, ago: 1 })],
  ['Regueifa', 'Padaria', 'un', 4, 2, 'Padaria', 1.5, sale(2.2, 4, { shelf: 2, ago: 1 })],
  ['Roca', 'Padaria', 'un', 3, 2, 'Padaria', 1.6, sale(2.5, 3, { shelf: 2, ago: 1 })],
  // Pastelaria
  ['Pastel de nata', 'Pastelaria', 'un', 30, 20, 'Pastelaria', 0.45, sale(1.2, 60, { shelf: 2, ago: 1 })],
  ['Bola de Berlim', 'Pastelaria', 'un', 10, 8, 'Pastelaria', 0.5, sale(1.4, 15, { shelf: 2, ago: 6 })],
  ['Croissant', 'Pastelaria', 'un', 20, 10, 'Pastelaria', 0.4, sale(1.1, 25, { shelf: 2, ago: 1 })],
  ['Queque', 'Pastelaria', 'un', 10, 6, 'Pastelaria', 0.35, sale(1, 10, { shelf: 3, ago: 1 })],
  ['Palmier', 'Pastelaria', 'un', 10, 6, 'Pastelaria', 0.4, sale(1.1, 8, { shelf: 3, ago: 1 })],
  ['Jesuíta', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.5, sale(1.3, 6, { shelf: 2, ago: 1 })],
  ['Mil-folhas', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.6, sale(1.5, 6, { shelf: 2, ago: 1 })],
  ['Éclair', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.55, sale(1.4, 6, { shelf: 2, ago: 1 })],
  ['Pastel de feijão', 'Pastelaria', 'un', 8, 4, 'Pastelaria', 0.4, sale(1.1, 6, { shelf: 3, ago: 1 })],
  ['Bolo de cenoura', 'Pastelaria', 'un', 8, 4, 'Pastelaria', 0.5, sale(1.3, 8, { shelf: 3, ago: 1 })],
  ['Pão de Deus', 'Pastelaria', 'un', 10, 6, 'Pastelaria', 0.45, sale(1.2, 10, { shelf: 2, ago: 1 })],
  ['Bolo de bolacha', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.7, sale(1.8, 5, { shelf: 3, ago: 1 })],
  ['Tarte de amêndoa', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.7, sale(1.8, 5, { shelf: 3, ago: 1 })],
  ['Travesseiro', 'Pastelaria', 'un', 6, 4, 'Pastelaria', 0.6, sale(1.6, 5, { shelf: 2, ago: 1 })],
  ['Queijada', 'Pastelaria', 'un', 8, 4, 'Pastelaria', 0.4, sale(1.1, 6, { shelf: 3, ago: 1 })],
  ['Húngaros', 'Pastelaria', 'un', 20, 10, 'Pastelaria', 0.15, sale(0.4, 20, { shelf: 7, ago: 2 })],
  // Salgados (fritos)
  ['Rissol de camarão', 'Salgados', 'un', 15, 10, 'Salgados', 0.45, sale(1.3, 15, { shelf: 1, ago: 0 })],
  ['Rissol de carne', 'Salgados', 'un', 15, 10, 'Salgados', 0.45, sale(1.3, 12, { shelf: 1, ago: 0 })],
  ['Pastel de bacalhau', 'Salgados', 'un', 15, 10, 'Salgados', 0.5, sale(1.4, 15, { shelf: 1, ago: 0 })],
  ['Croquete', 'Salgados', 'un', 15, 10, 'Salgados', 0.45, sale(1.3, 12, { shelf: 1, ago: 0 })],
  // Lanches (vêm feitos do fornecedor)
  ['Lanche Capital', 'Lanches', 'un', 10, 6, 'Lanches', 0.9, sale(2.2, 10, { shelf: 1, ago: 0 })],
  ['Lanche Pizza', 'Lanches', 'un', 10, 6, 'Lanches', 0.85, sale(2, 10, { shelf: 1, ago: 0 })],
  ['Lanche Salsicha', 'Lanches', 'un', 10, 6, 'Lanches', 0.85, sale(2, 8, { shelf: 1, ago: 0 })],
  ['Pão com chouriço', 'Lanches', 'un', 10, 6, 'Lanches', 0.8, sale(1.9, 12, { shelf: 1, ago: 0 })],
  // Feitos no café (sem stock: só vendas)
  ['Tosta mista', 'Feitos no café', 'un', 0, 0, null, null, sale(3.2, 25, { made: true })],
  ['Torrada', 'Feitos no café', 'un', 0, 0, null, null, sale(1.8, 20, { made: true })],
  ['Sandes mista', 'Feitos no café', 'un', 0, 0, null, null, sale(2.5, 12, { made: true })],
  // Café
  ['Café em grão', 'Cafés', 'kg', 10, 4, 'Delta Cafés', 14],
  // Refrigerantes e sumos
  ['Coca-Cola', 'Bebidas', 'un', 48, 24, 'Coca-Cola', 0.55, sale(1.6, 20)],
  ['Coca-Cola Zero', 'Bebidas', 'un', 24, 12, 'Coca-Cola', 0.55, sale(1.6, 10)],
  ['Fanta Laranja', 'Bebidas', 'un', 24, 12, 'Coca-Cola', 0.5, sale(1.5, 8)],
  ['Sprite', 'Bebidas', 'un', 24, 12, 'Coca-Cola', 0.5, sale(1.5, 5)],
  ['Sumol Laranja', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.5, sale(1.5, 8)],
  ['Sumol Ananás', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.5, sale(1.5, 6)],
  ['Compal Tutti Frutti', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 10)],
  ['Compal Laranja-Cenoura', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 6)],
  ['Compal Maracujá', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 5)],
  ['Compal Pêssego', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 7)],
  ['Compal Pêra', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 5)],
  ['Compal Manga', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 4)],
  ['Compal Ananás', 'Bebidas', 'un', 24, 12, 'Sumol+Compal', 0.7, sale(1.6, 4)],
  ['7Up', 'Bebidas', 'un', 24, 12, 'Super Bock', 0.5, sale(1.5, 4)],
  ['Ice Tea Limão', 'Bebidas', 'un', 24, 12, 'Super Bock', 0.55, sale(1.6, 10)],
  ['Ice Tea Pêssego', 'Bebidas', 'un', 24, 12, 'Super Bock', 0.55, sale(1.6, 8)],
  // Águas
  ['Água Luso 33 cl', 'Águas', 'un', 48, 24, 'Luso', 0.2, sale(0.8, 25)],
  ['Água Luso 50 cl', 'Águas', 'un', 48, 24, 'Luso', 0.25, sale(1, 20)],
  ['Água das Pedras 25 cl', 'Águas', 'un', 24, 12, 'Super Bock', 0.4, sale(1.2, 8)],
  // Cervejas
  ['Super Bock Mini 20 cl', 'Cervejas', 'un', 48, 24, 'Super Bock', 0.45, sale(1.1, 30)],
  ['Super Bock 33 cl', 'Cervejas', 'un', 24, 12, 'Super Bock', 0.6, sale(1.5, 15)],
  // Gelados
  ['Magnum Clássico', 'Gelados', 'un', 12, 6, 'Olá', 1.1, sale(2.5, 3)],
  ['Magnum Amêndoa', 'Gelados', 'un', 12, 6, 'Olá', 1.1, sale(2.5, 3)],
  ['Magnum Branco', 'Gelados', 'un', 12, 6, 'Olá', 1.1, sale(2.5, 2)],
  ['Magnum Double Chocolate', 'Gelados', 'un', 12, 6, 'Olá', 1.3, sale(2.8, 2)],
  ['Magnum Sandwich', 'Gelados', 'un', 12, 6, 'Olá', 1.2, sale(2.6, 2)],
  ['Cornetto Clássico', 'Gelados', 'un', 12, 6, 'Olá', 0.9, sale(2.2, 3)],
  ['Cornetto Morango', 'Gelados', 'un', 12, 6, 'Olá', 0.9, sale(2.2, 2)],
  ['Cornetto Chocolate', 'Gelados', 'un', 12, 6, 'Olá', 0.9, sale(2.2, 2)],
  ['Calippo', 'Gelados', 'un', 12, 6, 'Olá', 0.6, sale(1.6, 3)],
  ['Solero', 'Gelados', 'un', 12, 6, 'Olá', 0.8, sale(2, 2)],
  ['Epá', 'Gelados', 'un', 12, 6, 'Olá', 0.6, sale(1.6, 3)],
  ['Super Maxi', 'Gelados', 'un', 12, 6, 'Olá', 0.5, sale(1.4, 2)],
  // Chocolates
  ['Kinder Bueno', 'Chocolates', 'un', 24, 10, 'Ferrero', 0.7, sale(1.5, 6)],
  ['Kinder Bueno White', 'Chocolates', 'un', 12, 6, 'Ferrero', 0.7, sale(1.5, 3)],
  ['Kinder Ovo', 'Chocolates', 'un', 12, 6, 'Ferrero', 0.8, sale(1.6, 3)],
  ['Kinder Maxi', 'Chocolates', 'un', 24, 10, 'Ferrero', 0.3, sale(0.7, 5)],
  ['Kinder Délice', 'Chocolates', 'un', 12, 6, 'Ferrero', 0.4, sale(0.9, 3)],
  ['Kinder Country', 'Chocolates', 'un', 12, 6, 'Ferrero', 0.35, sale(0.8, 3)],
  ['Twix', 'Chocolates', 'un', 24, 10, 'Mars', 0.5, sale(1.2, 5)],
  ['Snickers', 'Chocolates', 'un', 24, 10, 'Mars', 0.5, sale(1.2, 5)],
  ['Mars', 'Chocolates', 'un', 24, 10, 'Mars', 0.5, sale(1.2, 4)],
  ['M&M\'s Chocolate', 'Chocolates', 'un', 12, 6, 'Mars', 0.6, sale(1.3, 3)],
  ['M&M\'s Amendoim', 'Chocolates', 'un', 12, 6, 'Mars', 0.6, sale(1.3, 3)],
  ['Maltesers', 'Chocolates', 'un', 12, 6, 'Mars', 0.6, sale(1.3, 3)],
  ['Kit Kat', 'Chocolates', 'un', 24, 10, 'Nestlé', 0.5, sale(1.2, 5)],
  ['Lion', 'Chocolates', 'un', 12, 6, 'Nestlé', 0.5, sale(1.2, 3)],
  ['Smarties', 'Chocolates', 'un', 12, 6, 'Nestlé', 0.55, sale(1.3, 2)],
  // Batata frita de pacote
  ['Lay\'s', 'Batata frita de pacote', 'un', 24, 10, 'Matutano', 0.5, sale(1.2, 6)],
  ['Ruffles', 'Batata frita de pacote', 'un', 24, 10, 'Matutano', 0.5, sale(1.2, 5)],
  ['Doritos', 'Batata frita de pacote', 'un', 12, 6, 'Matutano', 0.6, sale(1.4, 3)],
  ['Pringles Original', 'Batata frita de pacote', 'un', 12, 6, 'Pringles', 1.1, sale(2.3, 2)],
  ['Pringles Paprika', 'Batata frita de pacote', 'un', 12, 6, 'Pringles', 1.1, sale(2.3, 2)],
];

// Receitas: [nome, preço de venda (pratos do dia: 6 €; sopas sem preço até confirmar), pratos/semana (estimativa), rever, [[produto, quantidade por dose], ...]]
// Segunda-feira: quantidades do PDF / doses assumidas (filetes 20, iscas 20, massa 20, costela 30, sopas 40).
export const RECIPES = [
  ['Filetes com arroz à primavera', 6, 20, false, [['Filetes', 0.15], ['Couve-coração', 0.05], ['Cenoura', 0.1], ['Couve', 0.05], ['Ervilhas', 0.01]]],
  ['Iscas com arroz', 6, 20, false, [['Bacalhau', 0.02], ['Farinha de trigo', 0.05], ['Ovos', 0.15], ['Salsa', 0.05], ['Cebola', 0.0075]]],
  ['Massa à lavrador', 6, 20, false, [['Carne de porco', 0.075], ['Carne de vaca', 0.075], ['Orelha fumada', 0.05], ['Bacon', 0.0125], ['Chouriça', 0.05], ['Cenoura', 0.15], ['Massa esparguete', 0.05], ['Couve-coração', 0.05]]],
  ['Costela assada no forno', 6, 30, false, [['Costela de porco', 0.4], ['Batata', 0.167]]],
  ['Sopa de legumes', null, 40, false, [['Couve-coração', 0.025], ['Cenoura', 0.1], ['Nabos', 0.01], ['Cebola', 0.0075], ['Batata', 0.05]]],
  ['Sopa de nabos', null, 40, false, [['Nabos', 0.025], ['Feijão', 0.0125], ['Batata', 0.05], ['Grelos', 0.025]]],
  // Acompanhamentos de todos os dias (1 dose = 1 dia), do PDF: arroz branco 2 kg, batata frita 2 pacotes (~2,5 kg).
  // A salada é uma estimativa (rever) até se saber a composição.
  ['Arroz branco', null, null, false, [['Arroz', 2]]],
  ['Batata frita', null, null, false, [['Batata frita', 2.5]]],
  ['Salada', null, null, true, [['Alface', 3], ['Tomate', 1], ['Cebola', 0.3]]],
  // Panados: não é acompanhamento, é um prato feito todos os dias (12 por dia, ~3 kg -> 0,25 kg por dose)
  ['Panados', 6, null, false, [['Panados', 0.25]]],
  // terça a sábado: estimativas (rever)
  ['Feijoada à transmontana', 6, 25, true, [['Feijão', 0.1], ['Chouriça', 0.05], ['Carne de porco', 0.1], ['Couve', 0.04]]],
  ['Frango no forno', 6, 25, true, [['Frango', 0.35], ['Batata', 0.2], ['Cebola', 0.03]]],
  ['Costeletas à salsicheiro', 6, 20, true, [['Costeletas', 0.25], ['Chouriça', 0.03], ['Batata', 0.2]]],
  ['Canja', null, 30, true, [['Frango', 0.05], ['Arroz', 0.02], ['Cebola', 0.01]]],
  ['Lombo no forno', 6, 25, true, [['Lombo de porco', 0.25], ['Batata', 0.2]]],
  ['Alheiras', 6, 20, true, [['Alheiras', 1]]],
  ['Carapau com arroz de feijão', 6, 20, true, [['Carapau', 0.25], ['Arroz', 0.08], ['Feijão', 0.04]]],
  ['Fígado de cebolada com batata cozida', 6, 20, true, [['Fígado', 0.2], ['Cebola', 0.1], ['Batata', 0.2]]],
  ['Rancho', 6, 25, true, [['Carne de vaca', 0.1], ['Grão-de-bico', 0.05], ['Massa esparguete', 0.05], ['Chouriça', 0.03]]],
  ['Papas de sarrabulho', null, 20, true, [['Carne de porco', 0.15], ['Chouriça', 0.05], ['Farinha de trigo', 0.05]]],
  ['Tripas', 6, 20, true, [['Tripas', 0.25], ['Feijão', 0.08], ['Chouriça', 0.03]]],
  ['Frango estufado com esparguete', 6, 25, true, [['Frango', 0.3], ['Massa esparguete', 0.1], ['Cebola', 0.03]]],
  ['Peru no forno', 6, 20, true, [['Peru', 0.3], ['Batata', 0.2]]],
  ['Carne guisada', 6, 20, true, [['Carne de vaca', 0.2], ['Batata', 0.15], ['Cebola', 0.05], ['Cenoura', 0.2]]],
  ['Caldo-verde', null, 40, true, [['Batata', 0.06], ['Couve', 0.02], ['Chouriça', 0.01], ['Azeite', 0.005]]],
  ['Cozido à portuguesa', 6, 30, true, [['Carne de vaca', 0.2], ['Chouriça', 0.05], ['Batata', 0.2], ['Cenoura', 0.5], ['Couve-coração', 0.05]]],
  ['Frango na brasa', 6, 30, true, [['Frango', 0.5]]],
  ['Carne à alentejana', 6, 25, true, [['Carne de porco', 0.15], ['Amêijoas', 0.12], ['Batata', 0.2], ['Cebola', 0.04], ['Azeite', 0.02]]],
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
