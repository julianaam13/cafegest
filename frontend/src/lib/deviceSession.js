// "Usar a checklist neste telemóvel sem login" (só a conta de stock).
// Guarda em localStorage o token do telemóvel (dado pelo servidor uma única vez). Com ele a app abre
// direto na checklist, mesmo sem rede, e pede ao servidor um acesso de 2 h só para a checklist.
// O gerente pode terminar este acesso em Administração; no próximo contacto o servidor diz 401 e a app apaga tudo.
const KEY = 'cafegest_telemovel';

export function getDevice(storage = globalThis.localStorage) {
  try {
    const d = JSON.parse(storage.getItem(KEY));
    return d && typeof d.token === 'string' && /^cgd_[0-9a-f]{8}_[0-9a-f]{64}$/.test(d.token) ? d : null;
  } catch { return null; }
}
export function saveDevice(data, storage = globalThis.localStorage) {
  try { storage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}
export function clearDevice(storage = globalThis.localStorage) {
  try { storage.removeItem(KEY); } catch { /* ignora */ }
}

// Identificador público do telemóvel (os 8 caracteres do token que o servidor também guarda; não dá acesso)
export function deviceTag(storage = globalThis.localStorage) {
  const d = getDevice(storage);
  return d ? d.token.split('_')[1] : null;
}
