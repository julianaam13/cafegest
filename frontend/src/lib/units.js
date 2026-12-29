// Quantidades legíveis: abaixo de 1 kg mostra gramas e abaixo de 1 l mostra mililitros
// (0,2 kg -> 200 g; 0,25 l -> 250 ml). De 1 para cima fica como está (1,5 kg). Outras unidades não mudam.
// O stock e os custos continuam sempre em kg / l; isto é só aspeto.
const BASE = { kg: ['g', 1000], l: ['ml', 1000] };

const num = (n) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');

// -> { unit, factor }: unidade para mostrar e quantas dessas unidades cabem numa unidade base
export function displayUnit(n, unit) {
  const x = Number(n);
  const b = BASE[unit];
  if (b && x > 0 && x < 1) return { unit: b[0], factor: b[1] };
  return { unit, factor: 1 };
}

// Plural das unidades que são palavras: 1 caixa, 2 caixas; 1 garrafa, 3 garrafas
const PLURAL = { caixa: 'caixas', lata: 'latas', garrafa: 'garrafas', pacote: 'pacotes', saco: 'sacos', ramo: 'ramos', embalagem: 'embalagens', barril: 'barris', grade: 'grades', pack: 'packs' };
export const unitLabel = (unit, n) => (Math.abs(Number(n)) !== 1 && PLURAL[unit] ? PLURAL[unit] : unit);

export function fmtQty(n, unit) {
  if (n === null || n === undefined || n === '') return '';
  const d = displayUnit(n, unit);
  const v = Number(n) * d.factor;
  return `${num(v)}${d.unit ? ` ${unitLabel(d.unit, v)}` : ''}`.trim();
}

// Valor escrito na unidade de apresentação -> unidade base (200 g -> 0,2 kg)
export const toBase = (value, factor) => Number(value) / (factor || 1);

// Quantidade com a embalagem do fornecedor: encomenda-se à embalagem -> 20 grades (480 un).
// Se não der embalagens inteiras (encomenda feita à mão), fica só a quantidade.
export function fmtPack(n, unit, packSize, packName) {
  const base = fmtQty(n, unit);
  const size = Number(packSize) || 0;
  if (!size || !(Number(n) > 0)) return base;
  const packs = Number(n) / size;
  if (Math.abs(packs - Math.round(packs)) > 1e-6) return base;
  return `${num(packs)} ${unitLabel(packName || 'caixa', packs)} (${base})`;
}
