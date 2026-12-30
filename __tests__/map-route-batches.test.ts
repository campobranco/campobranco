import { buildGoogleMapsRouteBatches } from '@/lib/map-links';

const BASE = 'https://www.google.com/maps/dir/?api=1';

// Latitude decrescente: qualquer reordenação (inclusive por coordenada) quebra as asserções.
const point = (n: number) => ({ lat: -20 - (100 - n) / 1000, lng: -48 - n / 1000 });
const coord = (n: number) => `${point(n).lat},${point(n).lng}`;
const points = (count: number) => Array.from({ length: count }, (_, i) => point(i + 1));

const expectedBatch = (from: number, to: number) => {
    const waypoints = Array.from({ length: to - from }, (_, i) => coord(from + i));
    const waypointsParam = waypoints.length ? `&waypoints=${waypoints.join('|')}` : '';
    return { url: `${BASE}&destination=${coord(to)}${waypointsParam}&travelmode=driving`, from, to };
};

describe('buildGoogleMapsRouteBatches', () => {
    it('devolve lista vazia sem endereços', () => {
        expect(buildGoogleMapsRouteBatches([])).toEqual([]);
    });

    it('com 1 parada omite waypoints e origin', () => {
        expect(buildGoogleMapsRouteBatches(points(1))).toEqual([
            { url: `${BASE}&destination=${coord(1)}&travelmode=driving`, from: 1, to: 1 },
        ]);
    });

    it('com 10 paradas gera um lote de 9 waypoints + destino', () => {
        const batches = buildGoogleMapsRouteBatches(points(10));

        expect(batches).toEqual([expectedBatch(1, 10)]);
        const params = new URL(batches[0].url).searchParams;
        expect(params.get('waypoints')?.split('|')).toHaveLength(9);
        expect(params.get('destination')).toBe(coord(10));
        expect(params.has('origin')).toBe(false);
    });

    it('com 11 paradas abre o segundo lote na 11ª', () => {
        expect(buildGoogleMapsRouteBatches(points(11))).toEqual([
            expectedBatch(1, 10),
            expectedBatch(11, 11),
        ]);
    });

    it('com 21 paradas gera 3 lotes na ordem recebida', () => {
        expect(buildGoogleMapsRouteBatches(points(21))).toEqual([
            expectedBatch(1, 10),
            expectedBatch(11, 20),
            expectedBatch(21, 21),
        ]);
    });

    it('exclui inativos, sem coordenada, inválidos e (0, 0) mantendo a ordem dos demais', () => {
        const batches = buildGoogleMapsRouteBatches([
            { ...point(1), isActive: true },
            { ...point(50), isActive: false },
            {},
            { lat: point(51).lat, lng: null },
            { lat: 0, lng: 0 },
            { lat: 91, lng: 10 },
            { ...point(2) },
            { ...point(3), isActive: true },
        ]);

        expect(batches).toEqual([expectedBatch(1, 3)]);
    });

    it('devolve lista vazia quando nenhum endereço é elegível', () => {
        expect(buildGoogleMapsRouteBatches([{ ...point(1), isActive: false }, { lat: 0, lng: 0 }, {}])).toEqual([]);
    });
});
