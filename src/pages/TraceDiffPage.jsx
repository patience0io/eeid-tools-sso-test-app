import { useMemo, useState } from 'react';
import { FaExchangeAlt, FaSearch } from 'react-icons/fa';
import { diffRuns } from '../services/diffService.js';
import { summarizeChecks } from '../services/validatorService.js';
import { StatusChip } from '../components/common/StatusChip.jsx';

function formatVal(val) {
    if (val === null || val === undefined) return '—';
    if (Array.isArray(val)) return val.join(', ');
    return String(val);
}

export function TraceDiffPage({ runs = [], activeRun, onSelectRun }) {
    const [leftId, setLeftId] = useState(runs[1]?.id || runs[0]?.id || '');
    const [rightId, setRightId] = useState(runs[0]?.id || '');
    const [changesOnly, setChangesOnly] = useState(false);

    const leftRun = runs.find((r) => r.id === leftId) || runs[1] || runs[0] || null;
    const rightRun = runs.find((r) => r.id === rightId) || runs[0] || null;

    const diff = useMemo(() => {
        if (!leftRun || !rightRun || leftRun.id === rightRun.id) return null;
        return diffRuns(leftRun, rightRun);
    }, [leftRun, rightRun]);

    const visibleRows = useMemo(() => {
        if (!diff) return [];
        return changesOnly ? diff.rows.filter((r) => r.status !== 'unchanged') : diff.rows;
    }, [diff, changesOnly]);

    return (
        <div>
            <header className="portal-page-header">
                <div>
                    <p className="portal-kicker">Session Diagnostics</p>
                    <h1>Trace & Claim Diff</h1>
                    <p className="portal-muted">
                        Inspect the step-by-step protocol timeline for any captured run and compare claims side-by-side across test runs (ideal for iterating on custom claims, user flows, or IdP migrations).
                    </p>
                </div>
            </header>

            {runs.length === 0 ? (
                <section className="portal-panel">
                    <p className="portal-muted">
                        No test runs captured in this browser session yet. Complete a sign-in from <a href="#/">Home</a> to populate the trace and diff history.
                    </p>
                </section>
            ) : (
                <>
                    {/* Session History */}
                    <section className="portal-panel">
                        <div className="portal-panel-header">
                            <h2>Session Run History ({runs.length})</h2>
                            <span className="portal-muted">Stored in sessionStorage only — cleared when this tab closes or when you click Clear session.</span>
                        </div>
                        <div className="portal-table-wrap">
                            <table className="portal-table">
                                <thead>
                                    <tr>
                                        <th>Time</th>
                                        <th>Run</th>
                                        <th>Protocol</th>
                                        <th>Status</th>
                                        <th></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {runs.map((run) => {
                                        const summary = summarizeChecks(run.checks);
                                        const isActive = activeRun?.id === run.id;
                                        return (
                                            <tr key={run.id}>
                                                <td className="mono">{new Date(run.timestamp).toLocaleTimeString()}</td>
                                                <td>
                                                    <strong>{run.label}</strong>
                                                    {isActive ? <span style={{ marginLeft: 8 }}><StatusChip status="brand" showIcon={false}>Active</StatusChip></span> : null}
                                                </td>
                                                <td><StatusChip status="neutral" showIcon={false}>{run.protocol}</StatusChip></td>
                                                <td><StatusChip status={summary.status}>{summary.label}</StatusChip></td>
                                                <td>
                                                    <button
                                                        type="button"
                                                        className="portal-button secondary small"
                                                        onClick={() => onSelectRun(run.id)}
                                                    >
                                                        <FaSearch aria-hidden="true" size={11} />
                                                        Inspect
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    {/* Timeline of Active Run */}
                    {activeRun?.timeline?.length ? (
                        <section className="portal-panel">
                            <div className="portal-panel-header">
                                <h2>Protocol Timeline — {activeRun.label}</h2>
                                <StatusChip status="brand" showIcon={false}>{activeRun.protocol}</StatusChip>
                            </div>
                            <ol className="timeline">
                                {activeRun.timeline.map((evt, idx) => (
                                    <li className="timeline-item" key={idx}>
                                        <span className="timeline-time">{new Date(evt.at).toLocaleTimeString()}</span>
                                        <div>
                                            <strong>{evt.step}</strong>
                                            {evt.detail ? <div className="claim-desc">{evt.detail}</div> : null}
                                        </div>
                                    </li>
                                ))}
                            </ol>
                        </section>
                    ) : null}

                    {/* Side-by-side Claim Diff */}
                    <section className="portal-panel">
                        <div className="portal-panel-header">
                            <h2>
                                <FaExchangeAlt aria-hidden="true" style={{ marginRight: 8 }} />
                                Side-by-Side Claim Diff
                            </h2>
                            <label className="portal-checkbox-row" style={{ fontSize: 13 }}>
                                <input
                                    type="checkbox"
                                    checked={changesOnly}
                                    onChange={(e) => setChangesOnly(e.target.checked)}
                                />
                                Show differences only
                            </label>
                        </div>

                        {runs.length < 2 ? (
                            <p className="portal-muted">
                                Capture at least two runs in this session to compare their claims side-by-side.
                            </p>
                        ) : (
                            <>
                                <div className="portal-grid-2" style={{ marginBottom: 14 }}>
                                    <div className="portal-field">
                                        <label className="portal-field-label" htmlFor="diff-left">Baseline (Run A)</label>
                                        <select id="diff-left" value={leftRun?.id || ''} onChange={(e) => setLeftId(e.target.value)}>
                                            {runs.map((r) => (
                                                <option key={r.id} value={r.id}>
                                                    {new Date(r.timestamp).toLocaleTimeString()} — {r.label} ({r.protocol})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="portal-field">
                                        <label className="portal-field-label" htmlFor="diff-right">Comparison (Run B)</label>
                                        <select id="diff-right" value={rightRun?.id || ''} onChange={(e) => setRightId(e.target.value)}>
                                            {runs.map((r) => (
                                                <option key={r.id} value={r.id}>
                                                    {new Date(r.timestamp).toLocaleTimeString()} — {r.label} ({r.protocol})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                {diff ? (
                                    <>
                                        <div className="chip-row" style={{ marginBottom: 12 }}>
                                            <StatusChip status="success" showIcon={false}>+{diff.summary.added} added</StatusChip>
                                            <StatusChip status="danger" showIcon={false}>−{diff.summary.removed} removed</StatusChip>
                                            <StatusChip status="warning" showIcon={false}>~{diff.summary.changed} changed</StatusChip>
                                            <StatusChip status="neutral" showIcon={false}>{diff.summary.unchanged} unchanged</StatusChip>
                                        </div>
                                        <div className="portal-table-wrap">
                                            <table className="portal-table">
                                                <thead>
                                                    <tr>
                                                        <th style={{ width: '26%' }}>Claim</th>
                                                        <th style={{ width: '12%' }}>Change</th>
                                                        <th style={{ width: '31%' }}>Baseline (A)</th>
                                                        <th style={{ width: '31%' }}>Comparison (B)</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {visibleRows.map((row) => (
                                                        <tr
                                                            key={row.key}
                                                            className={
                                                                row.status === 'added'
                                                                    ? 'diff-added'
                                                                    : row.status === 'removed'
                                                                        ? 'diff-removed'
                                                                        : row.status === 'changed'
                                                                            ? 'diff-changed'
                                                                            : undefined
                                                            }
                                                        >
                                                            <td className="mono">{row.key}</td>
                                                            <td>
                                                                <StatusChip
                                                                    status={
                                                                        row.status === 'added'
                                                                            ? 'success'
                                                                            : row.status === 'removed'
                                                                                ? 'danger'
                                                                                : row.status === 'changed'
                                                                                    ? 'warning'
                                                                                    : 'neutral'
                                                                    }
                                                                    showIcon={false}
                                                                >
                                                                    {row.status}
                                                                </StatusChip>
                                                            </td>
                                                            <td className="mono">{formatVal(row.leftVal)}</td>
                                                            <td className="mono">{formatVal(row.rightVal)}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </>
                                ) : (
                                    <p className="portal-muted">Choose two different runs to view the claim diff.</p>
                                )}
                            </>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
