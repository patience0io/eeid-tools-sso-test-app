import { useMemo, useState } from 'react';
import {
    describeClaim,
    formatEpochTimestamp,
    isEpochTimestampClaim,
    isEssentialClaim,
} from '../../config/claimsDictionary.js';
import { CollapsibleSection } from './CollapsibleSection.jsx';
import { StatusChip } from './StatusChip.jsx';
import { CopyButton } from './CopyButton.jsx';

const CATEGORY_BADGES = {
    extension: { label: 'Custom Extension', status: 'brand' },
    mfa: { label: 'MFA / Auth', status: 'success' },
    federation: { label: 'Federation', status: 'brand' },
    warning: { label: 'Overage Warning', status: 'warning' },
    timestamp: { label: 'Timestamp', status: 'neutral' },
    authz: { label: 'AuthZ', status: 'neutral' },
};

function renderValue(claimType, value) {
    if (Array.isArray(value)) {
        if (value.length === 0) return <span className="portal-muted">(empty array)</span>;
        return (
            <ul className="claim-value-list mono">
                {value.map((item, idx) => (
                    <li key={idx}>{typeof item === 'object' ? JSON.stringify(item) : String(item)}</li>
                ))}
            </ul>
        );
    }
    if (typeof value === 'object' && value !== null) {
        return <pre className="code-box" style={{ maxHeight: 160 }}>{JSON.stringify(value, null, 2)}</pre>;
    }
    if (isEpochTimestampClaim(claimType, value)) {
        const formatted = formatEpochTimestamp(value);
        if (formatted) {
            return (
                <div>
                    <div className="mono">{String(value)}</div>
                    <div className="claim-desc">
                        {formatted.local} ({formatted.iso}) — <strong>{formatted.relative}</strong>
                    </div>
                </div>
            );
        }
    }
    return <span className="mono">{String(value ?? '')}</span>;
}

function ClaimRowsTable({ items }) {
    return (
        <div className="portal-table-wrap">
            <table className="portal-table">
                <thead>
                    <tr>
                        <th style={{ width: '34%' }}>Claim</th>
                        <th>Value</th>
                    </tr>
                </thead>
                <tbody>
                    {items.map((item) => {
                        const badge = CATEGORY_BADGES[item.info.category];
                        return (
                            <tr key={`${item.type}-${item.idx}`}>
                                <td>
                                    <div className="mono" style={{ fontWeight: 600 }}>{item.type}</div>
                                    <div className="chip-row" style={{ marginTop: 4 }}>
                                        {item.info.label && item.info.label !== item.type ? (
                                            <span className="claim-desc" style={{ marginTop: 0 }}>{item.info.label}</span>
                                        ) : null}
                                        {badge ? (
                                            <StatusChip status={badge.status} showIcon={badge.status === 'warning'}>
                                                {badge.label}
                                            </StatusChip>
                                        ) : null}
                                    </div>
                                    {item.info.desc ? <div className="claim-desc">{item.info.desc}</div> : null}
                                </td>
                                <td>{renderValue(item.type, item.value)}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

export function ClaimsTable({ claims = [], emptyMessage = 'No claims present in this token.' }) {
    const [filter, setFilter] = useState('');
    const [category, setCategory] = useState('all');

    const enriched = useMemo(() => claims.map((claim, idx) => {
        const info = describeClaim(claim.type);
        return {
            ...claim,
            idx,
            info,
            essential: isEssentialClaim(claim.type, info),
        };
    }), [claims]);

    const filtered = useMemo(() => {
        const needle = filter.trim().toLowerCase();
        return enriched.filter((item) => {
            if (category !== 'all' && item.info.category !== category) return false;
            if (!needle) return true;
            const valText = Array.isArray(item.value) ? item.value.join(' ') : JSON.stringify(item.value ?? '');
            return item.type.toLowerCase().includes(needle)
                || item.info.label.toLowerCase().includes(needle)
                || valText.toLowerCase().includes(needle);
        });
    }, [enriched, filter, category]);

    const essentialItems = useMemo(() => filtered.filter((item) => item.essential), [filtered]);
    const detailedItems = useMemo(() => filtered.filter((item) => !item.essential), [filtered]);
    const isFiltering = Boolean(filter.trim()) || category !== 'all';

    if (!claims.length) {
        return <p className="portal-muted">{emptyMessage}</p>;
    }

    return (
        <div className="portal-stack">
            <div className="portal-actions">
                <div className="portal-field" style={{ flex: '1 1 220px' }}>
                    <input
                        type="text"
                        aria-label="Filter claims"
                        placeholder="Search claim name, friendly name, or value…"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                    />
                </div>
                <div className="portal-field" style={{ width: 190 }}>
                    <select
                        aria-label="Filter by category"
                        value={category}
                        onChange={(e) => setCategory(e.target.value)}
                    >
                        <option value="all">All categories ({claims.length})</option>
                        <option value="identity">Identity</option>
                        <option value="profile">Profile</option>
                        <option value="extension">Custom Extensions</option>
                        <option value="mfa">MFA / Auth</option>
                        <option value="federation">Federation</option>
                        <option value="authz">Roles / Groups / Scopes</option>
                        <option value="timestamp">Timestamps</option>
                        <option value="security">Security / Protocol</option>
                        <option value="warning">Warnings / Overage</option>
                    </select>
                </div>
                <CopyButton
                    value={JSON.stringify(Object.fromEntries(filtered.map((f) => [f.type, f.value])), null, 2)}
                    label="Copy JSON"
                />
            </div>

            {filtered.length === 0 ? (
                <p className="portal-muted">No claims match your filter.</p>
            ) : (
                <>
                    {essentialItems.length > 0 ? (
                        <div>
                            <div className="portal-panel-header" style={{ marginBottom: 8 }}>
                                <span className="portal-field-label">
                                    Essential Claims ({essentialItems.length})
                                </span>
                                <span className="portal-field-hint">
                                    User identity, profile, MFA, groups/roles, and custom attributes
                                </span>
                            </div>
                            <ClaimRowsTable items={essentialItems} />
                        </div>
                    ) : null}

                    {detailedItems.length > 0 ? (
                        isFiltering ? (
                            <div>
                                <div className="portal-panel-header" style={{ marginBottom: 8 }}>
                                    <span className="portal-field-label">
                                        Detailed &amp; Protocol Claims ({detailedItems.length})
                                    </span>
                                    <span className="portal-field-hint">
                                        Issuer, audience, timestamps, nonces, and Entra internal markers
                                    </span>
                                </div>
                                <ClaimRowsTable items={detailedItems} />
                            </div>
                        ) : (
                            <CollapsibleSection
                                title="Detailed & Protocol Claims"
                                summary="Issuer, audience, timestamps, nonces, and Entra internals (aio, rh, uti, ver…)"
                                badge={`${detailedItems.length} claims`}
                                defaultOpen={false}
                            >
                                <ClaimRowsTable items={detailedItems} />
                            </CollapsibleSection>
                        )
                    ) : null}
                </>
            )}
        </div>
    );
}
