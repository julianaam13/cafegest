import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth.jsx';
import { Alert } from '../ui.jsx';

export default function Login({ onBack }) {
  const { login, notice, hasDevice, openChecklist } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(username.trim().toLowerCase(), password);
      navigate('/', { replace: true }); // depois de entrar abre sempre o Início, seja qual for o endereço onde ficou
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <h1>CafeGest</h1>
        <p className="muted">Inicie sessão para continuar</p>
        <Alert kind="info">{notice}</Alert>
        <Alert>{error}</Alert>
        <label className="field">
          <span>Utilizador</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label className="field">
          <span>Palavra-passe</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        <button className="btn primary big" disabled={busy}>{busy ? 'A entrar…' : 'Entrar'}</button>
        {hasDevice && (
          <button type="button" className="btn big login-alt" onClick={() => (onBack ? onBack() : openChecklist({ force: true }))}>
            Abrir só a checklist (sem palavra-passe)
          </button>
        )}
      </form>
    </div>
  );
}
