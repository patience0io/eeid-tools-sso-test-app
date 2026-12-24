import { useState } from 'react';
import { FaChevronDown, FaChevronRight } from 'react-icons/fa';
import { StatusChip } from './StatusChip.jsx';

export function CollapsibleSection({
    title,
    summary = '',
    badge = null,
    badgeStatus = 'neutral',
    defaultOpen = false,
    children,
}) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <section className="portal-collapsible">
            <button
                type="button"
                className="portal-collapsible-trigger"
                aria-expanded={open}
                onClick={() => setOpen((prev) => !prev)}
            >
                <span className="portal-collapsible-left">
                    {open ? <FaChevronDown aria-hidden="true" size={12} /> : <FaChevronRight aria-hidden="true" size={12} />}
                    <span>{title}</span>
                    {summary ? <span className="portal-muted" style={{ fontWeight: 400 }}>— {summary}</span> : null}
                </span>
                {badge !== null && badge !== undefined ? (
                    <StatusChip status={badgeStatus} showIcon={badgeStatus !== 'neutral'}>
                        {badge}
                    </StatusChip>
                ) : null}
            </button>
            {open ? <div className="portal-collapsible-body">{children}</div> : null}
        </section>
    );
}
