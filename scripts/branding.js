/**
 * Turns the files of a Microsoft Entra branding theme into this app's Fluent tokens at build time.
 * Shared architecture with Account Portal for Entra External ID: @fluentui/tokens stays a devDependency
 * and never ships in the browser bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createDarkTheme, createLightTheme, webDarkTheme, webLightTheme } from '@fluentui/tokens';

const STEPS = Array.from({ length: 16 }, (_, index) => String((index + 1) * 10));
const HEX = /^#[0-9a-f]{6}$/i;
const SAFE_CALL = /^(rgba?|hsla?|calc|min|max|clamp|cubic-bezier)?\s*\($/i;
const IMAGE_TYPES = ['svg', 'png', 'jpg', 'jpeg', 'webp'];
const IMAGES = {
    logoLight: 'banner-logo-light',
    logoDark: 'banner-logo-dark',
    square: 'square-logo',
};

const TOKEN_GROUPS = [
    'themeColorOverrides', 'colorStyles', 'typographyStyles', 'spacingStyles',
    'borderStyles', 'shadowStyles', 'animationStyles',
];

const PARTS = {
    signInContainerStyles: { borderRadius: 'card-radius' },
    headerStyles: { backgroundColor: 'header-background', color: 'header-text' },
    footerStyles: { backgroundColor: 'footer-background', color: 'footer-text' },
    primaryButtonStyles: { backgroundColor: 'button-background', color: 'button-text', borderRadius: 'button-radius' },
    secondaryButtonStyles: {
        backgroundColor: 'secondary-background',
        color: 'secondary-text',
        borderColor: 'secondary-border',
        borderRadius: 'button-radius',
    },
    inputStyles: { borderRadius: 'input-radius' },
};

function fail(message) {
    throw new Error(`Branding: ${message}`);
}

function cssValue(value, where) {
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || !text.trim() || text.length > 300
        || !/^[\w\s#%.,()'"+*/-]+$/.test(text) || /\/\*|\*\//.test(text)
        || (text.match(/[\w-]*\s*\(/g) ?? []).some((call) => !SAFE_CALL.test(call))
        || (text.match(/'/g) ?? []).length % 2 || (text.match(/"/g) ?? []).length % 2
        || (text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) {
        fail(`${where} is not a plain CSS value.`);
    }
    return text.trim();
}

function channels(hex) {
    return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
}

function luminance(hex) {
    const [r, g, b] = channels(hex).map((value) => value / 255)
        .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one, two) {
    const [high, low] = [luminance(one), luminance(two)].sort((a, b) => b - a);
    return (high + 0.05) / (low + 0.05);
}

function mix(one, two, amount) {
    const target = channels(two);
    return '#' + channels(one)
        .map((value, index) => Math.round(value + (target[index] - value) * amount).toString(16).padStart(2, '0')).join('');
}

function readRamp(ramp, where) {
    if (ramp === undefined) return null;
    const missing = STEPS.filter((step) => !HEX.test(ramp?.[step] ?? ''));
    if (missing.length) fail(`${where} needs a #RRGGBB color for ${missing.join(', ')}. Entra also requires all 16 steps.`);
    return Object.fromEntries(STEPS.map((step) => [step, ramp[step]]));
}

function tintedNeutrals(surface, text, stroke, muted) {
    const toText = (amount) => mix(surface, text, amount);
    return {
        colorNeutralBackground1Hover: toText(0.05), colorNeutralBackground1Pressed: toText(0.1), colorNeutralBackground1Selected: toText(0.07),
        colorNeutralBackground2: toText(0.025), colorNeutralBackground2Hover: toText(0.06), colorNeutralBackground2Pressed: toText(0.1),
        colorNeutralBackground3: toText(0.045), colorNeutralBackground3Hover: toText(0.08), colorNeutralBackground3Pressed: toText(0.12),
        colorNeutralBackgroundDisabled: toText(0.06), colorSubtleBackgroundHover: toText(0.05), colorSubtleBackgroundPressed: toText(0.1),
        colorSubtleBackgroundSelected: toText(0.07), colorNeutralCardBackground: toText(0.025),
        colorNeutralForeground2: mix(text, surface, 0.12), colorNeutralForeground3: muted ?? mix(text, surface, 0.28),
        colorNeutralStroke2: mix(stroke, surface, 0.6), colorNeutralStroke3: mix(stroke, surface, 0.75),
    };
}

function keepReadable(theme, given, ramp, isDark) {
    const surfaces = [theme.colorNeutralBackground1, theme.colorNeutralBackground2];
    if (!surfaces.every((color) => HEX.test(color))) return;
    const steps = isDark ? STEPS : STEPS.toReversed();
    for (const token of ['colorBrandForegroundLink', 'colorBrandForeground1']) {
        if (token in given) continue;
        const start = steps.findIndex((step) => ramp[step] === theme[token]);
        const step = start < 0 ? undefined : steps.slice(start).find((candidate) => surfaces.every((color) => contrast(ramp[candidate], color) >= 4.5));
        if (step) theme[token] = ramp[step];
    }
}

function buildMode(mode, styles = {}, fallbackRamp = null) {
    const where = `styling.json ${mode}Theme`;
    if (styles === null || typeof styles !== 'object' || Array.isArray(styles)) fail(`${where} must be an object.`);
    const ramp = readRamp(styles.themeColorRamp, `${where}.themeColorRamp`) ?? fallbackRamp;

    const given = {};
    for (const group of TOKEN_GROUPS) {
        for (const [name, value] of Object.entries(styles[group] ?? {})) {
            if (!(name in webLightTheme)) continue;
            given[name] = cssValue(value, `${where}.${group}.${name}`);
        }
    }

    const surface = given.colorNeutralBackground1;
    const isDark = HEX.test(surface ?? '') ? luminance(surface) < 0.18 : mode === 'dark';
    const base = isDark ? (ramp ? createDarkTheme(ramp) : webDarkTheme) : (ramp ? createLightTheme(ramp) : webLightTheme);
    const theme = { ...base };
    const text = given.colorNeutralForeground1 ?? base.colorNeutralForeground1;
    const muted = styles.tileStyles?.secondaryTextColor;
    if (HEX.test(surface ?? '') && HEX.test(text)
        && (surface.toLowerCase() !== base.colorNeutralBackground1 || text.toLowerCase() !== base.colorNeutralForeground1)) {
        const stroke = given.colorNeutralStroke1 ?? mix(surface, text, 0.2);
        Object.assign(theme, tintedNeutrals(surface, text, HEX.test(stroke) ? stroke : mix(surface, text, 0.2), HEX.test(muted ?? '') ? muted : null));
    }
    Object.assign(theme, given);
    if (ramp) keepReadable(theme, given, ramp, isDark);

    const parts = {};
    for (const [group, properties] of Object.entries(PARTS)) {
        for (const [property, name] of Object.entries(properties)) {
            const value = styles[group]?.[property];
            if (value === undefined || value === 'transparent' || value === 'inherit' || parts[name]) continue;
            parts[name] = cssValue(value, `${where}.${group}.${property}`);
        }
    }

    if (HEX.test(parts['button-background'] ?? '')) {
        parts['button-hover'] = mix(parts['button-background'], '#000000', 0.12);
        parts['button-pressed'] = mix(parts['button-background'], '#000000', 0.3);
    }

    const fonts = (styles.fontFaceStyles ?? []).map((font, index) => {
        const name = `${where}.fontFaceStyles[${index}]`;
        let source;
        try { source = new URL(font.srcUrl); } catch { fail(`${name}.srcUrl must be a full https:// address.`); }
        if (source.protocol !== 'https:' || source.username || !/^[a-z0-9.-]+$/i.test(source.hostname)
            || /['"()\\\s]/.test(source.href)) fail(`${name}.srcUrl must be a full https:// address.`);
        const family = cssValue(font.fontFamily, `${name}.fontFamily`).replace(/['"]/g, '');
        const extra = [['font-weight', font.fontWeight], ['font-style', font.fontStyle], ['font-stretch', font.fontStretch], ['font-display', font.fontDisplay]]
            .filter(([, value]) => value !== undefined)
            .map(([property, value]) => `${property}:${cssValue(value, `${name}.${property}`)}`);
        return { origin: source.origin, css: `@font-face{font-family:'${family}';src:url("${source.href}");${extra.join(';')}}` };
    });
    return { theme, parts, fonts, isDark, ramp };
}

function readBrandText(text = '') {
    const values = {};
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const match = /^\s*([a-z_]+)\s*:\s*(.*?)\s*$/i.exec(line);
        if (match && match[2]) values[match[1].toLowerCase()] = match[2];
    }
    const link = (key) => {
        if (!values[key]) return '';
        let url;
        try { url = new URL(values[key]); } catch { fail(`${key} in brand.txt must be a full https:// address.`); }
        if (url.protocol !== 'https:' || url.username) fail(`${key} in brand.txt must be a full https:// address.`);
        return url.href;
    };
    const organization = values.organization ?? '';
    return {
        organization: organization.slice(0, 60),
        links: { help: link('help_page'), privacy: link('privacy_page'), terms: link('terms_page') },
    };
}

function imageSize(file) {
    const data = fs.readFileSync(file);
    if (path.extname(file) === '.png') return data.length < 24 ? null : [data.readUInt32BE(16), data.readUInt32BE(20)];
    const box = path.extname(file) === '.svg' && /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(data.toString('utf8'));
    return box ? [Number(box[1]), Number(box[2])] : null;
}

function isWide(file) {
    const size = imageSize(file);
    return !size || size[0] / size[1] > 1.6;
}

function declarations({ theme, parts, isDark }) {
    return [
        `color-scheme:${isDark ? 'dark' : 'light'}`,
        `--brand-icon-filter:${isDark ? 'invert(1)' : 'none'}`,
        ...Object.entries(theme).filter(([name]) => !name.startsWith('colorPalette')).map(([name, value]) => `--${name}:${value}`),
        ...Object.entries(parts).map(([name, value]) => `--brand-${name}:${value}`),
    ].join(';');
}

function loadBranding(directory, themeMode = 'auto') {
    if (!['auto', 'light', 'dark'].includes(themeMode)) fail("themeMode must be 'auto', 'light' or 'dark'.");
    const read = (name) => {
        const file = path.join(directory, name);
        return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : null;
    };
    let styling = {};
    const raw = read('styling.json');
    if (raw !== null) {
        try { styling = JSON.parse(raw); } catch (error) { fail(`styling.json is not valid JSON. ${error.message}`); }
        styling = styling?.designTokens ?? styling;
        if (styling && '80' in styling) styling = { lightTheme: { themeColorRamp: styling }, darkTheme: { themeColorRamp: styling } };
        if (!styling?.lightTheme && !styling?.darkTheme) fail('styling.json needs a lightTheme or darkTheme, or a 16-step Fluent brand ramp.');
    }
    const lightRamp = readRamp(styling.lightTheme?.themeColorRamp, 'styling.json lightTheme.themeColorRamp');
    const darkRamp = readRamp(styling.darkTheme?.themeColorRamp, 'styling.json darkTheme.themeColorRamp');
    const light = buildMode('light', styling.lightTheme, darkRamp);
    const dark = buildMode('dark', styling.darkTheme, lightRamp);

    const fonts = [...light.fonts, ...dark.fonts];
    // Support system preference AND explicit in-app [data-theme="light"|"dark"] toggle!
    const css = [...new Set(fonts.map((font) => font.css))].join('')
        + `:root{${declarations(light)}}`
        + `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${declarations(dark)}}}`
        + `:root[data-theme="dark"]{${declarations(dark)}}`
        + `:root[data-theme="light"]{${declarations(light)}}`;

    const images = {};
    for (const [key, name] of Object.entries(IMAGES)) {
        const type = IMAGE_TYPES.find((extension) => fs.existsSync(path.join(directory, `${name}.${extension}`)));
        if (type) images[key] = path.join(directory, `${name}.${type}`);
    }

    const surface = (mode) => mode.parts['header-background'] ?? mode.theme.colorNeutralBackground1;
    return {
        text: readBrandText(read('brand.txt') ?? ''),
        css,
        images,
        logoHasName: Boolean(images.logoLight ?? images.logoDark) && isWide(images.logoLight ?? images.logoDark),
        fontOrigins: [...new Set(fonts.map((font) => font.origin))],
        colorScheme: 'light dark',
        themeColors: [
            { mode: 'light', color: surface(light) },
            { mode: 'dark', color: surface(dark) },
        ],
    };
}

const DATA_ID = 'virtual:branding';
const CSS_ID = 'virtual:branding.css';
const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

export function brandingPlugin({ directory, themeMode = 'auto', name }) {
    let branding = loadBranding(directory, themeMode);
    const title = () => name(branding.text.organization);
    const icon = () => (branding.images.square ? `brand-icon${path.extname(branding.images.square)}` : '');
    return {
        name: 'testapp-branding',
        api: { get branding() { return branding; } },
        resolveId(id) {
            return id === DATA_ID || id === CSS_ID ? `\0${id}` : undefined;
        },
        load(id) {
            if (id === `\0${CSS_ID}`) return branding.css;
            if (id !== `\0${DATA_ID}`) return undefined;
            const entries = Object.entries(branding.images).filter(([key]) => key !== 'square');
            return [
                ...entries.map(([key, file]) => `import ${key} from ${JSON.stringify(`${file.replaceAll('\\', '/')}?url`)};`),
                `export const branding = { ...${JSON.stringify({ text: branding.text, logoHasName: branding.logoHasName })}, images: { ${entries.map(([key]) => key).join(', ')} } };`,
            ].join('\n');
        },
        transformIndexHtml(html) {
            return {
                html: html.replaceAll('%PORTAL_NAME%', () => escapeHtml(title()))
                    .replace('/favicon.svg', () => (icon() ? `/${icon()}` : '/favicon.svg')),
                tags: [
                    { tag: 'meta', attrs: { name: 'color-scheme', content: branding.colorScheme } },
                    ...branding.themeColors.map(({ mode, color }) => ({
                        tag: 'meta',
                        attrs: { name: 'theme-color', content: color, media: `(prefers-color-scheme: ${mode})` },
                    })),
                ],
            };
        },
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                if (!icon() || request.url?.split('?')[0] !== `/${icon()}`) return next();
                const ext = path.extname(icon());
                response.setHeader('Content-Type', `image/${{ '.svg': 'svg+xml', '.jpg': 'jpeg' }[ext] ?? ext.slice(1)}`);
                return response.end(fs.readFileSync(branding.images.square));
            });
            if (fs.existsSync(directory)) {
                server.watcher.add(directory);
                server.watcher.on('all', (_event, file) => {
                    if (!path.resolve(file).startsWith(path.resolve(directory) + path.sep)) return;
                    try {
                        branding = loadBranding(directory, themeMode);
                        server.moduleGraph.invalidateAll();
                        server.ws.send({ type: 'full-reload' });
                    } catch (error) {
                        server.config.logger.error(error.message);
                    }
                });
            }
        },
        writeBundle(options) {
            const file = path.join(options.dir, 'manifest.json');
            if (!fs.existsSync(file)) return;
            const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
            const { color } = branding.themeColors[0];
            Object.assign(manifest, {
                name: title(),
                short_name: title().length > 12 ? title().split(' ')[0].slice(0, 12) : title(),
                theme_color: color,
                background_color: color,
            });
            if (icon()) {
                fs.copyFileSync(branding.images.square, path.join(options.dir, icon()));
                const size = path.extname(icon()) === '.png' ? imageSize(branding.images.square)?.join('x') : null;
                manifest.icons = [{ src: `/${icon()}`, sizes: size ?? 'any' }];
            }
            fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
        },
    };
}
