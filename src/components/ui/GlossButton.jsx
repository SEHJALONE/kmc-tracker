import { useId } from 'react';
import './gloss.css';

// The big round button: a glossy dome in a silver ring. Used for START and
// FINISH, the Travel Card's START / END and LEGACY, and the job order starts.
const TONES = {
  green: ['#86f7a8', '#17a34a', '#0a5c2a', '#052e16'],
  red: ['#ff8a80', '#dc2626', '#7f1111', '#3d0808'],
  teal: ['#8fe3f5', '#1c8fb4', '#0d4a63', '#062635'],
};

export default function GlossButton({ tone = 'green', text, sub = '', size = 196, live = false, className = '', children, ...rest }) {
  const c = TONES[tone] || TONES.green;
  const id = useId().replace(/:/g, '');
  const fontSize = text.length > 5 ? 31 : 37;
  return (
    <button type="button" className={`gb${live ? ' live' : ''}${className ? ` ${className}` : ''}`} style={{ '--gb': `${size}px` }} {...rest}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}bz`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#fff" /><stop offset=".3" stopColor="#c3c8cf" /><stop offset=".55" stopColor="#f1f3f5" /><stop offset=".8" stopColor="#8b929b" /><stop offset="1" stopColor="#d5d9de" />
          </linearGradient>
          <linearGradient id={`${id}in`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6b727c" /><stop offset="1" stopColor="#fbfcfd" /></linearGradient>
          <radialGradient id={`${id}dm`} cx=".5" cy=".68" r=".72"><stop offset="0" stopColor={c[0]} /><stop offset=".42" stopColor={c[1]} /><stop offset="1" stopColor={c[2]} /></radialGradient>
          <linearGradient id={`${id}gl`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".82" /><stop offset="1" stopColor="#fff" stopOpacity=".04" /></linearGradient>
        </defs>
        <circle cx="100" cy="100" r="98" fill={`url(#${id}bz)`} stroke="#7d848d" />
        <circle cx="100" cy="100" r="84" fill={`url(#${id}in)`} />
        <circle cx="100" cy="100" r="77" fill={c[3]} />
        <g className="gb-dome">
          <circle cx="100" cy="100" r="73" fill={`url(#${id}dm)`} />
          <circle cx="100" cy="100" r="62" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="2" />
          <path d="M41 92C43 56 68 35 100 35s57 21 59 57c-17-12-37-17-59-17s-42 5-59 17z" fill={`url(#${id}gl)`} />
          <ellipse cx="100" cy="158" rx="36" ry="7" fill="#fff" opacity=".2" />
          <text className="gb-text" x="100" y={sub ? 109 : 114} textAnchor="middle" fontSize={fontSize}>{text}</text>
          {sub && <text className="gb-text" x="100" y="134" textAnchor="middle" fontSize="19">{sub}</text>}
        </g>
        <circle className="gb-halo" cx="100" cy="100" r="95" fill="none" stroke={c[0]} strokeWidth="5" />
      </svg>
      {children}
    </button>
  );
}
