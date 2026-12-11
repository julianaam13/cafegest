import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ah } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { aiSuggestion, localSuggestion, mapToProducts } from '../lib/assistant.js';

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

  return r;
}
