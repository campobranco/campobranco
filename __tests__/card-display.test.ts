import { formatTerritoryCardTitle, expandSharedListCards, TerritorySummary } from '@/lib/utils/cardDisplay';

describe('cardDisplay', () => {
    it('formata "Número - Descrição" usando description ou notes', () => {
        expect(formatTerritoryCardTitle({ id: 't1', name: '01', description: 'Centro' })).toBe('01 - Centro');
        expect(formatTerritoryCardTitle({ id: 't2', name: '02', notes: 'Quadra A' })).toBe('02 - Quadra A');
        expect(formatTerritoryCardTitle({ id: 't3', name: '03' })).toBe('03');
        expect(formatTerritoryCardTitle(undefined, 'Fallback')).toBe('Fallback');
    });

    it('expande link com múltiplos mapas em um card por mapa apontando para o link pai', () => {
        const territoriesMap = new Map<string, TerritorySummary>([
            ['t1', { id: 't1', name: '01', description: 'Bela Vista' }],
            ['t2', { id: 't2', name: '02', notes: 'Jardim Sul' }],
        ]);

        const lists = [
            {
                id: 'link-pai-123',
                items: ['t1', 't2'],
                title: '2 territórios',
                shareToken: 'tok-abc',
            },
        ];

        const expanded = expandSharedListCards(lists, territoriesMap);

        expect(expanded).toHaveLength(2);
        expect(expanded[0]).toMatchObject({
            id: 'link-pai-123',
            territoryId: 't1',
            cardKey: 'link-pai-123:t1',
            displayTitle: '01 - Bela Vista',
            shareToken: 'tok-abc',
        });
        expect(expanded[1]).toMatchObject({
            id: 'link-pai-123',
            territoryId: 't2',
            cardKey: 'link-pai-123:t2',
            displayTitle: '02 - Jardim Sul',
            shareToken: 'tok-abc',
        });
    });
});
