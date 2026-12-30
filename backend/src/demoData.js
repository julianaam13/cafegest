// Dados de demonstração (fictícios). Receitas e plano semanal baseados no "Plano Semanal" do café:
//  - segunda-feira: quantidades do PDF convertidas em doses;
//  - terça a sábado: estimativas (marcadas "rever") até haver as quantidades reais.
// Tudo o que se pesa está em kg / l; as bebidas, bolos e chocolates contam-se à unidade e
// encomendam-se na embalagem do fornecedor (grade, pack, caixa).

const WEEKLY = 'Segunda (encomenda à sexta)';
// nome, telefone, email, dias de entrega, horário, tipo, entrega (contactos fictícios)
export const SUPPLIERS = [
  ['Supermercado', null, null, null, null, 'compra', 'semanal'],
  ['Talho', '910 000 002', 'talho@exemplo.pt', WEEKLY, '07:00-09:00', 'encomenda', 'semanal'],
  ['Pastelaria', '910 000 003', 'pastelaria@exemplo.pt', 'Todos os dias', '06:30-07:30', 'encomenda', 'diario'],
  ['Padaria', '910 000 004', 'padaria@exemplo.pt', 'Todos os dias', '06:00-07:30', 'encomenda', 'diario'],
  ['Salgados', '910 000 006', 'salgados@exemplo.pt', 'Todos os dias', '07:00-08:00', 'encomenda', 'diario'],
  ['Lanches', '910 000 007', 'lanches@exemplo.pt', 'Todos os dias', '06:30-07:30', 'encomenda', 'diario'],
  ['Fruta', '910 000 008', 'fruta@exemplo.pt', 'Todos os dias', '07:00-08:30', 'encomenda', 'diario'],
  ['Coca-Cola', '910 000 010', 'cocacola@exemplo.pt', WEEKLY, '09:00-12:00', 'encomenda', 'semanal'],
  ['Sumol+Compal', '910 000 011', 'sumolcompal@exemplo.pt', WEEKLY, '09:00-12:00', 'encomenda', 'semanal'],
  ['Super Bock', '910 000 012', 'superbock@exemplo.pt', WEEKLY, '09:00-12:00', 'encomenda', 'semanal'],
  ['Luso', '910 000 013', 'luso@exemplo.pt', WEEKLY, '09:00-12:00', 'encomenda', 'semanal'],
  ['Delta Cafés', '910 000 014', 'delta@exemplo.pt', WEEKLY, '09:00-12:00', 'encomenda', 'semanal'],
  ['Olá', '910 000 015', 'ola@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
  ['Ferrero', '910 000 016', 'ferrero@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
  ['Mars', '910 000 017', 'mars@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
  ['Nestlé', '910 000 018', 'nestle@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
  ['Matutano', '910 000 019', 'matutano@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
  ['Pringles', '910 000 020', 'pringles@exemplo.pt', WEEKLY, '10:00-12:00', 'encomenda', 'semanal'],
];

// nome, categoria, unidade, stock, fornecedor, custo médio (EUR), extras
// stock: número fixo, ou { plan: f } = f vezes o que o plano ainda precisa até ao fim da semana
//   (ao domingo, a semana seguinte; com thisWeek, ao domingo é 0)
//   (assim a demonstração mostra coisas a comprar em qualquer dia da semana).
// extras: sale: venda ao balcão (preço, procura/dia) | level: há / pouco / acabou | pack: [tamanho, nome]
//   daily: entrega diária combinada | made: feito no café, com os ingredientes de cada unidade
const SUP = 'Supermercado';
const TAL = 'Talho';
const sale = (price, perDay, more = {}) => ({ sale: { price, perDay }, ...more });
const plan = (f) => ({ plan: f });
// Talho: chega à segunda e dá para esta semana (por isso a sugestão é a da semana seguinte)
const week = (f) => ({ plan: f, thisWeek: true });
const box = (n, name = 'caixa') => ({ pack: [n, name] });
export const PRODUCTS = [
  // Mercearia
  ['Açúcar', 'Mercearia', 'kg', 0, SUP, 1.1, { level: true }],
  ['Sal', 'Mercearia', 'kg', 0, SUP, 0.5, { level: 'pouco' }],
  ['Farinha de trigo', 'Mercearia', 'kg', plan(1.4), SUP, 0.9],
  ['Arroz', 'Mercearia', 'kg', plan(0.8), SUP, 1.4],
  ['Massa esparguete', 'Mercearia', 'kg', plan(1.5), SUP, 1.3],
  ['Azeite', 'Mercearia', 'l', 0, SUP, 6.5, { level: 'pouco' }],
  ['Feijão', 'Mercearia', 'kg', plan(1.2), SUP, 2.4],
  ['Grão-de-bico', 'Mercearia', 'kg', plan(1.5), SUP, 2.2],
  ['Chocolate em pó', 'Mercearia', 'kg', 2, SUP, 7],
  ['Batata frita', 'Congelados', 'kg', plan(0.7), SUP, 2.2],
  ['Panados', 'Congelados', 'kg', plan(1.1), SUP, 5.5],
  // Laticínios e ovos
  ['Leite', 'Laticínios', 'l', 30, SUP, 0.85],
  ['Manteiga', 'Laticínios', 'kg', 1.5, SUP, 9.6],
  ['Queijo fatiado', 'Laticínios', 'kg', 2.5, SUP, 9],
  ['Ovos', 'Laticínios', 'un', plan(1.3), SUP, 0.25],
  // Frescos (legumes e peixe)
  ['Tomate', 'Frescos', 'kg', plan(0.5), SUP, 1.9],
  ['Alface', 'Frescos', 'kg', 0.5, SUP, 1.6],
  ['Cebola', 'Frescos', 'kg', plan(0.4), SUP, 1.1],
  ['Batata', 'Frescos', 'kg', plan(1.1), SUP, 0.9],
  ['Couve-coração', 'Frescos', 'kg', plan(1.2), SUP, 1.2],
  ['Couve', 'Frescos', 'kg', plan(1.2), SUP, 1],
  ['Cenoura', 'Frescos', 'kg', plan(0.9), SUP, 1],
  ['Nabos', 'Frescos', 'kg', plan(1.3), SUP, 1.2],
  ['Ervilhas', 'Frescos', 'kg', plan(1.5), SUP, 3.2],
  ['Grelos', 'Frescos', 'kg', plan(1.2), SUP, 2],
  ['Salsa', 'Frescos', 'kg', 0, SUP, 5, { level: 'acabou' }],
  ['Carapau', 'Frescos', 'kg', plan(1), SUP, 4.8],
  ['Bacalhau', 'Frescos', 'kg', plan(1.2), SUP, 11],
  ['Amêijoas', 'Frescos', 'kg', plan(0.3), SUP, 14],
  // Talho (encomenda à sexta, chega à segunda)
  ['Fiambre (bloco)', 'Charcutaria', 'kg', 1.5, TAL, 8],
  ['Coxas de frango', 'Carnes', 'kg', week(1.1), TAL, 4.2],
  ['Filetes', 'Carnes', 'kg', week(1.1), TAL, 7.5],
  ['Costela de porco', 'Carnes', 'kg', week(1.1), TAL, 5.9],
  ['Carne de porco', 'Carnes', 'kg', week(1.1), TAL, 6.2],
  ['Carne de vaca', 'Carnes', 'kg', week(1.1), TAL, 9.5],
  ['Orelha fumada', 'Carnes', 'kg', week(1.1), TAL, 4.5],
  ['Bacon', 'Charcutaria', 'kg', week(1.1), TAL, 9],
  ['Chouriça', 'Charcutaria', 'kg', week(1.1), TAL, 8.8],
  ['Costeletas', 'Carnes', 'kg', week(1.1), TAL, 6.8],
  ['Lombo de porco', 'Carnes', 'kg', week(1.1), TAL, 7.5],
  ['Alheiras', 'Charcutaria', 'kg', week(1.1), TAL, 6],
  ['Fígado', 'Carnes', 'kg', week(1.1), TAL, 6.5],
  ['Tripas', 'Carnes', 'kg', week(1.1), TAL, 4.5],
  ['Peru', 'Carnes', 'kg', week(1.1), TAL, 6.9],
  // Padaria (entrega todos os dias). O pão e o pão de forma são para as sandes, tostas e torradas.
  ['Pão', 'Padaria', 'un', 10, 'Padaria', 0.15, { daily: 40 }],
  ['Pão de forma fatiado', 'Padaria', 'kg', 0.5, 'Padaria', 3, { daily: 3 }],
  ['Broa de milho', 'Padaria', 'un', 1, 'Padaria', 1.8, sale(2.8, 4, { daily: 4 })],
  ['Broa escura', 'Padaria', 'un', 1, 'Padaria', 2, sale(3, 3, { daily: 3 })],
  ['Regueifa', 'Padaria', 'un', 0, 'Padaria', 1.5, sale(2.2, 4, { daily: 4 })],
  ['Roca', 'Padaria', 'un', 1, 'Padaria', 1.6, sale(2.5, 3, { daily: 3 })],
  // Pastelaria (todos os dias)
  ['Pastel de nata', 'Pastelaria', 'un', 4, 'Pastelaria', 0.45, sale(1.2, 60, { daily: 60 })],
  ['Bola de Berlim', 'Pastelaria', 'un', 2, 'Pastelaria', 0.5, sale(1.4, 15, { daily: 15 })],
  ['Croissant', 'Pastelaria', 'un', 3, 'Pastelaria', 0.4, sale(1.1, 25, { daily: 25 })],
  ['Queque', 'Pastelaria', 'un', 2, 'Pastelaria', 0.35, sale(1, 10, { daily: 10 })],
  ['Palmier', 'Pastelaria', 'un', 2, 'Pastelaria', 0.4, sale(1.1, 8, { daily: 8 })],
  ['Jesuíta', 'Pastelaria', 'un', 1, 'Pastelaria', 0.5, sale(1.3, 6, { daily: 6 })],
  ['Mil-folhas', 'Pastelaria', 'un', 1, 'Pastelaria', 0.6, sale(1.5, 6, { daily: 6 })],
  ['Éclair', 'Pastelaria', 'un', 1, 'Pastelaria', 0.55, sale(1.4, 6, { daily: 6 })],
  ['Pastel de feijão', 'Pastelaria', 'un', 2, 'Pastelaria', 0.4, sale(1.1, 6, { daily: 6 })],
  ['Bolo de cenoura', 'Pastelaria', 'un', 2, 'Pastelaria', 0.5, sale(1.3, 8, { daily: 8 })],
  ['Pão de Deus', 'Pastelaria', 'un', 2, 'Pastelaria', 0.45, sale(1.2, 10, { daily: 10 })],
  ['Tarte de amêndoa', 'Pastelaria', 'un', 1, 'Pastelaria', 0.7, sale(1.8, 5, { daily: 5 })],
  ['Travesseiro', 'Pastelaria', 'un', 1, 'Pastelaria', 0.6, sale(1.6, 5, { daily: 5 })],
  ['Queijada', 'Pastelaria', 'un', 2, 'Pastelaria', 0.4, sale(1.1, 6, { daily: 6 })],
  ['Húngaros', 'Pastelaria', 'un', 6, 'Pastelaria', 0.15, sale(0.4, 20, { daily: 20 })],
  // Salgados (todos os dias)
  ['Rissol de camarão', 'Salgados', 'un', 2, 'Salgados', 0.45, sale(1.3, 15, { daily: 15 })],
  ['Rissol de carne', 'Salgados', 'un', 1, 'Salgados', 0.45, sale(1.3, 12, { daily: 12 })],
  ['Pastel de bacalhau', 'Salgados', 'un', 2, 'Salgados', 0.5, sale(1.4, 15, { daily: 15 })],
  ['Croquete', 'Salgados', 'un', 1, 'Salgados', 0.45, sale(1.3, 12, { daily: 12 })],
  // Lanches (vêm feitos do fornecedor, todos os dias)
  ['Lanche Capital', 'Lanches', 'un', 1, 'Lanches', 0.9, sale(2.2, 10, { daily: 10 })],
  ['Lanche Pizza', 'Lanches', 'un', 1, 'Lanches', 0.85, sale(2, 10, { daily: 10 })],
  ['Lanche Salsicha', 'Lanches', 'un', 0, 'Lanches', 0.85, sale(2, 8, { daily: 8 })],
  ['Pão com chouriço', 'Lanches', 'un', 1, 'Lanches', 0.8, sale(1.9, 12, { daily: 12 })],
  // Fruta (fornecedor de fruta, todos os dias)
  ['Laranja', 'Fruta', 'kg', 1, 'Fruta', 1.2, { daily: 2 }],
  ['Maçã', 'Fruta', 'kg', 1, 'Fruta', 1.5, { daily: 2 }],
  ['Banana', 'Fruta', 'kg', 1, 'Fruta', 1.4, { daily: 2 }],
  ['Pera', 'Fruta', 'kg', 1, 'Fruta', 1.6],
  ['Tangerina', 'Fruta', 'kg', 1, 'Fruta', 1.8],
  ['Uva', 'Fruta', 'kg', 0.5, 'Fruta', 3],
  ['Pêssego', 'Fruta', 'kg', 0, 'Fruta', 2.5],
  ['Manga', 'Fruta', 'kg', 0, 'Fruta', 3.5],
  ['Melão', 'Fruta', 'kg', 0, 'Fruta', 1.5],
  ['Melancia', 'Fruta', 'kg', 0, 'Fruta', 0.9],
  // Feitos no café: não têm stock próprio; cada venda gasta os ingredientes
  ['Tosta mista', 'Feitos no café', 'un', 0, null, null, sale(3, 25, { made: [['Pão de forma fatiado', 0.07], ['Fiambre (bloco)', 0.02], ['Queijo fatiado', 0.02], ['Manteiga', 0.005]] })],
  ['Torrada', 'Feitos no café', 'un', 0, null, null, sale(2.4, 20, { made: [['Pão de forma fatiado', 0.07], ['Manteiga', 0.015]] })],
  ['Sandes mista', 'Feitos no café', 'un', 0, null, null, sale(2.5, 12, { made: [['Pão', 1], ['Fiambre (bloco)', 0.02], ['Queijo fatiado', 0.02]] })],
  ['Sandes de fiambre', 'Feitos no café', 'un', 0, null, null, sale(2, 6, { made: [['Pão', 1], ['Fiambre (bloco)', 0.03]] })],
  ['Sandes de queijo', 'Feitos no café', 'un', 0, null, null, sale(2, 5, { made: [['Pão', 1], ['Queijo fatiado', 0.03]] })],
  // Café
  ['Café em grão', 'Cafés', 'kg', 6, 'Delta Cafés', 14],
  // Refrigerantes e sumos (packs de 24)
  ['Coca-Cola lata 33 cl', 'Bebidas', 'un', 60, 'Coca-Cola', 0.55, sale(1.6, 20, box(24, 'pack'))],
  ['Coca-Cola Zero lata 33 cl', 'Bebidas', 'un', 40, 'Coca-Cola', 0.55, sale(1.6, 10, box(24, 'pack'))],
  ['Fanta Laranja lata 33 cl', 'Bebidas', 'un', 30, 'Coca-Cola', 0.5, sale(1.5, 8, box(24, 'pack'))],
  ['Sprite lata 33 cl', 'Bebidas', 'un', 20, 'Coca-Cola', 0.5, sale(1.5, 5, box(24, 'pack'))],
  ['Sumol Laranja lata 33 cl', 'Bebidas', 'un', 30, 'Sumol+Compal', 0.5, sale(1.5, 8, box(24, 'pack'))],
  ['Sumol Ananás lata 33 cl', 'Bebidas', 'un', 24, 'Sumol+Compal', 0.5, sale(1.5, 6, box(24, 'pack'))],
  ['Compal Tutti Frutti 20 cl', 'Bebidas', 'un', 40, 'Sumol+Compal', 0.7, sale(1.6, 10, box(24, 'pack'))],
  ['Compal Laranja-Cenoura 20 cl', 'Bebidas', 'un', 24, 'Sumol+Compal', 0.7, sale(1.6, 6, box(24, 'pack'))],
  ['Compal Maracujá 20 cl', 'Bebidas', 'un', 20, 'Sumol+Compal', 0.7, sale(1.6, 5, box(24, 'pack'))],
  ['Compal Pêssego 20 cl', 'Bebidas', 'un', 30, 'Sumol+Compal', 0.7, sale(1.6, 7, box(24, 'pack'))],
  ['Compal Pêra 20 cl', 'Bebidas', 'un', 20, 'Sumol+Compal', 0.7, sale(1.6, 5, box(24, 'pack'))],
  ['Compal Manga 20 cl', 'Bebidas', 'un', 16, 'Sumol+Compal', 0.7, sale(1.6, 4, box(24, 'pack'))],
  ['Compal Ananás 20 cl', 'Bebidas', 'un', 16, 'Sumol+Compal', 0.7, sale(1.6, 4, box(24, 'pack'))],
  ['7Up lata 33 cl', 'Bebidas', 'un', 16, 'Super Bock', 0.5, sale(1.5, 4, box(24, 'pack'))],
  ['Ice Tea Limão lata 33 cl', 'Bebidas', 'un', 40, 'Super Bock', 0.55, sale(1.6, 10, box(24, 'pack'))],
  ['Ice Tea Pêssego lata 33 cl', 'Bebidas', 'un', 30, 'Super Bock', 0.55, sale(1.6, 8, box(24, 'pack'))],
  // Águas
  ['Água Luso 33 cl', 'Águas', 'un', 80, 'Luso', 0.2, sale(0.8, 25, box(24, 'pack'))],
  ['Água Luso 50 cl', 'Águas', 'un', 60, 'Luso', 0.25, sale(1, 20, box(24, 'pack'))],
  ['Água Luso 1,5 l', 'Águas', 'un', 12, 'Luso', 0.5, sale(1.8, 3, box(6, 'pack'))],
  ['Água das Pedras 25 cl', 'Águas', 'un', 30, 'Super Bock', 0.4, sale(1.2, 8, box(24, 'pack'))],
  // Cervejas (grades de 24): por semana ~20 grades das normais e ~5 das minis
  ['Super Bock 33 cl', 'Cervejas', 'un', 100, 'Super Bock', 0.6, sale(1.5, 68, box(24, 'grade'))],
  ['Super Bock Mini 20 cl', 'Cervejas', 'un', 60, 'Super Bock', 0.45, sale(1.1, 17, box(24, 'grade'))],
  // Gelados (caixas)
  ['Magnum Clássico', 'Gelados', 'un', 15, 'Olá', 1.1, sale(2.5, 3, box(20))],
  ['Magnum Amêndoa', 'Gelados', 'un', 12, 'Olá', 1.1, sale(2.5, 3, box(20))],
  ['Magnum Branco', 'Gelados', 'un', 10, 'Olá', 1.1, sale(2.5, 2, box(20))],
  ['Magnum Double Chocolate', 'Gelados', 'un', 10, 'Olá', 1.3, sale(2.8, 2, box(20))],
  ['Magnum Sandwich', 'Gelados', 'un', 8, 'Olá', 1.2, sale(2.6, 2, box(20))],
  ['Cornetto Clássico', 'Gelados', 'un', 15, 'Olá', 0.9, sale(2.2, 3, box(24))],
  ['Cornetto Morango', 'Gelados', 'un', 10, 'Olá', 0.9, sale(2.2, 2, box(24))],
  ['Cornetto Chocolate', 'Gelados', 'un', 10, 'Olá', 0.9, sale(2.2, 2, box(24))],
  ['Calippo', 'Gelados', 'un', 20, 'Olá', 0.6, sale(1.6, 3, box(30))],
  ['Solero', 'Gelados', 'un', 10, 'Olá', 0.8, sale(2, 2, box(24))],
  ['Epá', 'Gelados', 'un', 20, 'Olá', 0.6, sale(1.6, 3, box(30))],
  ['Super Maxi', 'Gelados', 'un', 12, 'Olá', 0.5, sale(1.4, 2, box(30))],
  // Chocolates (caixas)
  ['Kinder Bueno', 'Chocolates', 'un', 30, 'Ferrero', 0.7, sale(1.5, 6, box(30))],
  ['Kinder Bueno White', 'Chocolates', 'un', 20, 'Ferrero', 0.7, sale(1.5, 3, box(30))],
  ['Kinder Ovo', 'Chocolates', 'un', 18, 'Ferrero', 0.8, sale(1.6, 3, box(36))],
  ['Kinder Maxi', 'Chocolates', 'un', 30, 'Ferrero', 0.3, sale(0.7, 5, box(36))],
  ['Kinder Délice', 'Chocolates', 'un', 15, 'Ferrero', 0.4, sale(0.9, 3, box(20))],
  ['Kinder Country', 'Chocolates', 'un', 20, 'Ferrero', 0.35, sale(0.8, 3, box(40))],
  ['Twix', 'Chocolates', 'un', 25, 'Mars', 0.5, sale(1.2, 5, box(30))],
  ['Snickers', 'Chocolates', 'un', 25, 'Mars', 0.5, sale(1.2, 5, box(24))],
  ['Mars', 'Chocolates', 'un', 20, 'Mars', 0.5, sale(1.2, 4, box(24))],
  ['M&M\'s Chocolate', 'Chocolates', 'un', 15, 'Mars', 0.6, sale(1.3, 3, box(24))],
  ['M&M\'s Amendoim', 'Chocolates', 'un', 15, 'Mars', 0.6, sale(1.3, 3, box(24))],
  ['Maltesers', 'Chocolates', 'un', 15, 'Mars', 0.6, sale(1.3, 3, box(25))],
  ['Kit Kat', 'Chocolates', 'un', 25, 'Nestlé', 0.5, sale(1.2, 5, box(24))],
  ['Lion', 'Chocolates', 'un', 15, 'Nestlé', 0.5, sale(1.2, 3, box(24))],
  ['Smarties', 'Chocolates', 'un', 10, 'Nestlé', 0.55, sale(1.3, 2, box(24))],
  // Batata frita de pacote (caixas)
  ['Lay\'s pacote pequeno', 'Batata frita de pacote', 'un', 30, 'Matutano', 0.5, sale(1.2, 6, box(24))],
  ['Lay\'s pacote grande', 'Batata frita de pacote', 'un', 8, 'Matutano', 1.2, sale(2.5, 2, box(12))],
  ['Ruffles pacote pequeno', 'Batata frita de pacote', 'un', 25, 'Matutano', 0.5, sale(1.2, 5, box(24))],
  ['Doritos', 'Batata frita de pacote', 'un', 15, 'Matutano', 0.6, sale(1.4, 3, box(20))],
  ['Pringles Original', 'Batata frita de pacote', 'un', 10, 'Pringles', 1.1, sale(2.3, 2, box(12))],
  ['Pringles Paprika', 'Batata frita de pacote', 'un', 10, 'Pringles', 1.1, sale(2.3, 2, box(12))],
  // Épocas festivas (encomendados à pastelaria quando chega a época)
  ['Bolo-rei', 'Épocas festivas', 'un', 0, 'Pastelaria', 9],
  ['Bolo-rei de chocolate', 'Épocas festivas', 'un', 0, 'Pastelaria', 10],
  ['Torta de noz', 'Épocas festivas', 'un', 0, 'Pastelaria', 8],
  ['Pão de ló', 'Épocas festivas', 'un', 0, 'Pastelaria', 7],
  ['Bolo de bolacha', 'Épocas festivas', 'un', 0, 'Pastelaria', 8],
  ['Bolo de bolacha especial', 'Épocas festivas', 'un', 0, 'Pastelaria', 10],
  ['Sonhos', 'Épocas festivas', 'un', 0, 'Pastelaria', 0.4],
  ['Filhós', 'Épocas festivas', 'un', 0, 'Pastelaria', 0.4],
  ['Folar', 'Épocas festivas', 'un', 0, 'Pastelaria', 6],
];

// Receitas: [nome, preço de venda, pratos/semana (estimativa), rever, [[produto, quantidade por dose], ...]]
// Pratos do dia: 6 € (com sopa incluída se o cliente quiser); sopa sozinha: 1,50 €.
// Segunda-feira: quantidades do PDF / doses assumidas (filetes 20, iscas 20, massa 20, costela 30, sopas 40).
export const RECIPES = [
  ['Filetes com arroz à primavera', 6, 20, false, [['Filetes', 0.15], ['Couve-coração', 0.05], ['Cenoura', 0.01], ['Couve', 0.05], ['Ervilhas', 0.01]]],
  ['Iscas com arroz', 6, 20, false, [['Bacalhau', 0.02], ['Farinha de trigo', 0.05], ['Ovos', 0.15], ['Salsa', 0.005], ['Cebola', 0.0075]]],
  ['Massa à lavrador', 6, 20, false, [['Carne de porco', 0.075], ['Carne de vaca', 0.075], ['Orelha fumada', 0.02], ['Bacon', 0.0125], ['Chouriça', 0.0125], ['Cenoura', 0.015], ['Massa esparguete', 0.05], ['Couve-coração', 0.05]]],
  ['Costela assada no forno', 6, 30, false, [['Costela de porco', 0.4], ['Batata', 0.167]]],
  ['Sopa de legumes', 1.5, 40, false, [['Couve-coração', 0.025], ['Cenoura', 0.01], ['Nabos', 0.01], ['Cebola', 0.0075], ['Batata', 0.05]]],
  ['Sopa de nabos', 1.5, 40, false, [['Nabos', 0.025], ['Feijão', 0.0125], ['Batata', 0.05], ['Grelos', 0.0125]]],
  // Acompanhamentos de todos os dias: quantidade gasta por dia (não são doses)
  ['Arroz branco', null, null, false, [['Arroz', 2]]],
  ['Batata frita', null, null, false, [['Batata frita', 3]]],
  ['Salada', null, null, false, [['Alface', 1], ['Tomate', 1], ['Cebola', 0.3]]],
  // Panados: prato do dia alternativo, todos os dias (~2 kg por dia = 8 doses de 250 g)
  ['Panados', 6, null, false, [['Panados', 0.25]]],
  // terça a sábado: estimativas (rever)
  ['Feijoada à transmontana', 6, 25, true, [['Feijão', 0.1], ['Chouriça', 0.0125], ['Carne de porco', 0.1], ['Couve', 0.04]]],
  ['Frango no forno', 6, 25, true, [['Coxas de frango', 0.35], ['Batata', 0.2], ['Cebola', 0.03]]],
  ['Costeletas à salsicheiro', 6, 20, true, [['Costeletas', 0.25], ['Chouriça', 0.0075], ['Batata', 0.2]]],
  ['Canja', 1.5, 30, true, [['Coxas de frango', 0.05], ['Arroz', 0.02], ['Cebola', 0.01]]],
  ['Lombo no forno', 6, 25, true, [['Lombo de porco', 0.25], ['Batata', 0.2]]],
  ['Alheiras', 6, 20, true, [['Alheiras', 0.15]]],
  ['Carapau com arroz de feijão', 6, 20, true, [['Carapau', 0.25], ['Arroz', 0.08], ['Feijão', 0.04]]],
  ['Fígado de cebolada com batata cozida', 6, 20, true, [['Fígado', 0.2], ['Cebola', 0.1], ['Batata', 0.2]]],
  ['Rancho', 6, 25, true, [['Carne de vaca', 0.1], ['Grão-de-bico', 0.05], ['Massa esparguete', 0.05], ['Chouriça', 0.0075]]],
  ['Papas de sarrabulho', 1.5, 20, true, [['Carne de porco', 0.15], ['Chouriça', 0.0125], ['Farinha de trigo', 0.05]]],
  ['Tripas', 6, 20, true, [['Tripas', 0.25], ['Feijão', 0.08], ['Chouriça', 0.0075]]],
  ['Frango estufado com esparguete', 6, 25, true, [['Coxas de frango', 0.3], ['Massa esparguete', 0.1], ['Cebola', 0.03]]],
  ['Peru no forno', 6, 20, true, [['Peru', 0.3], ['Batata', 0.2]]],
  ['Carne guisada', 6, 20, true, [['Carne de vaca', 0.2], ['Batata', 0.15], ['Cebola', 0.05], ['Cenoura', 0.02]]],
  ['Caldo-verde', 1.5, 40, true, [['Batata', 0.06], ['Couve', 0.02], ['Chouriça', 0.0025], ['Azeite', 0.005]]],
  ['Cozido à portuguesa', 6, 30, true, [['Carne de vaca', 0.2], ['Chouriça', 0.0125], ['Batata', 0.2], ['Cenoura', 0.05], ['Couve-coração', 0.05]]],
  ['Frango na brasa', 6, 30, true, [['Coxas de frango', 0.5]]],
  ['Carne à alentejana', 6, 25, true, [['Carne de porco', 0.15], ['Amêijoas', 0.12], ['Batata', 0.2], ['Cebola', 0.04], ['Azeite', 0.02]]],
];

// Tipo de cada receita no plano: prato (por omissão), sopa ou "todos os dias" (acompanhamentos diários)
export const SOUPS = ['Sopa de legumes', 'Sopa de nabos', 'Canja', 'Caldo-verde', 'Papas de sarrabulho'];
export const DAILY = ['Arroz branco', 'Batata frita', 'Salada'];
// Pratos que entram no plano todos os dias (segunda a sábado), com as doses de cada dia
export const EVERY_DAY = [['Panados', 8]];
export const kindOf = (name) => (SOUPS.includes(name) ? 'sopa' : DAILY.includes(name) ? 'diario' : 'prato');

// Plano semanal: dia (1 = segunda) -> [[receita, doses]]. Os acompanhamentos (DAILY) entram com 1 (um dia)
// e os pratos de todos os dias (EVERY_DAY) com as suas doses.
export const PLAN = {
  1: [['Filetes com arroz à primavera', 20], ['Iscas com arroz', 20], ['Massa à lavrador', 20], ['Costela assada no forno', 30], ['Sopa de legumes', 40], ['Sopa de nabos', 40]],
  2: [['Feijoada à transmontana', 25], ['Frango no forno', 25], ['Costeletas à salsicheiro', 20], ['Sopa de legumes', 40], ['Canja', 30]],
  3: [['Lombo no forno', 25], ['Alheiras', 20], ['Carapau com arroz de feijão', 20], ['Sopa de legumes', 40]],
  4: [['Fígado de cebolada com batata cozida', 20], ['Rancho', 25], ['Papas de sarrabulho', 20], ['Sopa de legumes', 40]],
  5: [['Tripas', 20], ['Frango estufado com esparguete', 25], ['Peru no forno', 20], ['Carne guisada', 20], ['Caldo-verde', 40], ['Sopa de legumes', 40]],
  6: [['Cozido à portuguesa', 30], ['Frango na brasa', 30], ['Carne à alentejana', 25], ['Sopa de legumes', 40]],
};

// Necessário por produto nos dias indicados (1 = segunda ... 6 = sábado)
export function needForDays(days) {
  const rec = new Map(RECIPES.map((r) => [r[0], r]));
  const need = new Map();
  const add = (name, doses) => { for (const [p, q] of rec.get(name)[4]) need.set(p, (need.get(p) || 0) + q * doses); };
  for (const d of days) {
    for (const [name, doses] of PLAN[d] || []) add(name, doses);
    if (PLAN[d]) {
      for (const name of DAILY) add(name, 1);
      for (const [name, doses] of EVERY_DAY) add(name, doses);
    }
  }
  return need;
}

// Épocas festivas: [época, ano, produto, comprado, vendido] (as sobras são comprado - vendido).
// Os anos contam-se a partir do ano em que os dados são criados (Y-1 = o ano passado), para a demonstração
// ter sempre os 3 anos anteriores, seja qual for a data em que se cria a base de dados.
const Y = new Date().getFullYear();
export const SEASONAL = [
  ['Natal', Y - 3, 'Bolo-rei', 12, 10], ['Natal', Y - 2, 'Bolo-rei', 11, 9], ['Natal', Y - 1, 'Bolo-rei', 10, 8],
  ['Natal', Y - 3, 'Bolo-rei de chocolate', 6, 6], ['Natal', Y - 2, 'Bolo-rei de chocolate', 8, 7], ['Natal', Y - 1, 'Bolo-rei de chocolate', 8, 8],
  ['Natal', Y - 3, 'Torta de noz', 5, 4], ['Natal', Y - 2, 'Torta de noz', 5, 5], ['Natal', Y - 1, 'Torta de noz', 6, 5],
  ['Natal', Y - 3, 'Pão de ló', 10, 7], ['Natal', Y - 2, 'Pão de ló', 12, 10], ['Natal', Y - 1, 'Pão de ló', 12, 9],
  ['Natal', Y - 3, 'Bolo de bolacha', 6, 5], ['Natal', Y - 2, 'Bolo de bolacha', 6, 6], ['Natal', Y - 1, 'Bolo de bolacha', 7, 6],
  ['Natal', Y - 2, 'Bolo de bolacha especial', 4, 4], ['Natal', Y - 1, 'Bolo de bolacha especial', 5, 5],
  ['Ano Novo', Y - 2, 'Bolo-rei', 6, 5], ['Ano Novo', Y - 1, 'Bolo-rei', 6, 6],
  ['Ano Novo', Y - 2, 'Sonhos', 50, 42], ['Ano Novo', Y - 1, 'Sonhos', 55, 50],
  ['Ano Novo', Y - 2, 'Filhós', 40, 31], ['Ano Novo', Y - 1, 'Filhós', 40, 38],
  ['Páscoa', Y - 2, 'Folar', 30, 26], ['Páscoa', Y - 1, 'Folar', 28, 28],
  ['Páscoa', Y - 2, 'Pão de ló', 8, 6], ['Páscoa', Y - 1, 'Pão de ló', 8, 7],
];
