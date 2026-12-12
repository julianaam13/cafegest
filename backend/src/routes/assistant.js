import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ah } from '../lib/http.js';
import { HttpError } from '../lib/errors.js';
import * as v from '../lib/validate.js';
import { aiSuggestion, localSuggestion, mapToProducts, norm } from '../lib/assistant.js';
import { cookNeeds, parseCookText } from '../lib/costs.js';

// Assistente guiado: sugestão de ingredientes para uma receita (IA opcional + base local).
export default function assistantRoutes({ db, config, logger, audit, requirePerm }) {
  const r = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Demasiados pedidos ao assistente. Aguarde um momento.' },
  });

  r.get('/assistant/status', ah(async (req, res) => {
    res.json({ ai: !!config.ai.apiKey });
  }));

  r.post('/assistant/recipe', requirePerm('recipes:write'), limiter, ah(async (req, res) => {
    const name = v.str(req.body?.name, 'nome da receita', { max: 100 });
    let source = 'local';
    let aiError = null;
    let suggestion = null;

    if (config.ai.apiKey) {
      try {
        suggestion = await aiSuggestion(name, config.ai);
        source = 'ia';
      } catch (err) {
        aiError = 'A IA não respondeu; usei a base local.';
        logger.warn('assistant_ai_failed', { error: err.message });
      }
    }
    if (!suggestion) suggestion = localSuggestion(name);

    await audit(req, 'assistente_receita', 'recipe', null, `${name} (${suggestion ? source : 'sem sugestão'})`);
    if (!suggestion) return res.json({ source: 'nenhuma', name, ingredients: [], ignored: [], instructions: '', ai_error: aiError });

    const products = await db.query('SELECT id, name, unit, track_mode FROM products ORDER BY name');
    const { ingredients, ignored } = mapToProducts(suggestion, products);
    res.json({ source, name, ingredients, ignored, instructions: suggestion.instructions || '', ai_error: aiError });
  }));

  // "Vou fazer carne alentejana para 12 pessoas": ingredientes, quantidades e o que falta comprar (compara com o stock)
  r.post('/assistant/cook', requirePerm('stock:read'), limiter, ah(async (req, res) => {
    const parsed = parseCookText(v.str(req.body?.text, 'prato', { max: 200 }));
    if (!parsed.name) throw new HttpError(400, 'Diga qual é o prato, ex.: "carne alentejana para 12 pessoas"');
    const portions = req.body?.portions ? v.integer(req.body.portions, 'doses', { min: 1, max: 500 }) : parsed.portions;
    const products = await db.query('SELECT id, name, unit, qty, track_mode FROM products ORDER BY name');
    const stockBy = new Map(products.map((p) => [p.id, Number(p.qty)]));

    // 1) já existe uma receita com este nome? usa-a (são as quantidades do próprio café)
    const n = norm(parsed.name);
    const recipes = await db.query('SELECT id, name FROM recipes');
    const found = recipes.find((x) => norm(x.name) === n) || recipes.find((x) => norm(x.name).includes(n) || n.includes(norm(x.name)));
    let source;
    let ingredients;
    let ignored = [];
    let aiError = null;
    if (found) {
      const rows = await db.query(
        `SELECT ri.product_id, ri.qty, p.name, p.unit, p.track_mode FROM recipe_items ri JOIN products p ON p.id = ri.product_id WHERE ri.recipe_id = ? ORDER BY p.name`,
        [found.id],
      );
      ignored = rows.filter((x) => x.track_mode === 'nivel').map((x) => ({ name: x.name, reason: 'controlado por nível' }));
      ingredients = rows.filter((x) => x.track_mode !== 'nivel').map((x) => ({ name: x.name, qty: Number(x.qty), unit: x.unit, product_id: x.product_id }));
      source = 'receita';
    } else {
      // 2) IA (se houver chave) ou base local
      let suggestion = null;
      source = 'local';
      if (config.ai.apiKey) {
        try { suggestion = await aiSuggestion(parsed.name, config.ai); source = 'ia'; } catch (err) {
          aiError = 'A IA não respondeu; usei a base local.';
          logger.warn('assistant_ai_failed', { error: err.message });
        }
      }
      if (!suggestion) suggestion = localSuggestion(parsed.name);
      if (!suggestion) return res.json({ name: parsed.name, portions, source: 'nenhuma', items: [], ignored: [], recipe_id: null, ai_error: aiError });
      const mapped = mapToProducts(suggestion, products);
      ingredients = mapped.ingredients.map((i) => ({ name: i.product_name || i.name, qty: i.qty, unit: i.unit, product_id: i.product_id, unit_mismatch: !!i.unit_mismatch }));
      ignored = mapped.ignored;
    }
    await audit(req, 'assistente_cozinhar', 'recipe', found?.id ?? null, `${parsed.name} x${portions} (${source})`);
    res.json({ name: found?.name || parsed.name, portions, source, recipe_id: found?.id ?? null, items: cookNeeds(ingredients, portions, stockBy), ignored, ai_error: aiError });
  }));

  return r;
}
