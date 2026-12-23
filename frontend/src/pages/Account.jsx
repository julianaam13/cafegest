import { useState } from 'react';
import { post } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Alert, Field, PageHead, roleLabel, Notice } from '../ui.jsx';

export default function Account() {
  const { user } = useAuth();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [kind, setKind] = useState('info');

  async function submit(e) {
    e.preventDefault();
    try {
      await post('/auth/change-password', { current_password: cur, new_password: next });
      setKind('success'); setMsg('Palavra-passe alterada.'); setCur(''); setNext('');
    } catch (err) { setKind('error'); setMsg(err.message); }
  }

  return (
    <>
      <PageHead title="A minha conta" />
      <section className="card">
        <p><strong>{user.name}</strong> ({user.username}) · perfil: {roleLabel(user.role)}</p>
      </section>
      <form className="card" onSubmit={submit}>
        <h2>Alterar palavra-passe</h2>
        <Notice kind={kind}>{msg}</Notice>
        <Field label="Palavra-passe atual"><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required /></Field>
        <Field label="Nova palavra-passe"><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></Field>
        <button className="btn primary">Alterar</button>
      </form>
    </>
  );
}
