// lib/utils/logDiff.ts
// Extrai os comparativos (rótulo: "antes" -> "depois") do texto de detalhes dos logs.

export interface LogDiff {
    label: string;
    oldValue: string;
    newValue: string;
}

export function parseLogDiffs(details: string): LogDiff[] {
    // O rótulo é tudo até os dois-pontos, exceto espaço e delimitadores: aceita acento (ex: Privilégio).
    const diffRegex = /([^\s:"|\[\]]+):\s*"([^"]*)"\s*->\s*"([^"]*)"/g;

    return Array.from(details.matchAll(diffRegex), m => ({
        label: m[1],
        oldValue: m[2],
        newValue: m[3],
    }));
}
