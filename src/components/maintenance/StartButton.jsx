// The repair button: a glossy dome in a silver ring. Green to start; red with a
// pulsing halo to finish while the repair clock is running.
export default function StartButton({ running = false, onClick, disabled = false }) {
  const c = running ? ['#ff8a80', '#dc2626', '#7f1111', '#3d0808'] : ['#86f7a8', '#17a34a', '#0a5c2a', '#052e16'];
  const label = running ? 'FINISH' : 'START';
  const id = running ? 'f' : 's';
  return (
    <button type="button" className={`mx-go${running ? ' live' : ''}`} onClick={onClick} disabled={disabled} aria-label={running ? 'Finish repair' : 'Start repair'}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id={`bz${id}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff" /><stop offset=".3" stopColor="#c3c8cf" /><stop offset=".55" stopColor="#f1f3f5" /><stop offset=".8" stopColor="#8b929b" /><stop offset="1" stopColor="#d5d9de" />
          </linearGradient>
          <linearGradient id={`in${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6b727c" /><stop offset="1" stopColor="#fbfcfd" /></linearGradient>
          <radialGradient id={`dm${id}`} cx=".5" cy=".68" r=".72"><stop offset="0" stopColor={c[0]} /><stop offset=".42" stopColor={c[1]} /><stop offset="1" stopColor={c[2]} /></radialGradient>
          <linearGradient id={`gl${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".82" /><stop offset="1" stopColor="#fff" stopOpacity=".04" /></linearGradient>
        </defs>
        <circle cx="100" cy="100" r="98" fill={`url(#bz${id})`} stroke="#7d848d" />
        <circle cx="100" cy="100" r="84" fill={`url(#in${id})`} />
        <circle cx="100" cy="100" r="77" fill={c[3]} />
        <g className="mx-dome">
          <circle cx="100" cy="100" r="73" fill={`url(#dm${id})`} />
          <circle cx="100" cy="100" r="62" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="2" />
          <path d="M41 92C43 56 68 35 100 35s57 21 59 57c-17-12-37-17-59-17s-42 5-59 17z" fill={`url(#gl${id})`} />
          <ellipse cx="100" cy="158" rx="36" ry="7" fill="#fff" opacity=".2" />
          <text x="100" y="114" textAnchor="middle" fontFamily="Inter,system-ui,sans-serif" fontSize={running ? 31 : 37} fontWeight="800" fill="#fff"
            style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,.28)', strokeWidth: 3 }}>{label}</text>
        </g>
        <circle className="mx-halo" cx="100" cy="100" r="95" fill="none" stroke={c[0]} strokeWidth="5" />
      </svg>
    </button>
  );
}
