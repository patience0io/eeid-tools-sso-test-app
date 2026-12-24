import {
    FaBookOpen,
    FaDesktop,
    FaHome,
    FaMoon,
    FaSun,
    FaTrashAlt,
    FaUserCheck,
    FaWrench,
} from 'react-icons/fa';
import { BrandFooter, BrandLogo } from './Brand.jsx';
import { StatusChip } from './common/StatusChip.jsx';
import { appName } from '../config/branding.js';

const NAV_ITEMS = [
    { path: '/', label: 'Home', icon: FaHome },
    { path: '/results', label: 'Sign-in Results', icon: FaUserCheck },
    { path: '/setup', label: 'Setup Guide', icon: FaBookOpen },
    { path: '/tools', label: 'Tools', icon: FaWrench },
];

const NEXT_THEME = { auto: 'light', light: 'dark', dark: 'auto' };
const THEME_META = {
    auto: { label: 'System', icon: FaDesktop },
    light: { label: 'Light', icon: FaSun },
    dark: { label: 'Dark', icon: FaMoon },
};

export function PageLayout({
    currentPath,
    theme,
    onCycleTheme,
    runs = [],
    activeRun = null,
    onClearSession,
    children,
}) {
    const themeInfo = THEME_META[theme] || THEME_META.auto;
    const ThemeIcon = themeInfo.icon;

    return (
        <div className="portal-app">
            <header className="portal-topbar">
                <a className="portal-brand" href="#/">
                    <BrandLogo />
                </a>
                <div className="portal-topbar-actions">
                    <StatusChip status="neutral" showIcon={false}>
                        {typeof window !== 'undefined' ? window.location.host : 'localhost'}
                    </StatusChip>
                    <button
                        type="button"
                        className="portal-button secondary small"
                        onClick={() => onCycleTheme(NEXT_THEME[theme] || 'auto')}
                        title="Switch light, dark, or system Fluent theme"
                    >
                        <ThemeIcon aria-hidden="true" size={12} />
                        {themeInfo.label}
                    </button>
                    {runs.length > 0 ? (
                        <button
                            type="button"
                            className="portal-button secondary small"
                            onClick={onClearSession}
                            title="Clear captured sign-ins from sessionStorage"
                        >
                            <FaTrashAlt aria-hidden="true" size={11} />
                            Clear session ({runs.length})
                        </button>
                    ) : null}
                </div>
            </header>

            <div className="portal-shell">
                <aside className="portal-sidebar">
                    <div className="portal-sidebar-summary">
                        <strong>Session Status</strong>
                        {activeRun ? (
                            <>
                                <span>{activeRun.label}</span>
                                <div className="chip-row" style={{ marginTop: 6 }}>
                                    <StatusChip status="brand" showIcon={false}>{activeRun.protocol}</StatusChip>
                                    <StatusChip status="neutral" showIcon={false}>{runs.length} run{runs.length === 1 ? '' : 's'}</StatusChip>
                                </div>
                            </>
                        ) : (
                            <span>Ready to test. Pick Sign in on Home or open the Setup Guide.</span>
                        )}
                    </div>

                    <nav className="portal-nav" aria-label={appName}>
                        {NAV_ITEMS.map((item) => {
                            const Icon = item.icon;
                            const isCurrent = currentPath === item.path;
                            const countBadge = item.path === '/results' && runs.length > 0 ? runs.length : null;
                            return (
                                <a
                                    key={item.path}
                                    href={`#${item.path}`}
                                    className={isCurrent ? 'active' : undefined}
                                    aria-current={isCurrent ? 'page' : undefined}
                                >
                                    <span className="portal-nav-link-main">
                                        <Icon aria-hidden="true" />
                                        {item.label}
                                    </span>
                                    {countBadge ? <span className="chip neutral">{countBadge}</span> : null}
                                </a>
                            );
                        })}
                    </nav>
                </aside>

                <main className="portal-main">
                    <div className="portal-main-inner">
                        {children}
                    </div>
                </main>
            </div>

            <BrandFooter />
        </div>
    );
}
