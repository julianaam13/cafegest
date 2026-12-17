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

export function fmtQty(n, unit) {
  if (n === null || n === undefined || n === '') return '';
  const d = displayUnit(n, unit);
  return `${num(Number(n) * d.factor)}${d.unit ? ` ${d.unit}` : ''}`.trim();
}

// Valor escrito na unidade de apresentação -> unidade base (200 g -> 0,2 kg)
export const toBase = (value, factor) => Number(value) / (factor || 1);
