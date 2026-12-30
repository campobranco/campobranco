import * as Sentry from '@sentry/nextjs';
import { APP_CONFIG } from '@/lib/config';
import { geocodeAddress } from '@/lib/services/geocoding';

jest.mock('@sentry/nextjs', () => ({ logger: { warn: jest.fn() } }));

const EMAIL = 'suporte+geo@example.com';

const jsonResponse = (body: unknown, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
});

const nominatimHit = jsonResponse([{ lat: '-21.1', lon: '-48.9', display_name: 'Nominatim' }]);

const photonHit = jsonResponse({
    features: [{ geometry: { coordinates: [-48.97, -21.13] }, properties: { name: 'Rua Humildade' } }],
});

describe('geocodeAddress - chamadas ao Nominatim', () => {
    const originalFetch = global.fetch;
    const originalEmail = APP_CONFIG.supportEmail;
    let fetchMock: jest.Mock;
    let warnSpy: jest.SpyInstance;
    let calls: Array<{ url: string; at: number }>;

    const nominatimCalls = () => calls.filter((c) => c.url.startsWith('https://nominatim.openstreetmap.org/'));

    const respondWith = (handler: (url: string) => unknown) => {
        fetchMock.mockImplementation(async (url: string) => {
            calls.push({ url, at: Date.now() });
            return handler(url);
        });
    };

    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        calls = [];
        fetchMock = jest.fn();
        global.fetch = fetchMock as unknown as typeof fetch;
        warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        APP_CONFIG.supportEmail = EMAIL;
    });

    afterEach(() => {
        jest.useRealTimers();
        warnSpy.mockRestore();
        global.fetch = originalFetch;
        APP_CONFIG.supportEmail = originalEmail;
    });

    it('envia o e-mail de suporte URL-encoded', async () => {
        respondWith(() => nominatimHit);

        await geocodeAddress('Rua Humildade');

        expect(nominatimCalls()).toHaveLength(1);
        expect(nominatimCalls()[0].url).toContain('&email=suporte%2Bgeo%40example.com');
    });

    it('omite o parâmetro email quando não há e-mail configurado', async () => {
        APP_CONFIG.supportEmail = '';
        respondWith(() => nominatimHit);

        await geocodeAddress('Rua Humildade');

        expect(nominatimCalls()).toHaveLength(1);
        expect(nominatimCalls()[0].url).not.toContain('email=');
    });

    it('não atrasa a primeira chamada e espaça as seguintes em 1s, sem atrasar o Photon', async () => {
        respondWith((url) =>
            url.includes('nominatim') ? jsonResponse([]) : jsonResponse({ features: [] })
        );
        const start = Date.now();

        const pending = geocodeAddress('R. da Humildade, 201 - Centro, Catanduva - SP');
        await jest.advanceTimersByTimeAsync(0);
        expect(nominatimCalls()).toHaveLength(1);
        expect(calls).toHaveLength(2); // Photon sai na sequência, sem espera

        await jest.advanceTimersByTimeAsync(999);
        expect(nominatimCalls()).toHaveLength(1);

        await jest.advanceTimersByTimeAsync(1);
        expect(nominatimCalls()).toHaveLength(2);

        await jest.runAllTimersAsync();
        await pending;
        expect(nominatimCalls().map((c) => c.at - start)).toEqual([0, 1000, 2000]);
    });

    it('espaça também a chamada ao Nominatim vinda do fallback ViaCEP', async () => {
        respondWith((url) => {
            if (url.includes('viacep')) {
                return jsonResponse({ logradouro: 'Rua Álamo', localidade: 'Catanduva', uf: 'SP' });
            }
            return url.includes('nominatim') ? jsonResponse([]) : jsonResponse({ features: [] });
        });

        const pending = geocodeAddress('Rua Álamo, 225, 15804-389');
        await jest.runAllTimersAsync();
        await pending;

        const times = nominatimCalls().map((c) => c.at);
        expect(nominatimCalls()[times.length - 1].url).toContain('Brasil');
        expect(times.length).toBeGreaterThan(1);
        times.slice(1).forEach((at, i) => expect(at - times[i]).toBeGreaterThanOrEqual(1000));
    });

    it('com 403 do Nominatim, registra só o status e devolve o resultado do Photon', async () => {
        respondWith((url) => (url.includes('nominatim') ? jsonResponse({}, 403) : photonHit));

        const results = await geocodeAddress('Rua Humildade');

        expect(results).toEqual([expect.objectContaining({ lat: '-21.13', lon: '-48.97' })]);
        const logged = JSON.stringify([warnSpy.mock.calls, (Sentry.logger.warn as jest.Mock).mock.calls]);
        expect(Sentry.logger.warn).toHaveBeenCalledWith(expect.stringContaining('403'), { status: 403 });
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('403'));
        expect(logged).not.toContain('Humildade');
        expect(logged).not.toContain('example.com');
    });
});
