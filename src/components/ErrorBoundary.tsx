import { Component, type ErrorInfo, type ReactNode } from "react";
import { removeSplash, showSplashError } from "@/lib/splash";

/** Shows a render crash on screen instead of a blank window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; stack: string; onSplash: boolean }> {
  state = { error: null as Error | null, stack: "", onSplash: false };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
    // While the splash is up, show the crash there (under the loader) instead.
    const onSplash = showSplashError(error, info.componentStack ?? "");
    this.setState({ stack: info.componentStack ?? "", onSplash });
  }

  render() {
    const { error, stack, onSplash } = this.state;
    if (!error) return this.props.children;
    if (onSplash) return null;
    removeSplash();
    return (
      <div className="h-screen overflow-auto bg-background p-6 font-mono text-xs text-foreground/80">
        <div className="mb-2 text-sm font-bold tracking-wider text-red-400 uppercase">OMS Forge crashed</div>
        <div className="mb-4 text-foreground">{String(error.message || error)}</div>
        <pre className="whitespace-pre-wrap text-muted-foreground">{error.stack}</pre>
        <pre className="mt-4 whitespace-pre-wrap text-muted-foreground">{stack}</pre>
        <button className="mt-4 border border-border px-3 py-1 uppercase" onClick={() => location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
