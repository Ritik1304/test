export default function Toast({ message, type = 'error', onDismiss }) {
  if (!message) return null;

  return (
    <div
      className={`banner ${type === 'success' ? 'banner-success' : 'banner-error'}`}
      role="alert"
    >
      <span>{message}</span>
      <button
        type="button"
        className="banner-close"
        onClick={onDismiss}
        aria-label="Dismiss notification"
      >
        ×
      </button>
    </div>
  );
}
