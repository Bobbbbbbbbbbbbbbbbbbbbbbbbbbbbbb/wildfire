import { Component } from "react";

/**
 * Keeps one failing panel from blanking the whole dashboard: the panel shows what went
 * wrong and a retry, while the others keep updating.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`${this.props.name ?? "Panel"} failed`, error, info?.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { name = "This panel", wide = false } = this.props;
    return (
      <section className={`panel panel-error ${wide ? "is-wide" : ""}`} role="alert">
        <h2>{name} stopped working</h2>
        <p className="muted">{String(error?.message ?? error)}</p>
        <button type="button" className="text-action" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
      </section>
    );
  }
}
