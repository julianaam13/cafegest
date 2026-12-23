import { useState } from 'react';
import { del, get, patch, post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Badge, Field, Loading, Modal, PageHead, fmtDateTime, roleLabel, useLoad, Notice } from '../ui.jsx';

// Só o gerente: contas de utilizadores e registo de auditoria (quem fez o quê)
export default function Admin() {
  const { user } = useAuth();
  const users = useLoad(() => get('/users'));
  const [auditUser, setAuditUser] = useState('');
  const audit = useLoad(() => get(`/audit?limit=100${auditUser ? `&user=${encodeURIComponent(auditUser)}` : ''}`), [auditUser]);
  const [resetting, setResetting] = useState(null);
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');

  async function act(fn, ok) {
    try { await fn(); setKind('success'); setMsg(ok); users.reload(); audit.reload(); } catch (e) { setKind('error'); setMsg(e.message); }
  }

  return (
    <>
      <PageHead title="Administração" />
      <Notice kind={kind}>{msg}</Notice>

      <section className="card">
        <h2>Utilizadores</h2>
        <Loading state={users} />
        {users.data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Utilizador</th><th>Nome</th><th>Perfil</th><th>Estado</th><th>Último acesso</th><th /></tr></thead>
              <tbody>
                {users.data.map((u) => {
                  return (
                    <tr key={u.id}>
                      <td data-label="Utilizador"><strong>{u.username}</strong></td>
                      <td data-label="Nome">{u.name}</td>
                      <td data-label="Perfil">{roleLabel(u.role)}</td>
                      <td data-label="Estado">
                        {!u.active ? <Badge kind="gray">Desativada</Badge> : u.locked ? <Badge kind="red">Bloqueada</Badge> : <Badge kind="green">Ativa</Badge>}
                      </td>
                      <td data-label="Último acesso">{u.last_login ? fmtDateTime(u.last_login) : 'nunca'}</td>
                      <td className="row-actions">
                        {u.locked ? <button className="btn small" onClick={() => act(() => patch(`/users/${u.id}`, { unlock: true }), 'Conta desbloqueada.')}>Desbloquear</button> : null}
                        <button className="btn small" onClick={() => setResetting(u)}>Repor palavra-passe</button>
                        {u.id !== user.id && (
                          <button className={`btn small ${u.active ? 'danger' : ''}`}
                            onClick={() => act(() => patch(`/users/${u.id}`, { active: !u.active }), u.active ? 'Conta desativada.' : 'Conta ativada.')}>
                            {u.active ? 'Desativar' : 'Ativar'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DeviceSessions onChange={() => audit.reload()} />
      <ApiKeys onChange={() => audit.reload()} />

      <section className="card">
        <h2>Registo de atividade (auditoria)</h2>
        <div className="filters">
          <select value={auditUser} onChange={(e) => setAuditUser(e.target.value)} aria-label="Filtrar por utilizador">
            <option value="">Todos os utilizadores</option>
            {(users.data || []).map((u) => <option key={u.id} value={u.username}>{u.username}</option>)}
          </select>
        </div>
        <Loading state={audit} />
        {audit.data && (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Detalhe</th></tr></thead>
              <tbody>
                {audit.data.map((a) => (
                  <tr key={a.id} className={/falhado|negado|bloqueado|recusado/.test(a.action) ? 'warn' : ''}>
                    <td data-label="Quando">{fmtDateTime(a.created_at)}</td><td data-label="Quem">{a.username || '—'}</td>
                    <td data-label="Ação">{a.action}</td><td data-label="Detalhe">{a.detail || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {resetting && <ResetPassword u={resetting} onClose={() => setResetting(null)} onDone={() => { setResetting(null); setKind('success'); setMsg('Palavra-passe reposta.'); users.reload(); audit.reload(); }} />}
    </>
  );
}

function ResetPassword({ u, onClose, onDone }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError('');
    try { await patch(`/users/${u.id}`, { password }); onDone(); } catch (err) { setError(err.message); }
  }
  return (
    <Modal title={`Repor palavra-passe — ${u.username}`} onClose={onClose}>
      <form onSubmit={submit}>
        <Alert>{error}</Alert>
        <Field label="Nova palavra-passe"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required autoFocus /></Field>
        <div className="modal-foot"><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Repor</button></div>
      </form>
    </Modal>
  );
}

// Chaves de API: para clientes que não são o navegador (ex.: uma app ou integração). Só dão acesso à checklist de compras.
function ApiKeys({ onChange }) {
  const keys = useLoad(() => get('/api-keys'));
  const [name, setName] = useState('');
  const [created, setCreated] = useState(null); // { name, key } (só se mostra uma vez)
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function create(e) {
    e.preventDefault();
    setError(''); setCopied(false);
    try {
      const r = await post('/api-keys', { name });
      setCreated({ name: r.name, key: r.key });
      setName(''); keys.reload(); onChange();
    } catch (err) { setError(err.message); }
  }
  async function revoke(k) {
    if (!window.confirm(`Revogar a chave "${k.name}"? Quem a usa deixa de ter acesso.`)) return;
    try { await del(`/api-keys/${k.id}`); keys.reload(); onChange(); } catch (err) { setError(err.message); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(created.key); setCopied(true); } catch { setError('Não foi possível copiar. Selecione e copie a chave à mão.'); }
  }

  return (
    <section className="card">
      <h2>Chaves de API</h2>
      <p className="muted small-text">Para ligar outra aplicação à checklist de compras (opcional; o navegador não precisa). Cada chave só consegue ver a lista de compras, confirmar compras e ver alertas, e pode ser revogada a qualquer momento.</p>
      <Alert>{error}</Alert>
      {created && (
        <div className="alert success">
          <strong>Chave "{created.name}" criada.</strong> Copie-a agora: não volta a ser mostrada.
          <pre className="recovery">{created.key}</pre>
          <div className="actions"><button className="btn small" onClick={copy}>{copied ? 'Copiada' : 'Copiar'}</button><button className="btn small" onClick={() => setCreated(null)}>Já guardei</button></div>
        </div>
      )}
      <form className="filters" onSubmit={create}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome (ex.: app de compras)" maxLength={60} required aria-label="Nome da chave" />
        <button className="btn primary">Criar chave</button>
      </form>
      <Loading state={keys} />
      {keys.data && keys.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Nome</th><th>Chave</th><th>Última utilização</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {keys.data.map((k) => (
                <tr key={k.id} className={k.revoked ? 'dim' : ''}>
                  <td data-label="Nome"><strong>{k.name}</strong></td>
                  <td data-label="Chave"><code>cg_{k.key_prefix}_…</code></td>
                  <td data-label="Última utilização">{k.last_used_at ? fmtDateTime(k.last_used_at) : 'nunca'}</td>
                  <td data-label="Estado">{k.revoked ? <Badge kind="gray">Revogada</Badge> : <Badge kind="green">Ativa</Badge>}</td>
                  <td className="row-actions">{!k.revoked && <button className="btn small danger" onClick={() => revoke(k)}>Revogar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Telemóveis com a checklist sem login (conta de stock). Terminar = no próximo contacto a app apaga o acesso.
function DeviceSessions({ onChange }) {
  const list = useLoad(() => get('/device-sessions'));
  const [error, setError] = useState('');
  async function revoke(d) {
    if (!window.confirm(`Terminar "${d.device || 'telemóvel'}"? Esse telemóvel deixa de abrir a checklist sem login.`)) return;
    try { await del(`/device-sessions/${d.id}`); list.reload(); onChange(); } catch (err) { setError(err.message); }
  }
  return (
    <section className="card">
      <h2>Checklist em telemóveis (sem login)</h2>
      <p className="muted small-text">Telemóveis onde o gestor de stock ativou a checklist sem palavra-passe. Só dão acesso à checklist de compras, valem 30 dias e pode terminar aqui a qualquer momento.</p>
      <Alert>{error}</Alert>
      <Loading state={list} />
      {list.data && list.data.length === 0 && <p className="muted">Nenhum telemóvel ativado.</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Telemóvel</th><th>Ativado</th><th>Último uso</th><th>Válido até</th><th>Estado</th><th /></tr></thead>
            <tbody>
              {list.data.map((d) => (
                <tr key={d.id} className={d.active ? '' : 'dim'}>
                  <td data-label="Telemóvel"><strong>{d.device || 'Checklist no telemóvel'}</strong></td>
                  <td data-label="Ativado">{fmtDateTime(d.created_at)}</td>
                  <td data-label="Último uso">{d.last_used_at ? fmtDateTime(d.last_used_at) : 'nunca'}</td>
                  <td data-label="Válido até">{fmtDateTime(d.expires_at)}</td>
                  <td data-label="Estado">{d.active ? <Badge kind="green">Ativo</Badge> : <Badge kind="gray">{d.revoked_at ? 'Terminado' : 'Expirado'}</Badge>}</td>
                  <td className="row-actions">{d.active && <button className="btn small danger" onClick={() => revoke(d)}>Terminar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
