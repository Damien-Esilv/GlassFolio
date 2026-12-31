import React from 'react';
import i18n from '../../i18n';
import { PageLoadError } from '../../utils/lazyPage';

interface AppErrorBoundaryProps {
    children: React.ReactNode;
    /** Around one page of the app: the menu stays, and the other pages open */
    inPage?: boolean;
    /** Around a part that has its own place on the screen: puts the message there */
    frame?: (message: React.ReactNode) => React.ReactNode;
}

interface AppErrorBoundaryState {
    failed: boolean;
}

const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Last-resort screen when rendering fails (e.g. a page's code could not be loaded after a new
 * deployment): a message and a reload instead of a blank page. Offline, a page that was never
 * opened tries again in place: a reload would close the app.
 */
export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
    // The project's React typings do not declare `props` on class components
    declare readonly props: Readonly<AppErrorBoundaryProps>;
    state: AppErrorBoundaryState = { failed: false };

    static getDerivedStateFromError(): AppErrorBoundaryState {
        return { failed: true };
    }

    componentDidCatch(error: unknown): void {
        console.error('[app] Rendering failed', error);
        if (error instanceof PageLoadError) error.forget();
    }

    render(): React.ReactNode {
        const { children, inPage = false, frame = message => message } = this.props;
        if (!this.state.failed) return children;
        const offline = isOffline();
        return frame(
            <div role="alert" className={`${inPage ? 'min-h-[60vh]' : 'min-h-screen bg-canvas'} flex items-center justify-center p-6`}>
                <div className="max-w-sm w-full bg-card border border-subtle rounded-2xl p-6 text-center space-y-4">
                    <h1 className="text-lg font-bold text-primary">{i18n.t(offline ? 'crash:offline.title' : 'crash:title')}</h1>
                    <p className="text-sm text-secondary">{i18n.t(offline ? 'crash:offline.description' : 'crash:description')}</p>
                    <button
                        type="button"
                        onClick={() => (offline ? this.setState({ failed: false }) : window.location.reload())}
                        className="w-full py-2.5 rounded-xl bg-primary text-on-primary font-semibold text-sm hover:opacity-90"
                    >
                        {i18n.t(offline ? 'crash:offline.retry' : 'crash:reload')}
                    </button>
                </div>
            </div>
        );
    }
}
