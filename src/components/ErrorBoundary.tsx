// Локальный ErrorBoundary: ошибка графика не роняет всё приложение,
// а показывает понятное сообщение с кнопкой перезагрузки.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[TradeChart] Ошибка в дереве графика:', error, info.componentStack);
  }

  private reload = (): void => {
    window.location.reload();
  };

  private reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="chart-overlay">
        <AlertTriangle size={26} className="overlay-error-icon" />
        <div>Что-то пошло не так при отрисовке графика</div>
        <div className="overlay-sub">{error.message || 'Неизвестная ошибка'}</div>
        <div className="error-actions">
          <button type="button" className="btn-ghost btn-ghost-active" onClick={this.reset}>
            Попробовать снова
          </button>
          <button type="button" className="btn-accent" onClick={this.reload}>
            <RefreshCw size={14} /> Перезагрузить
          </button>
        </div>
      </div>
    );
  }
}
