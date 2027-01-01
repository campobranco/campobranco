import * as fs from 'fs';
import * as path from 'path';
import {
    sharedMapCenterCandidates,
    resolveSharedMapCenter,
    firstMarkerCenter,
    hasSharedMapContent,
} from '@/lib/domain/sharedMapCenter';

// Regressão do print de 2027-01-01: território "2 - Santa Paula / Vila
// Engracia / Martani / Amêndola", endereço sem lat/lng, mapa abrindo no
// centro fixo de São Paulo e vão vazio abaixo da legenda.
// Endereço sem coordenadas continua sem marcador (decisão de Paulo);
// o que não pode é o centro da cidade falhar e o mapa cair em São Paulo.
describe('centro do mapa do link compartilhado', () => {
    it('nunca usa notes/descricao do territorio como nome da cidade', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'territory',
            mainData: {
                name: '2 - Santa Paula / Vila Engracia / Martani / Amêndola',
                notes: 'Santa Paula / Vila Engracia / Martani / Amêndola',
                description: 'Santa Paula',
                cityId: 'cidade-1',
            },
            congregationCity: 'Catanduva',
            congregationUf: 'SP',
        });

        expect(candidates.map((c) => c.name)).toEqual(['Catanduva']);
        expect(candidates[0].uf).toBe('SP');
    });

    it('prioriza a cidade gravada no snapshot do territorio, com coordenadas', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'territory',
            mainData: {
                notes: 'Santa Paula',
                cityName: 'Catanduva',
                cityUf: 'SP',
                cityLat: -21.1378,
                cityLng: -48.9728,
            },
            congregationCity: 'Outra Cidade',
            congregationUf: 'SP',
        });

        expect(candidates[0]).toEqual({
            lat: -21.1378,
            lng: -48.9728,
            name: 'Catanduva',
            uf: 'SP',
        });
    });

    it('bairro com parentCity resolve pelo municipio, nao pelo bairro', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'territory',
            mainData: {
                cityName: 'Santa Paula',
                parentCity: 'Catanduva',
                cityUf: 'SP',
            },
            congregationCity: null,
        });

        expect(candidates.map((c) => c.name)).toEqual(['Catanduva', 'Santa Paula']);
    });

    it('usa coordenadas e cidade da congregacao quando o snapshot nao traz cidade', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'territory',
            mainData: { notes: 'Santa Paula' },
            congregationCity: 'Catanduva',
            congregationUf: 'SP',
            congregationLat: -21.1378,
            congregationLng: -48.9728,
        });

        expect(candidates).toEqual([
            { lat: -21.1378, lng: -48.9728, name: 'Catanduva', uf: 'SP' },
        ]);
    });

    it('sem nenhuma fonte de cidade, nao inventa candidato', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'territory',
            mainData: { notes: 'Santa Paula', description: 'Vila Engracia' },
            congregationCity: null,
        });

        expect(candidates).toEqual([]);
    });

    it('tipo cidade usa nome/uf/coordenadas do proprio snapshot', () => {
        const candidates = sharedMapCenterCandidates({
            type: 'city',
            mainData: { name: 'Catanduva', uf: 'SP', lat: -21.1378, lng: -48.9728 },
            congregationCity: 'Outra',
        });

        expect(candidates[0]).toEqual({
            lat: -21.1378,
            lng: -48.9728,
            name: 'Catanduva',
            uf: 'SP',
        });
    });

    it('resolveSharedMapCenter tenta o proximo candidato quando um falha', async () => {
        const resolver = jest
            .fn()
            .mockRejectedValueOnce(new Error('geocoding fora do ar'))
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ lat: -21.1378, lng: -48.9728 });

        const center = await resolveSharedMapCenter(
            [{ name: 'Bairro X' }, { name: 'Cidade Y' }, { name: 'Catanduva', uf: 'SP' }],
            resolver,
        );

        expect(center).toEqual({ lat: -21.1378, lng: -48.9728 });
        expect(resolver).toHaveBeenCalledTimes(3);
    });

    it('sem centro resolvido retorna null, nunca um centro fixo', async () => {
        const center = await resolveSharedMapCenter([], jest.fn());
        expect(center).toBeNull();
    });

    it('firstMarkerCenter usa coordenadas salvas ou extraidas do link, sem geocodificar', () => {
        expect(
            firstMarkerCenter([
                { lat: undefined, lng: undefined },
                { googleMapsLink: 'https://www.google.com/maps/@-21.14,-48.97,17z' },
            ]),
        ).toEqual({ lat: -21.14, lng: -48.97 });
        expect(firstMarkerCenter([{ lat: -21.1, lng: -48.9 }])).toEqual({ lat: -21.1, lng: -48.9 });
        expect(firstMarkerCenter([{ lat: undefined, lng: undefined }])).toBeNull();
    });

    it('sem centro, sem marcadores e sem pontos de referencia nao ha mapa para mostrar', () => {
        expect(hasSharedMapContent(null, [{ lat: undefined, lng: undefined }], [])).toBe(false);
        expect(hasSharedMapContent({ lat: -21.1, lng: -48.9 }, [], [])).toBe(true);
        expect(hasSharedMapContent(null, [{ lat: -21.1, lng: -48.9 }], [])).toBe(true);
        expect(hasSharedMapContent(null, [], [{ lat: -21.1, lng: -48.9 }])).toBe(true);
    });
});

describe('tela do link compartilhado (preview)', () => {
    const source = fs.readFileSync(
        path.join(process.cwd(), 'app/share/preview/page.tsx'),
        'utf8',
    );

    it('nao resolve o centro a partir de notes do territorio', () => {
        expect(source).not.toContain('mainData.notes || res.congregationCity');
        expect(source).toContain('sharedMapCenterCandidates');
    });

    it('sem centro nem marcadores mostra estado vazio em vez de mapa em Sao Paulo', () => {
        expect(source).toContain('hasSharedMapContent');
        expect(source).toContain('Não foi possível localizar esta área no mapa.');
    });

    it('mapa e legenda ocupam o restante e grudam acima da navegacao inferior', () => {
        expect(source).not.toContain('aspect-square');
        expect(source).not.toContain('max-h-[520px]');
        expect(source).toContain('min-h-dvh');
        expect(source).toContain('flex-1');
    });
});
