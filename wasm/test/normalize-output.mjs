function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeOutput(text, { fixtureRoot } = {}) {
    let normalized = text.replaceAll('\r\n', '\n');
    if (fixtureRoot) {
        normalized = normalized.replace(
            new RegExp(escapeRegExp(fixtureRoot), 'g'),
            '<ROOT>',
        );
    }

    return normalized.split('\n').map(line => {
        if (/^Icarus Verilog(?: Preprocessor| runtime)? version \d+(?:\.\d+)+(?: \([^\r\n]*\))+$/u.test(line)) {
            return '<VERSION>';
        }
        if (/^\s*\.\.\.\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)? seconds,\s+[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)? KBytes size\/rss\/shared$/.test(line)) {
            return '<TIME>';
        }
        return line;
    }).join('\n');
}
