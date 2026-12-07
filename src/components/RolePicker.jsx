import { ROLES, splitRoles, toggleRole } from '../data/roles';

// One list of all roles; tick as many as apply.
export default function RolePicker({ held, onChange }) {
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '0 0 16px', minWidth: 0 }}>
      <legend className="kmc-label" style={{ marginBottom: 6 }}>Roles (tick all that apply)</legend>
      {held.includes('systemadmin') && <div className="kmc-hint">This account is a System Admin.</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {ROLES.map(r => {
          const on = held.includes(r.value);
          return (
            <label key={r.value} style={{
              display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', padding: '9px 12px', borderRadius: 10,
              background: on ? `${r.color}14` : 'var(--input-bg)', border: `1px solid ${on ? `${r.color}66` : 'var(--border-subtle)'}`,
            }}>
              <input type="checkbox" checked={on} onChange={() => onChange(toggleRole(held, r.value))}
                aria-label={r.label} style={{ width: 15, height: 15, marginTop: 2, accentColor: r.color, flexShrink: 0 }} />
              <span>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: 'var(--text-primary)' }}>{r.label}</span>
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)' }}>{r.desc}</span>
              </span>
            </label>
          );
        })}
      </div>
      <div className="kmc-hint" style={{ marginTop: 6 }}>
        General User, Supervisor, Director and User Admin are levels: ticking one replaces another. Everything else adds on.
        {held.length > 0 && splitRoles(held).role === 'maintsup' && ' This person will not see the Travel Card.'}
      </div>
    </fieldset>
  );
}
