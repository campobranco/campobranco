export interface TerritorySummary {
    id: string;
    name?: string;
    description?: string;
    notes?: string;
}

/**
 * Formata o título de um cartão de território no padrão "Número - Descrição".
 */
export function formatTerritoryCardTitle(
    territory?: TerritorySummary | null,
    fallbackTitle?: string
): string {
    if (territory) {
        const number = (territory.name || '').trim();
        const desc = (territory.description || territory.notes || '').trim();
        if (number && desc) return `${number} - ${desc}`;
        if (number) return number;
        if (desc) return desc;
    }
    return fallbackTitle || 'Cartão de Território';
}

/**
 * Expande uma lista de shared_lists para exibir um card por mapa incluso.
 * Quando o link possui múltiplos mapas, todos os cards apontam para o link pai (list.id).
 */
export function expandSharedListCards<T extends Record<string, any>>(
    lists: T[],
    territoriesMap: Map<string, TerritorySummary>
): (T & { cardKey: string; displayTitle: string; territoryId?: string })[] {
    const expanded: (T & { cardKey: string; displayTitle: string; territoryId?: string })[] = [];

    for (const list of lists) {
        const itemIds: string[] = Array.isArray(list.items) && list.items.length > 0
            ? list.items
            : list.territoryId
                ? [list.territoryId]
                : [];

        if (itemIds.length <= 1) {
            const tId = itemIds[0];
            const terr = tId ? territoriesMap.get(tId) : undefined;
            const fallback = list.context?.territoryName
                ? `${list.context.territoryName}${list.context.featuredDetails ? ` - ${list.context.featuredDetails}` : ''}`
                : list.title;
            expanded.push({
                ...list,
                territoryId: tId,
                cardKey: `${list.id}:${tId || 'single'}`,
                displayTitle: formatTerritoryCardTitle(terr, fallback),
            });
        } else {
            for (const tId of itemIds) {
                const terr = territoriesMap.get(tId);
                expanded.push({
                    ...list,
                    territoryId: tId,
                    cardKey: `${list.id}:${tId}`,
                    displayTitle: formatTerritoryCardTitle(terr, list.title),
                });
            }
        }
    }

    return expanded;
}
