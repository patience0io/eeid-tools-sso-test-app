import { useState } from 'react';
import { FaCheck, FaCopy } from 'react-icons/fa';

export function CopyButton({ value, label = 'Copy', small = true }) {
    const [copied, setCopied] = useState(false);

    const handleCopy = async () => {
        if (!value) return;
        try {
            await navigator.clipboard.writeText(String(value));
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch {
            // fallback ignored
        }
    };

    return (
        <button
            type="button"
            className={`portal-button secondary${small ? ' small' : ''}`}
            onClick={handleCopy}
            disabled={!value}
        >
            {copied ? <FaCheck aria-hidden="true" size={11} /> : <FaCopy aria-hidden="true" size={11} />}
            {copied ? 'Copied' : label}
        </button>
    );
}
