import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Something went wrong.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Odee UI Error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[var(--cr-bg)] text-[var(--cr-ink)] p-6">
          <div className="w-full max-w-md cr-card p-6 space-y-4">
            <h2 className="font-heading text-lg font-semibold">Something went wrong</h2>
            <p className="font-body text-sm text-[var(--cr-ink-secondary)]">
              Please reload the page to continue using Odee.
            </p>
            {this.state.message && (
              <p className="font-body text-xs bg-[var(--cr-wash)] border border-[var(--cr-hairline)] rounded-xl p-3 break-words text-[var(--cr-ink-secondary)]">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="cr-btn-primary !min-h-[40px] !px-5 text-sm"
            >
              Reload Odee
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
