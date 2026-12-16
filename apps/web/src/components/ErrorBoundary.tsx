import { Component, type ReactNode } from 'react';

/**
 * Keeps the shell usable when a page fails to render: shows what happened and a way back instead of
 * a blank screen. `resetKey` (the location) clears the error when the user navigates.
 */
export class PageErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: Error | null; key: string }
> {
  state = { error: null as Error | null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  static getDerivedStateFromProps(props: { resetKey: string }, state: { error: Error | null; key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error) {
    console.error('Page failed to render', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty-state" role="alert">
        <h2>This page could not be shown</h2>
        <p className="muted">{this.state.error.message}</p>
        <p>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        </p>
      </div>
    );
  }
}
