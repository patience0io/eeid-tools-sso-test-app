import { branding } from 'virtual:branding';

const { organization, links } = branding.text;

export const appName = organization ? `${organization} SSO Test App` : 'SSO Test App for Entra External ID';
export const appMark = (organization ? organization[0] : 'T').toUpperCase();
export const { images, logoHasName } = branding;
export const footer = {
    organization: organization || 'Patience0 — SSO Test App for Entra External ID',
    links: [
        ['Help', links.help],
        ['Privacy', links.privacy],
        ['Terms of use', links.terms],
    ].filter(([, url]) => url),
};
