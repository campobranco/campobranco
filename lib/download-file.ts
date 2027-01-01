// Executor de download/exportação de arquivo (issue #10): aplica a
// decisão pura de `lib/download.ts`. Todo download de arquivo gerado no
// app (PDF/PNG de cartão, CSV de exportação/template/erros, logs) passa
// por aqui em vez de `<a download>`/`pdf.save()` soltos, que no WebView
// do APK falham silenciosamente.
//
// - web/PWA: âncora temporária com `download` sobre blob: URL;
// - nativo: grava base64 no Cache (@capacitor/filesystem) e abre a folha
//   de compartilhamento (@capacitor/share) com o(s) arquivo(s) — um lote
//   (PDFs/PNGs individuais) abre uma folha só, com todos os arquivos.
//
// Falha nunca é silenciosa: rejeita para quem chamou mostrar toast de
// erro. Só o cancelamento da folha pela pessoa retorna `'cancelled'`,
// sem erro e sem sucesso.

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
    base64ToBytes,
    bytesToBase64,
    isShareCancelled,
    parseDataUrl,
    resolveDownloadAction,
    textToBase64,
    uniqueDownloadFileNames,
} from '@/lib/download';

export type DownloadFileInput = { fileName: string } & (
    | { blob: Blob }
    | { text: string; mimeType?: string }
    | { dataUrl: string }
    | { base64: string; mimeType?: string }
);

export type DownloadResult = 'downloaded' | 'shared' | 'cancelled';

/** Dependências injetáveis para teste; o padrão é o ambiente real. */
export interface DownloadFileDeps {
    isNative: boolean;
    /** Grava base64 no Cache e retorna a URI do arquivo. */
    writeCacheFile: (fileName: string, base64: string) => Promise<string>;
    shareFiles: (fileName: string, fileUris: string[]) => Promise<void>;
    webDownload: (blob: Blob, fileName: string) => void;
    /** Pausa entre downloads de um lote na web (o navegador limita rajada). */
    delay: (ms: number) => Promise<void>;
}

function defaultDeps(): DownloadFileDeps {
    return {
        isNative: Capacitor.isNativePlatform(),
        writeCacheFile: async (fileName, base64) => {
            const { uri } = await Filesystem.writeFile({
                path: fileName,
                data: base64,
                directory: Directory.Cache,
            });
            return uri;
        },
        shareFiles: async (fileName, fileUris) => {
            await Share.share({ title: fileName, files: fileUris });
        },
        webDownload: (blob, fileName) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
            // Revogar depois do clique ser processado; imediato pode
            // cancelar o download em navegador lento.
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
        delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    };
}

async function inputToBase64(input: DownloadFileInput): Promise<string> {
    if ('blob' in input) {
        return bytesToBase64(new Uint8Array(await input.blob.arrayBuffer()));
    }
    if ('text' in input) return textToBase64(input.text);
    if ('base64' in input) {
        if (!input.base64) throw new Error(`Arquivo vazio: ${input.fileName}`);
        return input.base64;
    }
    const parsed = parseDataUrl(input.dataUrl);
    if (!parsed) throw new Error(`Data URL inválida: ${input.fileName}`);
    return parsed.base64;
}

function inputToBlob(input: DownloadFileInput): Blob {
    if ('blob' in input) return input.blob;
    if ('text' in input) {
        return new Blob([input.text], { type: input.mimeType ?? 'text/plain;charset=utf-8;' });
    }
    if ('base64' in input) {
        return new Blob([base64ToBytes(input.base64) as BlobPart], {
            type: input.mimeType ?? 'application/octet-stream',
        });
    }
    const parsed = parseDataUrl(input.dataUrl);
    if (!parsed) throw new Error(`Data URL inválida: ${input.fileName}`);
    return new Blob([base64ToBytes(parsed.base64) as BlobPart], { type: parsed.mimeType });
}

/**
 * Baixa/compartilha um lote de arquivos. Na web, um download por arquivo
 * (com pausa entre eles); no nativo, grava todos no Cache e abre uma
 * folha de compartilhamento só. Lote vazio e falha de gravação/
 * compartilhamento rejeitam — quem chamou mostra o erro.
 */
export async function downloadFiles(
    inputs: readonly DownloadFileInput[],
    deps: DownloadFileDeps = defaultDeps(),
): Promise<DownloadResult> {
    if (inputs.length === 0) throw new Error('Nenhum arquivo para baixar.');
    const fileNames = uniqueDownloadFileNames(inputs.map((input) => input.fileName));

    if (resolveDownloadAction(deps.isNative) === 'web-anchor') {
        for (let i = 0; i < inputs.length; i++) {
            if (i > 0) await deps.delay(400);
            deps.webDownload(inputToBlob(inputs[i]), fileNames[i]);
        }
        return 'downloaded';
    }

    const fileUris: string[] = [];
    for (let i = 0; i < inputs.length; i++) {
        fileUris.push(await deps.writeCacheFile(fileNames[i], await inputToBase64(inputs[i])));
    }
    try {
        await deps.shareFiles(fileNames[0], fileUris);
        return 'shared';
    } catch (err) {
        if (isShareCancelled(err)) return 'cancelled';
        console.error('Falha ao compartilhar arquivo exportado:', err);
        throw err;
    }
}

/** Baixa/compartilha um arquivo só. Ver `downloadFiles`. */
export async function downloadFile(
    input: DownloadFileInput,
    deps: DownloadFileDeps = defaultDeps(),
): Promise<DownloadResult> {
    return downloadFiles([input], deps);
}
