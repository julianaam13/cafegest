import { HttpError } from './lib/errors.js';

// Controlo de acesso por perfil (RBAC). Princípio do menor privilégio:
// o gestor de stock (perfil 'funcionario') compra no supermercado, regista o stock e vê o plano;
// o gerente encomenda aos fornecedores, planeia, vende, analisa e administra.

const G = ['gerente'];
const ALL = ['gerente', 'funcionario'];

export const PERMISSIONS = {
  'stock:read': ALL,
  'stock:write': ALL, // o stock só edita produtos de compra (supermercado): ver products.js
  'stock:adjust': G, // acertar inventário
  'stock:delete': G,
  'costs:read': ALL, // custo médio e último preço dos produtos (quem compra escreve o preço)
  'suppliers:read': ALL, // nomes, para escolher o fornecedor de um produto de compra
  'suppliers:write': G,
  'suppliers:delete': G,
  'recipes:read': ALL, // para ver as quantidades do plano (a página de receitas é do gerente)
  'recipes:write': G,
  'plan:read': ALL, // o stock (que também cozinha) vê o plano, sem o alterar
  'plan:write': G,
  'shopping:read': ALL,
  'orders:read': G,
  'orders:create': G, // o gerente decide e trata das encomendas
  'orders:update': G,
  'sales:read': G,
  'sales:write': G,
  'stats:read': G, // estatísticas, lucro e margens: só o gerente
  'seasonal:read': G,
  'seasonal:write': G,
  'seasonal:delete': G,
  'seasonal:suggest': G,
  'users:manage': G,
  'audit:read': G,
};

export const can = (role, perm) => (PERMISSIONS[perm] || []).includes(role);

export const permissionsFor = (role) => Object.keys(PERMISSIONS).filter((p) => can(role, p));

export function makeRequirePerm(audit) {
  return (perm) => (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Sessão inválida ou expirada'));
    if (can(req.user.role, perm)) return next();
    audit(req, 'acesso_negado', perm, null, `${req.method} ${req.originalUrl}`.slice(0, 200));
    return next(new HttpError(403, 'Não tem permissão para esta ação'));
  };
}
