import GlossButton from '../ui/GlossButton';

// The repair button: green to start; red with a pulsing halo to finish while
// the repair clock is running.
export default function StartButton({ running = false, onClick, disabled = false }) {
  return (
    <GlossButton tone={running ? 'red' : 'green'} text={running ? 'FINISH' : 'START'} live={running}
      onClick={onClick} disabled={disabled} aria-label={running ? 'Finish repair' : 'Start repair'} />
  );
}
