/**
 * XML helpers built on the browser's DOMParser. The document is copied into a small plain tree so
 * callers can look elements up by local name, whatever namespace prefix the identity provider uses.
 */

// SAML messages and federation metadata nest about ten levels deep.
const MAX_DEPTH = 100;
const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_NODE = 4;

export function escapeXml(text = '') {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function localNameOf(tagName) {
    const idx = tagName.indexOf(':');
    return idx >= 0 ? tagName.slice(idx + 1) : tagName;
}

function parseDocument(src) {
    let doc;
    try {
        doc = new DOMParser().parseFromString(src, 'text/xml');
    } catch {
        doc = null;
    }
    // Browsers report a syntax error as a <parsererror> element instead of throwing.
    if (!doc?.documentElement || doc.getElementsByTagName('parsererror').length > 0) {
        throw new Error('This is not well-formed XML. Check that it is complete and that every namespace prefix is declared.');
    }
    return doc;
}

function toNode(element) {
    const attrs = {};
    for (const attr of Array.from(element.attributes)) attrs[attr.name] = attr.value;
    return { tag: element.tagName, localName: localNameOf(element.tagName), attrs, children: [], text: '' };
}

/**
 * Parse an XML string into a simple tree: { tag, localName, attrs, children, text }
 */
export function parseXml(xmlString) {
    const src = String(xmlString || '').replace(/^\uFEFF/, '').trim();
    if (!src.startsWith('<')) {
        throw new Error('Input does not start with an XML element.');
    }
    // SAML forbids document type declarations, and entity expansion can exhaust memory.
    if (/<!DOCTYPE/i.test(src)) {
        throw new Error('XML with a document type declaration (DOCTYPE) is not supported.');
    }

    const documentElement = parseDocument(src).documentElement;
    const root = toNode(documentElement);
    const pending = [{ element: documentElement, node: root, depth: 1 }];
    while (pending.length > 0) {
        const { element, node, depth } = pending.pop();
        if (depth > MAX_DEPTH) throw new Error('This XML is nested too deeply.');
        for (let child = element.firstChild; child; child = child.nextSibling) {
            if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_NODE) {
                node.text += child.data;
            } else if (child.nodeType === ELEMENT_NODE) {
                const childNode = toNode(child);
                node.children.push(childNode);
                pending.push({ element: child, node: childNode, depth: depth + 1 });
            }
        }
    }
    return root;
}

export function findChild(node, localName) {
    if (!node?.children) return null;
    const target = localName.toLowerCase();
    return node.children.find((child) => child.localName.toLowerCase() === target) || null;
}

export function findChildren(node, localName) {
    if (!node?.children) return [];
    const target = localName.toLowerCase();
    return node.children.filter((child) => child.localName.toLowerCase() === target);
}

export function findDescendants(node, localName, out = []) {
    if (!node?.children) return out;
    const target = localName.toLowerCase();
    for (const child of node.children) {
        if (child.localName.toLowerCase() === target) out.push(child);
        findDescendants(child, localName, out);
    }
    return out;
}

export function getAttr(node, name) {
    if (!node?.attrs) return '';
    if (name in node.attrs) return node.attrs[name];
    const target = name.toLowerCase();
    for (const [k, v] of Object.entries(node.attrs)) {
        if (k.toLowerCase() === target || localNameOf(k).toLowerCase() === target) return v;
    }
    return '';
}

export function getText(node) {
    return (node?.text || '').trim();
}

export function prettifyXml(xmlString) {
    const cleaned = String(xmlString || '').trim().replace(/>\s+</g, '><');
    if (!cleaned) return '';
    const tokens = cleaned.split(/(<[^>]+>)/g).filter((t) => t.length > 0);
    let indent = 0;
    const lines = [];

    for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i];
        const next = tokens[i + 1];
        const afterNext = tokens[i + 2];

        // Keep simple <tag>value</tag> on one line
        if (
            token.startsWith('<') && !token.startsWith('</') && !token.startsWith('<?') && !token.startsWith('<!') && !token.endsWith('/>')
            && next && !next.startsWith('<')
            && afterNext && afterNext.startsWith('</')
        ) {
            lines.push(`${'  '.repeat(indent)}${token}${next}${afterNext}`);
            i += 2;
            continue;
        }

        if (token.startsWith('</')) {
            indent = Math.max(0, indent - 1);
            lines.push(`${'  '.repeat(indent)}${token}`);
        } else if (token.startsWith('<') && (token.endsWith('/>') || token.startsWith('<?') || token.startsWith('<!'))) {
            lines.push(`${'  '.repeat(indent)}${token}`);
        } else if (token.startsWith('<')) {
            lines.push(`${'  '.repeat(indent)}${token}`);
            indent += 1;
        } else if (token.trim()) {
            lines.push(`${'  '.repeat(indent)}${token.trim()}`);
        }
    }

    return lines.join('\n');
}
