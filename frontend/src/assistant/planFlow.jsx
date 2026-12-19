// Assistente: ver e alterar o plano semanal (acrescentar, mudar doses, trocar, mudar de dia, remover,
// copiar a semana anterior) e sugestões de doses a partir das vendas reais.
import { Link } from 'react-router-dom';
import { get, put } from '../api.js';
import { Badge, WEEKDAYS, addDays, fmtDate, mondayOf, todayLocal } from '../ui.jsx';
import { PlanDays, copyConflictsOf, dayLong, dayShort, mergePrevWeek } from '../lib/recipeTools.jsx';
import { DateAsk, findByName, helpers } from './common.jsx';

const strip = (e) => ({ day_of_week: e.day_of_week, recipe_id: e.recipe_id, portions: Number(e.portions) });
const REASON = {
  sobra: (s) => `vende em média ${String(s.avg_sold).replace('.', ',')} (sobram doses)`,
  vende_mais: (s) => `vende em média ${String(s.avg_sold).replace('.', ',')} (vende tudo o que se planeia)`,
  esgotou: (s) => `esgotou ${s.sold_out} vez(es) nas últimas semanas`,
};
export const suggestionText = (s) => `${dayShort(s.date)} — ${s.name}: planeadas ${s.planned}, ${REASON[s.reason](s)}. Sugiro ${s.suggested}.`;

function WeekSummary({ plan, today }) {
  const week = plan.week_start;
  return (
    <div>
      <strong>Semana de {fmtDate(week)} a {fmtDate(addDays(week, 6))}</strong>
      {plan.entries.length === 0 && <div className="muted">Ainda não tem pratos.</div>}
      <ul className="plain">
        {WEEKDAYS.map((name, i) => {
          const date = addDays(week, i);
          const list = plan.entries.filter((e) => e.day_of_week === i + 1);
          if (!list.length) return null;
          return (
            <li key={name}>
              <strong>{name} {fmtDate(date).slice(0, 5)}</strong>{date < today && <span className="muted"> (já passou)</span>}:{' '}
              {list.map((e) => `${e.recipe_name} (${e.portions})`).join(', ')}
            </li>
          );
        })}
      </ul>
      <Link to={`/planeamento?semana=${week}`}>Abrir na página do planeamento →</Link>
    </div>
  );
}

export function planFlows(bot) {
  const { say, ask, guard, again, can, setStep } = bot;
  const h = helpers(bot);

  function planFlow() {
    const mon = mondayOf(todayLocal());
    const span = (w) => `${fmtDate(w).slice(0, 5)} a ${fmtDate(addDays(w, 6)).slice(0, 5)}`;
    say('Que semana quer ver?');
    ask({ kind: 'choice', options: [`Esta semana (${span(mon)})`, `Próxima semana (${span(addDays(mon, 7))})`, 'Outra data'], onAnswer: (l) => {
      if (l.startsWith('Esta')) return showWeek(mon);
      if (l.startsWith('Próxima')) return showWeek(addDays(mon, 7));
      say('Escolha um dia dessa semana.');
      return ask({ kind: 'custom', render: () => <DateAsk onPick={(d) => { setStep(null); say(fmtDate(d), 'user'); showWeek(mondayOf(d)); }} /> });
    } });
  }

  // Carrega e mostra a semana; depois pergunta o que fazer
  function showWeek(week, { quiet = false } = {}) {
    guard(async () => {
      const [plan, recipes, sugg] = await Promise.all([
        get(`/plans/${week}`),
        get('/recipes'),
        can('plan:write') ? get(`/plans/dose-suggestions?week=${week}`).then((r) => r.suggestions).catch(() => []) : Promise.resolve([]),
      ]);
      const ctx = { week, plan, recipes, sugg, today: plan.today || todayLocal() };
      if (!quiet) say(<WeekSummary plan={plan} today={ctx.today} />);
      menu(ctx);
    });
  }

  const dateOf = (ctx, day) => addDays(ctx.week, day - 1);
  const openEntries = (ctx) => ctx.plan.entries.filter((e) => dateOf(ctx, e.day_of_week) >= ctx.today);
  const entryLabel = (ctx, e) => `${dayShort(dateOf(ctx, e.day_of_week))} — ${e.recipe_name} (${e.portions} doses)`;
  const openDays = (ctx) => [1, 2, 3, 4, 5, 6, 7].filter((d) => dateOf(ctx, d) >= ctx.today);

  function menu(ctx) {
    const allPast = openDays(ctx).length === 0;
    if (!can('plan:write') || allPast) {
      if (allPast && can('plan:write')) say('Esta semana já passou: só dá para ver.');
      return again('Mais alguma coisa?', [['Ver outra semana', planFlow]]);
    }
    const opts = [
      ['Adicionar um prato', () => addDish(ctx)],
      ['Mudar as doses de um prato', () => withEntry(ctx, 'De que prato?', changeDoses)],
      ['Trocar um prato por outro', () => withEntry(ctx, 'Que prato quer trocar?', swapDish)],
      ['Mudar um prato de dia', () => withEntry(ctx, 'Que prato quer mudar de dia?', moveDish)],
      ['Remover um prato', () => withEntry(ctx, 'Que prato quer remover?', removeDish)],
      ['Copiar a semana anterior', () => copyPrevious(ctx)],
      ...(ctx.sugg.length ? [[`Ver sugestões de doses (${ctx.sugg.length})`, () => showSuggestions(ctx.sugg)]] : []),
      ['Ver outra semana', planFlow],
      ['Fazer outra coisa', () => bot.start()],
    ];
    say('O que quer fazer?');
    return ask({ kind: 'choice', options: opts.map((o) => o[0]), onAnswer: (l) => opts.find((o) => o[0] === l)[1]() });
  }

  function withEntry(ctx, question, fn) {
    const list = openEntries(ctx);
    if (!list.length) { say('Não há pratos nos dias que ainda não passaram.'); return menu(ctx); }
    return h.pick(question, list, (e) => entryLabel(ctx, e), (e) => fn(ctx, e), [['Voltar', () => menu(ctx)]]);
  }

  // Grava a semana toda (o servidor confirma que não mudou entretanto e que os dias passados ficam iguais)
  async function save(ctx, entries, doneText) {
    setStep(null);
    try {
      await put(`/plans/${ctx.week}`, { entries: entries.map(strip), rev: ctx.plan.rev });
      say(doneText);
      showWeek(ctx.week);
    } catch (e) {
      say(e.details?.code === 'PLAN_CHANGED' ? 'O plano foi alterado entretanto noutro sítio. Mostro-lhe o plano atual: repita a alteração.' : e.message);
      showWeek(ctx.week);
    }
  }
  const others = (ctx, e) => ctx.plan.entries.filter((x) => x.id !== e.id);

  // Escolher uma receita pelo nome
  function askRecipe(ctx, question, onPick, back) {
    h.askText(question, { placeholder: 'Ex.: lasanha', maxLength: 100, extra: [['Voltar', back]], onAnswer: (term) => {
      const { exact, similar } = findByName(ctx.recipes, term);
      const list = exact ? [exact, ...similar] : similar;
      if (!list.length) {
        say(`Não encontrei nenhuma receita com "${term}".${can('recipes:write') ? ' Pode criá-la em "Receitas".' : ''}`);
        return askRecipe(ctx, 'Escreva outro nome.', onPick, back);
      }
      return h.pick('Qual destas?', list, (r) => r.name, onPick, [['Procurar outra vez', () => askRecipe(ctx, question, onPick, back)], ['Voltar', back]]);
    } });
  }

  function addDish(ctx) {
    askRecipe(ctx, 'Que prato quer adicionar? Escreva parte do nome.', (rec) => {
      h.askNumber(`Quantas doses de ${rec.name} por dia?`, { placeholder: 'Ex.: 20', integer: true, max: 1000, onAnswer: (n) => {
        say('Escolha os dias (pode escolher vários, desta semana, da próxima ou outra data).');
        ask({ kind: 'custom', render: () => (
          <PlanDays rec={rec} doses={n}
            onCancel={() => { setStep(null); say('Cancelar', 'user'); menu(ctx); }}
            onDone={(text) => { setStep(null); say('Confirmar', 'user'); say(text); showWeek(ctx.week); }} />
        ) });
      } });
    }, () => menu(ctx));
  }

  function changeDoses(ctx, e) {
    const s = ctx.sugg.find((x) => x.recipe_id === e.recipe_id && x.date === dateOf(ctx, e.day_of_week));
    if (s) say(`Sugestão pelas vendas: ${suggestionText(s)}`);
    h.askNumber(`Quantas doses de ${e.recipe_name} em ${dayLong(dateOf(ctx, e.day_of_week))}? (agora: ${e.portions})`, {
      placeholder: String(s?.suggested ?? e.portions), integer: true, max: 1000,
      extra: [...(s ? [[`Usar ${s.suggested}`, () => doDoses(s.suggested)]] : []), ['Voltar', () => menu(ctx)]],
      onAnswer: (n) => doDoses(n),
    });
    function doDoses(n) {
      if (n === Number(e.portions)) { say('Fica igual.'); return menu(ctx); }
      return h.confirm(`${e.recipe_name} em ${dayShort(dateOf(ctx, e.day_of_week))}: passa de ${e.portions} para ${n} doses. A lista de compras é recalculada.`,
        () => save(ctx, ctx.plan.entries.map((x) => (x.id === e.id ? { ...x, portions: n } : x)), 'Doses alteradas.'),
        () => menu(ctx));
    }
  }

  // Juntar um prato num dia que já o tem: somar, substituir ou desistir
  function sameDayChoice(ctx, existing, incoming, day, onSum, onReplace) {
    say(`${dayLong(dateOf(ctx, day))} já tem ${existing.recipe_name} — ${existing.portions} doses.`);
    ask({ kind: 'choice', options: [`Somar (fica ${Number(existing.portions) + Number(incoming.portions)})`, `Substituir (fica ${incoming.portions})`, 'Escolher outra opção', 'Cancelar'], onAnswer: (l) => {
      if (l.startsWith('Somar')) return onSum();
      if (l.startsWith('Substituir')) return onReplace();
      if (l === 'Escolher outra opção') return menu(ctx);
      return menu(ctx);
    } });
  }

  function swapDish(ctx, e) {
    askRecipe(ctx, `Por que prato quer trocar ${e.recipe_name}? Escreva parte do nome.`, (rec) => {
      if (rec.id === e.recipe_id) { say('É o mesmo prato.'); return menu(ctx); }
      const dup = others(ctx, e).find((x) => x.day_of_week === e.day_of_week && x.recipe_id === rec.id);
      const label = `${dayShort(dateOf(ctx, e.day_of_week))}: ${e.recipe_name} passa a ${rec.name}`;
      if (dup) {
        return sameDayChoice(ctx, dup, e, e.day_of_week,
          () => h.confirm(`${label}, somado às ${dup.portions} doses que já lá estavam (fica ${Number(dup.portions) + Number(e.portions)}).`,
            () => save(ctx, others(ctx, e).map((x) => (x.id === dup.id ? { ...x, portions: Number(x.portions) + Number(e.portions) } : x)), 'Prato trocado.'), () => menu(ctx)),
          () => h.confirm(`${label} (${e.portions} doses).`,
            () => save(ctx, others(ctx, e).filter((x) => x.id !== dup.id).concat({ ...e, recipe_id: rec.id }), 'Prato trocado.'), () => menu(ctx)));
      }
      return h.confirm(`${label} (${e.portions} doses).`, () => save(ctx, ctx.plan.entries.map((x) => (x.id === e.id ? { ...x, recipe_id: rec.id } : x)), 'Prato trocado.'), () => menu(ctx));
    }, () => menu(ctx));
  }

  function moveDish(ctx, e) {
    const days = openDays(ctx).filter((d) => d !== e.day_of_week);
    if (!days.length) { say('Não há outro dia livre nesta semana (os outros já passaram).'); return menu(ctx); }
    return h.pick(`Para que dia muda ${e.recipe_name}?`, days, (d) => dayLong(dateOf(ctx, d)), (d) => {
      const dup = others(ctx, e).find((x) => x.day_of_week === d && x.recipe_id === e.recipe_id);
      const label = `${e.recipe_name} passa de ${dayShort(dateOf(ctx, e.day_of_week))} para ${dayShort(dateOf(ctx, d))}`;
      if (dup) {
        return sameDayChoice(ctx, dup, e, d,
          () => h.confirm(`${label} e soma às doses que lá estavam (fica ${Number(dup.portions) + Number(e.portions)}).`,
            () => save(ctx, others(ctx, e).map((x) => (x.id === dup.id ? { ...x, portions: Number(x.portions) + Number(e.portions) } : x)), 'Prato mudado de dia.'), () => menu(ctx)),
          () => h.confirm(`${label} e substitui o que lá estava (fica ${e.portions}).`,
            () => save(ctx, others(ctx, e).filter((x) => x.id !== dup.id).concat({ ...e, day_of_week: d }), 'Prato mudado de dia.'), () => menu(ctx)));
      }
      return h.confirm(`${label} (${e.portions} doses).`, () => save(ctx, ctx.plan.entries.map((x) => (x.id === e.id ? { ...x, day_of_week: d } : x)), 'Prato mudado de dia.'), () => menu(ctx));
    }, [['Voltar', () => menu(ctx)]]);
  }

  function removeDish(ctx, e) {
    h.confirm(`Remover ${e.recipe_name} de ${dayLong(dateOf(ctx, e.day_of_week))} (${e.portions} doses)?`,
      () => save(ctx, others(ctx, e), 'Prato removido.'), () => menu(ctx), 'Remover');
  }

  function copyPrevious(ctx) {
    guard(async () => {
      const prev = await get(`/plans/${addDays(ctx.week, -7)}`);
      const isPastDay = (d) => dateOf(ctx, d) < ctx.today;
      const prevE = prev.entries.filter((e) => !isPastDay(e.day_of_week)).map(strip);
      if (!prev.entries.length) { say('A semana anterior não tem plano.'); return menu(ctx); }
      if (!prevE.length) { say('Os dias a copiar já passaram nesta semana.'); return menu(ctx); }
      const entries = ctx.plan.entries.map((e) => ({ ...strip(e), id: e.id }));
      const mine = entries.filter((e) => !isPastDay(e.day_of_week));
      const finish = (mode, choices) => save(ctx, mergePrevWeek({ entries, prevE, isPastDay, mode, choices }),
        `Semana anterior copiada${mode === 'keep' ? ' (os pratos que já estavam ficaram)' : ''}.${ctx.plan.entries.some((e) => isPastDay(e.day_of_week)) || prevE.length < prev.entries.length ? ' Os dias que já passaram não mudaram.' : ''}`);
      if (!mine.length) return h.confirm(`Copiar os ${prevE.length} prato(s) da semana anterior para esta semana?`, () => finish('replace'), () => menu(ctx), 'Copiar');
      say(`Esta semana já tem ${mine.length} prato(s) nos dias que faltam. A semana anterior tem ${prevE.length}.`);
      return ask({ kind: 'choice', options: ['Copiar e manter os que já estão', 'Substituir tudo', 'Cancelar'], onAnswer: (l) => {
        if (l === 'Cancelar') return menu(ctx);
        if (l === 'Substituir tudo') return h.confirm('Os pratos desta semana (nos dias que faltam) vão ser substituídos pelos da semana anterior.', () => finish('replace'), () => menu(ctx), 'Substituir');
        const conflicts = copyConflictsOf({ entries, prevE, isPastDay });
        const choices = {};
        const askConflict = (i) => {
          if (i >= conflicts.length) return h.confirm('Copiar a semana anterior com estas escolhas?', () => finish('keep', choices), () => menu(ctx), 'Copiar');
          const c = conflicts[i];
          const name = ctx.recipes.find((r) => r.id === c.recipe_id)?.name || 'Prato';
          say(`${dayLong(dateOf(ctx, c.day))}: ${name} já está com ${c.mine} doses; na semana anterior tinha ${c.prev}.`);
          return ask({ kind: 'choice', options: [`Ficar com ${c.mine}`, `Ficar com ${c.prev} (semana anterior)`, `Somar (fica ${c.mine + c.prev})`], onAnswer: (o) => {
            choices[c.key] = o.startsWith('Somar') ? 'sum' : o.includes('semana anterior') ? 'prev' : 'mine';
            askConflict(i + 1);
          } });
        };
        return askConflict(0);
      } });
    });
  }

  // Sugestões de doses (de hoje até ao fim da próxima semana, ou só da semana mostrada)
  function showSuggestions(list) {
    if (!list.length) { say('Não há sugestões: as doses estão de acordo com as vendas (ou ainda não há vendas registadas suficientes).'); return again('Mais alguma coisa?'); }
    say(<>
      <strong>Sugestões de doses (vendas das últimas 4 semanas, no mesmo dia da semana)</strong>
      <ul className="plain">{list.map((s) => <li key={`${s.date}${s.recipe_id}`}>{suggestionText(s)} <Badge>{s.suggested > s.planned ? 'aumentar' : 'diminuir'}</Badge></li>)}</ul>
    </>);
    return h.pick('Quer aplicar alguma?', list, (s) => `${dayShort(s.date)} — ${s.name}: ${s.planned} → ${s.suggested}`, applySuggestion, [['Nenhuma', () => again('Combinado.')]]);
  }

  function applySuggestion(s) {
    guard(async () => {
      const week = mondayOf(s.date);
      const plan = await get(`/plans/${week}`);
      const day = ((new Date(`${s.date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      const e = plan.entries.find((x) => x.day_of_week === day && x.recipe_id === s.recipe_id);
      if (!e) { say('Este prato já não está nesse dia.'); return again('Mais alguma coisa?'); }
      const ctx = { week, plan, recipes: [], sugg: [], today: plan.today || todayLocal() };
      return h.confirm(`${s.name} em ${dayLong(s.date)}: passa de ${e.portions} para ${s.suggested} doses.`,
        () => save(ctx, plan.entries.map((x) => (x.id === e.id ? { ...x, portions: s.suggested } : x)), 'Doses alteradas.'),
        () => again('Não mudei nada.'));
    });
  }

  function suggestionsFlow() {
    guard(async () => {
      const r = await get('/plans/dose-suggestions');
      showSuggestions(r.suggestions);
    });
  }

  return { planFlow, suggestionsFlow };
}
