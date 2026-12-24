import { FaCode, FaExchangeAlt, FaSlidersH } from 'react-icons/fa';
import { SignInBuilderPage } from './SignInBuilderPage.jsx';
import { OfflineDecoderPage } from './OfflineDecoderPage.jsx';
import { TraceDiffPage } from './TraceDiffPage.jsx';

export function ToolsPage({
    activeTab = 'decoder',
    onSelectTab,
    config,
    onChangeConfig,
    profiles,
    onSaveProfile,
    onLoadProfile,
    onDeleteProfile,
    onImportProfiles,
    runs,
    activeRun,
    onSelectRun,
}) {
    const tab = ['decoder', 'builder', 'diff'].includes(activeTab) ? activeTab : 'decoder';

    return (
        <div>
            <header className="portal-page-header" style={{ marginBottom: 14 }}>
                <div>
                    <p className="portal-kicker">Protocol Workbench</p>
                    <h1>Tools</h1>
                    <p className="portal-muted">
                        Advanced utilities for identity engineers: decode raw JWT/SAML tokens offline, customize every OIDC/SAML request parameter, or diff claims across test runs.
                    </p>
                </div>
            </header>

            <div className="portal-tabs" role="tablist" aria-label="Debugging tools">
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'decoder'}
                    className={`portal-tab${tab === 'decoder' ? ' active' : ''}`}
                    onClick={() => onSelectTab('decoder')}
                >
                    <FaCode aria-hidden="true" size={13} />
                    Offline Token Decoder
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'builder'}
                    className={`portal-tab${tab === 'builder' ? ' active' : ''}`}
                    onClick={() => onSelectTab('builder')}
                >
                    <FaSlidersH aria-hidden="true" size={13} />
                    Custom Sign-in Builder
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'diff'}
                    className={`portal-tab${tab === 'diff' ? ' active' : ''}`}
                    onClick={() => onSelectTab('diff')}
                >
                    <FaExchangeAlt aria-hidden="true" size={13} />
                    Trace & Claim Diff {runs.length > 0 ? `(${runs.length})` : ''}
                </button>
            </div>

            {tab === 'decoder' ? <OfflineDecoderPage /> : null}

            {tab === 'builder' ? (
                <SignInBuilderPage
                    config={config}
                    onChangeConfig={onChangeConfig}
                    profiles={profiles}
                    onSaveProfile={onSaveProfile}
                    onLoadProfile={onLoadProfile}
                    onDeleteProfile={onDeleteProfile}
                    onImportProfiles={onImportProfiles}
                />
            ) : null}

            {tab === 'diff' ? (
                <TraceDiffPage
                    runs={runs}
                    activeRun={activeRun}
                    onSelectRun={onSelectRun}
                />
            ) : null}
        </div>
    );
}
