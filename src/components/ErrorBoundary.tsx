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
    console.error('Chidera-Odesigo UI Error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#FFFFFF] text-[#111111] p-6">
          <div className="w-full max-w-md cr-card p-6 space-y-4">
            <h2 className="font-heading text-xl font-bold">Something went wrong</h2>
            <p className="font-body text-sm text-[#111111]">
              Please reload the page to continue using Chidera-Odesigo.
            </p>
            {this.state.message && (
              <p className="font-body text-xs bg-[#FFF6A8] border-2 border-[#111111] rounded-[12px] p-3 break-words">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="cr-btn-primary"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
