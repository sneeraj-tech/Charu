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
    let message = 'Something went wrong while loading this view.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed && typeof parsed.error === 'string') {
        if (parsed.error.toLowerCase().includes('permission')) {
          message = 'You do not have permission to access that record. Please sign in with the right account.';
        } else if (parsed.error.toLowerCase().includes('quota')) {
          message = 'Database usage quota was reached for today. Please try again after midnight Pacific.';
        } else {
          message = parsed.error;
        }
      }
    } catch {
      if (error.message) message = error.message;
    }
    return { hasError: true, message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#06050A] text-[#F6F3FC] flex items-center justify-center p-6">
          <div className="glass-panel max-w-md w-full rounded-2xl p-6 space-y-4">
            <h1 className="font-display text-2xl font-semibold">We hit a snag</h1>
            <p className="text-sm text-[#B6ABC9] leading-relaxed">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-xl bg-[#9333EA] hover:bg-[#A855F7] text-white text-sm font-semibold transition-colors"
            >
              Reload CHARU
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
