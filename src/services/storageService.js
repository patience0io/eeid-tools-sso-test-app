/**
 * Browser storage layer:
 * - localStorage: Non-secret saved test profiles & theme preference ONLY (client_secret is NEVER persisted!)
 * - sessionStorage: Short-lived pending SSO/SLO transactions (10-min TTL, single-use),
 *   one-time /api/sso & /api/slo handoffs, and captured session test runs.
 */

const PROFILES_KEY = 'eeid_testapp_profiles_v1';
const ACTIVE_CONFIG_KEY = 'eeid_testapp_active_config_v1';
const THEME_KEY = 'eeid_testapp_theme_v1';
const RUNS_KEY = 'eeid_testapp_runs_v1';
const PENDING_TX_KEY = 'eeid_testapp_pending_tx_v1';
const HANDOFF_PREFIX = 'eeid_testapp_handoff_';
const TX_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_RUNS = 20;

const SECRET_KEYS = ['clientSecret', 'client_secret', 'refreshToken', 'accessToken', 'idToken'];

export function stripSecrets(profile) {
    const clean = { ...profile };
    for (const key of SECRET_KEYS) {
        delete clean[key];
    }
    return clean;
}

export function loadActiveConfig() {
    try {
        const raw = localStorage.getItem(ACTIVE_CONFIG_KEY);
        if (!raw) return null;
        return stripSecrets(JSON.parse(raw));
    } catch {
        return null;
    }
}

export function saveActiveConfig(config) {
    const clean = stripSecrets(config);
    localStorage.setItem(ACTIVE_CONFIG_KEY, JSON.stringify(clean));
    return clean;
}

export function loadSavedProfiles() {
    try {
        const raw = localStorage.getItem(PROFILES_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.map(stripSecrets) : [];
    } catch {
        return [];
    }
}

export function saveProfile(profile) {
    const existing = loadSavedProfiles();
    // The name decides which profile is updated. A loaded profile keeps its id, so matching on id
    // would overwrite the original when it is saved under a new name.
    const idx = existing.findIndex((p) => (profile.name ? p.name === profile.name : p.id === profile.id));
    const idIsFree = profile.id && !existing.some((p) => p.id === profile.id);
    const clean = stripSecrets({
        ...profile,
        id: existing[idx]?.id || (idIsFree ? profile.id : crypto.randomUUID()),
        updatedAt: new Date().toISOString(),
    });
    const next = idx >= 0
        ? existing.map((p, i) => (i === idx ? clean : p))
        : [clean, ...existing];
    localStorage.setItem(PROFILES_KEY, JSON.stringify(next));
    return next;
}

export function deleteSavedProfile(id) {
    const next = loadSavedProfiles().filter((p) => p.id !== id);
    localStorage.setItem(PROFILES_KEY, JSON.stringify(next));
    return next;
}

export function savePendingTransaction(tx, nowMs = Date.now()) {
    const record = {
        ...stripSecrets(tx),
        createdAt: nowMs,
        expiresAt: nowMs + TX_TTL_MS,
    };
    sessionStorage.setItem(PENDING_TX_KEY, JSON.stringify(record));
    return record;
}

export function consumePendingTransaction(nowMs = Date.now()) {
    const raw = sessionStorage.getItem(PENDING_TX_KEY);
    sessionStorage.removeItem(PENDING_TX_KEY);
    if (!raw) return null;
    try {
        const record = JSON.parse(raw);
        if (record.expiresAt && nowMs > record.expiresAt) return null;
        return record;
    } catch {
        return null;
    }
}

export function consumeHandoffPayload(handoffId) {
    if (!handoffId) return null;
    const key = `${HANDOFF_PREFIX}${handoffId}`;
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export function loadSessionRuns() {
    try {
        const raw = sessionStorage.getItem(RUNS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function appendSessionRun(run) {
    const current = loadSessionRuns();
    const next = [run, ...current.filter((r) => r.id !== run.id)].slice(0, MAX_RUNS);
    sessionStorage.setItem(RUNS_KEY, JSON.stringify(next));
    return next;
}

export function clearSessionState() {
    sessionStorage.removeItem(RUNS_KEY);
    sessionStorage.removeItem(PENDING_TX_KEY);
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith(HANDOFF_PREFIX)) {
            sessionStorage.removeItem(key);
        }
    }
}

export function loadThemePreference() {
    const val = localStorage.getItem(THEME_KEY);
    return ['auto', 'light', 'dark'].includes(val) ? val : 'auto';
}

export function saveThemePreference(theme) {
    if (!['auto', 'light', 'dark'].includes(theme)) return;
    localStorage.setItem(THEME_KEY, theme);
    if (theme === 'auto') {
        document.documentElement.removeAttribute('data-theme');
    } else {
        document.documentElement.setAttribute('data-theme', theme);
    }
}
