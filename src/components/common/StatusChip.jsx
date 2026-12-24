import {
    FaCheckCircle,
    FaExclamationTriangle,
    FaInfoCircle,
    FaTimesCircle,
} from 'react-icons/fa';

const ICONS = {
    success: FaCheckCircle,
    warning: FaExclamationTriangle,
    danger: FaTimesCircle,
    brand: FaInfoCircle,
    neutral: null,
};

export function StatusChip({ status = 'neutral', children, showIcon = true }) {
    const Icon = showIcon ? ICONS[status] : null;
    return (
        <span className={`chip ${status}`}>
            {Icon ? <Icon aria-hidden="true" size={11} /> : null}
            {children}
        </span>
    );
}
