// Peças comuns das conversas do assistente: escolher de uma lista, confirmar, pedir números e textos.
// bot = { say, ask, guard, again, start, can, setStep }
import { useState } from 'react';
import { todayLocal } from '../ui.jsx';
import { norm, toNum } from '../lib/recipeTools.jsx';

export const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
export { norm };

// Procura por nome: igual primeiro, depois os que contêm o texto (ou estão contidos nele)
export function findByName(list, text, key = 'name', max = 6) {
  const n = norm(text);
  const exact = list.find((x) => norm(x[key]) === n) || null;
  const similar = list.filter((x) => x !== exact && (norm(x[key]).includes(n) || (n.length > 3 && n.includes(norm(x[key]))))).slice(0, max);
  return { exact, similar };
}

// Garante etiquetas únicas para os botões (duas encomendas iguais, por exemplo)
function uniqueLabels(labels) {
  const seen = new Map();
  return labels.map((l) => {
    const n = (seen.get(l) || 0) + 1;
    seen.set(l, n);
    return n > 1 ? `${l} (${n})` : l;
  });
}

export function helpers(bot) {
  const { say, ask } = bot;

  function pick(question, items, label, onPick, extra = []) {
    if (question) say(question);
    const labels = uniqueLabels(items.map(label));
    ask({ kind: 'choice', options: [...labels, ...extra.map((e) => e[0])], onAnswer: (l) => {
      const i = labels.indexOf(l);
      if (i >= 0) return onPick(items[i]);
      return extra.find((e) => e[0] === l)?.[1]();
    } });
  }

  function confirm(text, onYes, onNo, yes = 'Confirmar') {
    say(text);
    ask({ kind: 'choice', options: [yes, 'Cancelar'], onAnswer: (l) => (l === yes ? onYes() : onNo()) });
  }

  // Número (aceita vírgula). integer: só inteiros. extra: botões [label, fn]
  function askNumber(question, { placeholder, min = 0, max = 1000000, integer = false, allowZero = false, extra = [], onAnswer }) {
    say(question);
    ask({
      kind: 'text', placeholder, maxLength: 12, extra,
      validate: (v) => {
        const s = v.replace(',', '.');
        if (!/^\d+(\.\d{1,3})?$/.test(s)) return 'Escreva um número, ex.: 10 ou 2,5';
        const n = Number(s);
        if (integer && !Number.isInteger(n)) return 'Escreva um número inteiro.';
        if ((!allowZero && n <= 0) || n < min || n > max) return `Escreva um número entre ${allowZero ? min : Math.max(min, integer ? 1 : 0)} e ${max}.`;
        return '';
      },
      onAnswer: (v) => onAnswer(toNum(v)),
    });
  }

  // Texto; com optional aparece "Saltar" (devolve null)
  function askText(question, { placeholder, maxLength = 100, optional = false, skipLabel = 'Saltar', extra = [], validate, onAnswer }) {
    say(question);
    ask({ kind: 'text', placeholder, maxLength, validate, extra: [...extra, ...(optional ? [[skipLabel, () => onAnswer(null)]] : [])], onAnswer });
  }

  return { pick, confirm, askNumber, askText };
}

// Escolher uma data (para "Outra data")
export function DateAsk({ onPick, min, label = 'Ver' }) {
  const [d, setD] = useState(todayLocal());
  return (
    <form className="chat-input" onSubmit={(e) => { e.preventDefault(); if (d) onPick(d); }}>
      <input type="date" value={d} min={min} onChange={(e) => setD(e.target.value)} aria-label="Data" />
      <button className="btn primary">{label}</button>
    </form>
  );
}
