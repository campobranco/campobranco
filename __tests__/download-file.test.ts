import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

// O executor importa os plugins; nos testes as dependências são injetadas,
// então os módulos nativos são substituídos por dublês inertes.
jest.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false },
}));
jest.mock('@capacitor/filesystem', () => ({
    Directory: { Cache: 'CACHE' },
    Filesystem: { writeFile: jest.fn(async () => ({ uri: 'file:///cache/x' })) },
}));
jest.mock('@capacitor/share', () => ({
    Share: { share: jest.fn(async () => ({})) },
}));

import {
    isShareCancelled,
    parseDataUrl,
    resolveDownloadAction,
    sanitizeDownloadFileName,
    textToBase64,
    uniqueDownloadFileNames,
} from '@/lib/download';
import {
    downloadFile,
    downloadFiles,
    type DownloadFileDeps,
} from '@/lib/download-file';

const source = (path: string) => readFileSync(path, 'utf8');

function codeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return codeFiles(path);
        return /\.(ts|tsx)$/.test(path) ? [path] : [];
    });
}

function fakeDeps(overrides: Partial<DownloadFileDeps> = {}): DownloadFileDeps & {
    writeCacheFile: jest.Mock;
    shareFiles: jest.Mock;
    webDownload: jest.Mock;
    delay: jest.Mock;
} {
    return {
        isNative: true,
        writeCacheFile: jest.fn(async (fileName: string) => `file:///cache/${fileName}`),
        shareFiles: jest.fn(async () => undefined),
        webDownload: jest.fn(),
        delay: jest.fn(async () => undefined),
        ...overrides,
    } as DownloadFileDeps & {
        writeCacheFile: jest.Mock;
        shareFiles: jest.Mock;
        webDownload: jest.Mock;
        delay: jest.Mock;
    };
}

// Issue #10: download de PDF/PNG/CSV por `<a download>`/blob/data URL
// falhava silenciosamente no WebView do APK. Regra: web mantém a âncora;
// nativo grava base64 no Cache e abre a folha de compartilhamento.
describe('lógica pura de download (issue #10)', () => {
    it('nativo compartilha arquivo, web usa âncora download', () => {
        expect(resolveDownloadAction(true)).toBe('native-share');
        expect(resolveDownloadAction(false)).toBe('web-anchor');
    });

    it('sanitiza nome de arquivo e lote não sobrescreve repetido', () => {
        expect(sanitizeDownloadFileName('../pasta/Cartão: 01?.pdf')).toBe('Cartão_ 01_.pdf');
        expect(sanitizeDownloadFileName('')).toBe('arquivo');
        expect(sanitizeDownloadFileName('...')).toBe('arquivo');
        expect(uniqueDownloadFileNames(['a.pdf', 'a.pdf', 'b', 'b'])).toEqual([
            'a.pdf', 'a-2.pdf', 'b', 'b-2',
        ]);
    });

    it('texto UTF-8 com BOM e acento vira base64 fiel', () => {
        const text = '\ufeffCidade;Endereço\nCatanduva;Rua Álamo, 225';
        expect(Buffer.from(textToBase64(text), 'base64').toString('utf8')).toBe(text);
    });

    it('data URL de canvas vira mime + base64 puro; inválida é null', () => {
        expect(parseDataUrl('data:image/png;base64,iVBORw0KGgo=')).toEqual({
            mimeType: 'image/png',
            base64: 'iVBORw0KGgo=',
        });
        expect(parseDataUrl('data:text/csv;charset=utf-8,')).toBeNull();
        expect(parseDataUrl('https://example.com/x.png')).toBeNull();
        expect(parseDataUrl('')).toBeNull();
    });

    it('cancelamento da folha não é erro', () => {
        expect(isShareCancelled(new Error('Share canceled'))).toBe(true);
        expect(isShareCancelled(new Error('User cancelled the share'))).toBe(true);
        expect(isShareCancelled(new Error('Permission denied'))).toBe(false);
    });
});

describe('executor downloadFile/downloadFiles (issue #10)', () => {
    it('nativo: grava CSV base64 no Cache e compartilha o arquivo', async () => {
        const deps = fakeDeps();
        const result = await downloadFile(
            { fileName: 'template.csv', text: '\ufeffCidade\nCatanduva', mimeType: 'text/csv' },
            deps,
        );
        expect(result).toBe('shared');
        expect(deps.webDownload).not.toHaveBeenCalled();
        expect(deps.writeCacheFile).toHaveBeenCalledWith(
            'template.csv',
            textToBase64('\ufeffCidade\nCatanduva'),
        );
        expect(deps.shareFiles).toHaveBeenCalledWith('template.csv', ['file:///cache/template.csv']);
    });

    it('nativo: lote de PNGs/PDFs grava todos e abre uma folha só', async () => {
        const deps = fakeDeps();
        const result = await downloadFiles(
            [
                { fileName: 'Cartao_01.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
                { fileName: 'Cartao_01.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
                { fileName: 'Cartao_02.pdf', blob: new Blob(['%PDF-1.4'], { type: 'application/pdf' }) },
            ],
            deps,
        );
        expect(result).toBe('shared');
        expect(deps.writeCacheFile.mock.calls.map((c) => c[0])).toEqual([
            'Cartao_01.png', 'Cartao_01-2.png', 'Cartao_02.pdf',
        ]);
        expect(deps.writeCacheFile.mock.calls[0][1]).toBe('iVBORw0KGgo=');
        expect(Buffer.from(deps.writeCacheFile.mock.calls[2][1], 'base64').toString()).toBe('%PDF-1.4');
        expect(deps.shareFiles).toHaveBeenCalledTimes(1);
        expect(deps.shareFiles.mock.calls[0][1]).toHaveLength(3);
    });

    it('web: âncora download por arquivo, com pausa no lote, sem plugin nativo', async () => {
        const deps = fakeDeps({ isNative: false });
        const result = await downloadFiles(
            [
                { fileName: 'a.csv', text: 'a', mimeType: 'text/csv' },
                { fileName: 'b.png', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
            ],
            deps,
        );
        expect(result).toBe('downloaded');
        expect(deps.writeCacheFile).not.toHaveBeenCalled();
        expect(deps.shareFiles).not.toHaveBeenCalled();
        expect(deps.webDownload.mock.calls.map((c) => c[1])).toEqual(['a.csv', 'b.png']);
        expect(deps.webDownload.mock.calls[0][0].type).toBe('text/csv');
        expect(deps.webDownload.mock.calls[1][0].type).toBe('image/png');
        expect(deps.delay).toHaveBeenCalledWith(400);
    });

    it('cancelar a folha retorna cancelled; falha real rejeita (toast de quem chamou)', async () => {
        const cancelled = fakeDeps({
            shareFiles: jest.fn(async () => { throw new Error('Share canceled'); }),
        });
        await expect(
            downloadFile({ fileName: 'a.csv', text: 'a' }, cancelled),
        ).resolves.toBe('cancelled');

        const broken = fakeDeps({
            writeCacheFile: jest.fn(async () => { throw new Error('No space left'); }),
        });
        await expect(
            downloadFile({ fileName: 'a.csv', text: 'a' }, broken),
        ).rejects.toThrow('No space left');

        await expect(downloadFiles([], fakeDeps())).rejects.toThrow('Nenhum arquivo');
        await expect(
            downloadFile({ fileName: 'a.png', dataUrl: 'não-é-data-url' }, fakeDeps()),
        ).rejects.toThrow('Data URL inválida');
    });
});

describe('inventário: nenhum download solto fora do helper (issue #10)', () => {
    it('createObjectURL/âncora download/pdf.save só existem no executor', () => {
        const offenders = [...codeFiles('app'), ...codeFiles('lib'), ...codeFiles('components')]
            .filter((path) => path !== join('lib', 'download-file.ts'))
            .filter((path) => /createObjectURL|\.save\(|link\.download|a\.download|setAttribute\(['"]download['"]/.test(source(path)));
        expect(offenders).toEqual([]);
    });

    it('todos os pontos de arquivo passam pelo helper', () => {
        for (const path of [
            'app/map-card/page.tsx', // PDF A6/A4, PDFs e PNGs individuais
            'app/components/CSVActionButtons.tsx', // exportação + template
            'app/components/CSVImportModal.tsx', // relatório de erros
            'app/components/AddressActionsMenu.tsx', // template
            'app/admin/logs/page.tsx', // logs CSV/JSON
            'lib/services/export.ts', // exportação de endereços
        ]) {
            expect(source(path)).toMatch(/from '@\/lib\/download-file'|from '\.\.\/download-file'/);
        }
        // PDF sai como blob para o helper, não pdf.save() do jsPDF.
        expect(source('app/map-card/page.tsx')).toContain("pdf.output('blob')");
    });

    it('erro de download é visível e traduzido (common.downloadError)', () => {
        for (const locale of ['pt-BR', 'en', 'es']) {
            const messages = JSON.parse(source(`locales/${locale}.json`));
            expect(messages.common.downloadError).toBeTruthy();
        }
        for (const path of [
            'app/components/CSVActionButtons.tsx',
            'app/components/CSVImportModal.tsx',
            'app/components/AddressActionsMenu.tsx',
            'app/admin/logs/page.tsx',
        ]) {
            expect(source(path)).toContain("t('common.downloadError')");
        }
    });

    it('executor usa Cache + Share; impressão e screenshot não são download', () => {
        const executor = source('lib/download-file.ts');
        expect(executor).toContain('Directory.Cache');
        expect(executor).toContain('Share.share');
        expect(executor).toContain('Capacitor.isNativePlatform()');
        // S-13/relatórios e cartão imprimem (window.print), screenshot do
        // relato vai para o Firestore: nenhum dos dois é arquivo baixado.
        expect(source('app/reports/registry/page.tsx')).toContain('window.print()');
        expect(source('app/components/FloatingReportButton.tsx')).toContain('screenshot: screenshot');
    });
});
