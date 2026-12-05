'use client';

// ErrorBoundary — render-crash containment (robustness layer).
// A hostile page/modality that throws during render must degrade to a local
// fallback, never blank the whole editor. App-level + per-page boundaries.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logCrash } from '@/engine/audit';

interface Props {
  children: ReactNode;
  /** Human label used in the fallback and the audit entry, e.g. "page 3". */
  area: string;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Audit + console: troubleshooting.md points here first.
    logCrash(`render-boundary:${this.props.area}`, error);
    console.error(`[PdfEditor] render crash in ${this.props.area}:`, error, info.componentStack);
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.area === 'app') {
      // App-level crash: the shell itself is gone — offer reload only.
      return (
        <div
          role="alertdialog"
          aria-modal="true"
          style={{
            position: 'fixed', inset: 0, zIndex: 9999,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'rgba(0,0,0,.55)',
          }}
        >
          <div className="scanned-notice" style={{ maxWidth: 460 }}>
            <div className="scanned-notice-head">
              <h2>Something went wrong</h2>
            </div>
            <p className="scanned-notice-body">
              The editor hit an unexpected error and cannot continue. Your last session was
              autosaved locally when storage allowed, and recovery will be offered on reload
              if a saved session is available.
            </p>
            <div className="scanned-notice-foot">
              <button type="button" className="btn primary" onClick={() => window.location.reload()}>
                Reload editor
              </button>
            </div>
          </div>
        </div>
      );
    }
    // Local (per-page / per-panel) crash: degrade, keep the rest of the app.
    return (
      <div
        role="alert"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: 24,
          border: '1px dashed var(--border, #8884)',
          borderRadius: 8,
          minHeight: 160,
          fontSize: 13,
          textAlign: 'center',
        }}
      >
        <strong>{this.props.area} could not be displayed</strong>
        <span style={{ opacity: 0.7 }}>{error.message || 'Unexpected render error'}</span>
        <button type="button" className="btn" onClick={this.reset}>
          Try again
        </button>
      </div>
    );
  }
}
