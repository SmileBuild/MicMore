import { Component, type ReactNode } from "react";

export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <div className="empty-state" role="alert">
          <h1>页面暂时无法显示</h1>
          <p>重新加载后可继续使用，已保存的设置会保留。</p>
          <button
            className="button button-primary"
            onClick={() => window.location.reload()}
          >
            重新加载
          </button>
        </div>
      );
    return this.props.children;
  }
}
