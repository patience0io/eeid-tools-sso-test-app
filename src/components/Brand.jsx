import { appMark, appName, footer, images, logoHasName } from '../config/branding.js';

export function BrandLogo() {
    const logo = images.logoLight || images.logoDark;
    return (
        <>
            {logo ? (
                <picture>
                    {images.logoDark ? <source media="(prefers-color-scheme: dark)" srcSet={images.logoDark} /> : null}
                    <img className="portal-brand-logo" src={logo} alt={appName} />
                </picture>
            ) : (
                <span className="portal-brand-mark" aria-hidden="true">{appMark}</span>
            )}
            {!logoHasName ? <span>{appName}</span> : null}
        </>
    );
}

export function BrandFooter() {
    return (
        <footer className="portal-footer">
            <span>{footer.organization}</span>
            <span>All token decoding runs locally in your browser · No third-party telemetry</span>
            {footer.links.map(([label, href]) => (
                <a key={label} href={href} target="_blank" rel="noreferrer">{label}</a>
            ))}
        </footer>
    );
}
