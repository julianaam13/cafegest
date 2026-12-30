// Tema da app (claro por omissão). Escolhe-se em "A minha conta" e fica guardado neste browser.
const KEY = 'cafegest_tema';
export const THEMES = [['light', 'Claro'], ['dark', 'Escuro']];

export function getTheme() {
  try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
}
export function applyTheme(theme = getTheme()) {
  document.documentElement.dataset.theme = theme;
}
export function setTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  try { localStorage.setItem(KEY, t); } catch { /* sem armazenamento: vale só nesta visita */ }
  applyTheme(t);
}
