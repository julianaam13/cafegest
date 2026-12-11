import { HttpError } from './lib/errors.js';

// Controlo de acesso por perfil (RBAC). Princípio do menor privilégio:
// o gestor de stock (perfil 'funcionario') trabalha em stock/compras/vendas; o gerente decide, analisa e administra.

const G = ['gerente'];
const ALL = ['gerente', 'funcionario'];

export const PERMISSIONS = {
  'stock:read': ALL,
  'stock:write': ALL,
  'stock:adjust': G, // acertar inventário
  'stock:delete': G,
  'suppliers:read': ALL,
  'suppliers:write': ALL,
  'suppliers:delete': G,
  'recipes:read': ALL,
  'recipes:write': G,
  'plan:read': ALL,
  'plan:write': G,
  'shopping:read': ALL,
  'orders:read': ALL,
  'orders:create': G, // o gerente decide o que encomendar
  'orders:update': ALL, // o responsável pelas compras executa a encomenda
  'sales:read': ALL,
  'sales:write': ALL,
  'stats:read': G, // estatísticas e custos: só o gerente
  'seasonal:read': ALL,
  'seasonal:write': ALL,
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
