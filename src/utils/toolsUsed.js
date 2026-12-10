// Tools used on a card (grinder, cordless drill, tape measure). They travel in
// the card's comments as a first line "Tools used: …", so no new sheet column
// is needed; the card splits them back out when it is opened again.
const PREFIX = 'Tools used:';

export function joinTools(tools, comments) {
  const t = String(tools || '').split(/[,\n]/).map(s => s.trim()).filter(Boolean).join(', ');
  return [t && `${PREFIX} ${t}`, String(comments || '').trim()].filter(Boolean).join('\n');
}

export function splitTools(text) {
  const s = String(text || '');
  const [first, ...rest] = s.split('\n');
  if (!first.startsWith(PREFIX)) return { tools: '', comments: s };
  return { tools: first.slice(PREFIX.length).trim(), comments: rest.join('\n').trim() };
}
