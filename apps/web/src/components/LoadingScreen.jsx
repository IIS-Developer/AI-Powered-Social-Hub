import TrackingEyes from './TrackingEyes';

/**
 * Branded full-screen loading state — tracking-eyes loader + caption.
 * Used by app/loading.jsx (route transitions) and auth/redirect gates.
 */
export default function LoadingScreen({ label = 'Loading your workspace…' }) {
  return (
    <div className="neu-loader-screen" role="status" aria-live="polite" aria-label={label}>
      <div className="neu-loader-card">
        <TrackingEyes size="lg" label={label} />
        <p className="neu-loader-label">{label}</p>
      </div>
    </div>
  );
}
