import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(message);
      if (parsed && typeof parsed.error === 'string') {
        message = parsed.error;
      }
    } catch {
      // keep plain message
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error) {
    console.error('Portal boundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--color-canvas)] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[var(--color-surface)] border border-[var(--color-line)] rounded-xl p-8">
            <h1 className="text-xl font-semibold text-[var(--color-ink)] mb-2">
              Something went wrong
            </h1>
            <p className="text-sm text-[var(--color-ink-secondary)] leading-relaxed mb-6 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-motion btn-gold px-5 py-2.5 text-sm rounded-xl whitespace-nowrap cursor-pointer"
            >
              Reload portal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
