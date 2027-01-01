// Lógica pura de download/exportação de arquivo (issue #10). Sem
// dependência de DOM/Capacitor/Next para ser testável; quem executa é
// `lib/download-file.ts`.
//
// Por que não é só `<a download>` em todo lugar: no APK (WebView do
// Capacitor) clique em âncora com `download` apontando para blob:/data:
// falha silenciosamente — nenhum arquivo é salvo e nenhum erro aparece.
// A regra:
// - web/PWA: âncora temporária com `download` (comportamento de sempre);
// - nativo: grava o arquivo (base64) no Cache via @capacitor/filesystem
//   e abre a folha de compartilhamento (@capacitor/share), de onde a
//   pessoa salva em Downloads/Drive ou envia o arquivo. Cache, não
//   Documents: o arquivo é transitório (quem decide o destino final é a
//   folha) e Documents no Android exige permissão de armazenamento e
//   nem sempre é visível sem ela.

export type DownloadAction =
    /** Nativo: Filesystem (Cache) + Share.share com o arquivo. */
    | 'native-share'
    /** Web/PWA: âncora temporária com atributo `download`. */
    | 'web-anchor';

export function resolveDownloadAction(isNative: boolean): DownloadAction {
    return isNative ? 'native-share' : 'web-anchor';
}

/**
 * Nome de arquivo seguro para gravar/compartilhar: sem caminho, sem
 * caracteres inválidos em sistema de arquivos, sem ponto/espaço nas
 * pontas. Nome vazio ou só de símbolos vira `arquivo`.
 */
export function sanitizeDownloadFileName(rawName: string | null | undefined): string {
    const base = (rawName ?? '').split(/[\\/]/).pop() ?? '';
    const cleaned = base
        .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^\.+/, '')
        .replace(/[. ]+$/, '');
    return cleaned || 'arquivo';
}

/**
 * Nomes únicos dentro de um lote (PDFs/PNGs individuais): repetido ganha
 * sufixo `-2`, `-3`... antes da extensão, para um arquivo não
 * sobrescrever o outro no Cache nem no download da web.
 */
export function uniqueDownloadFileNames(rawNames: readonly string[]): string[] {
    const seen = new Map<string, number>();
    return rawNames.map((raw) => {
        const name = sanitizeDownloadFileName(raw);
        const count = (seen.get(name) ?? 0) + 1;
        seen.set(name, count);
        if (count === 1) return name;
        const dot = name.lastIndexOf('.');
        return dot > 0
            ? `${name.slice(0, dot)}-${count}${name.slice(dot)}`
            : `${name}-${count}`;
    });
}

/** Bytes -> base64 em blocos (sem estourar a pilha com arquivo grande). */
export function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
    }
    return btoa(binary);
}

/** Texto (UTF-8) -> base64, preservando acento e BOM de CSV. */
export function textToBase64(text: string): string {
    return bytesToBase64(new TextEncoder().encode(text));
}

export function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export interface ParsedDataUrl {
    mimeType: string;
    base64: string;
}

/**
 * `data:<mime>;base64,<dados>` (canvas.toDataURL) -> mime + base64 puro,
 * que é o formato que o Filesystem grava. Data URL de texto sem base64
 * também é aceita (decodifica e recodifica). Inválida retorna `null` —
 * quem chama transforma em erro visível, nunca em falha silenciosa.
 */
export function parseDataUrl(dataUrl: string | null | undefined): ParsedDataUrl | null {
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec((dataUrl ?? '').trim());
    if (!match) return null;
    const mimeType = match[1] || 'application/octet-stream';
    if (match[2]) {
        const base64 = match[3].replace(/\s/g, '');
        return base64 ? { mimeType, base64 } : null;
    }
    try {
        return { mimeType, base64: textToBase64(decodeURIComponent(match[3])) };
    } catch {
        return null;
    }
}

/**
 * Cancelar a folha de compartilhamento não é erro: o Share.share rejeita
 * com mensagem de cancelamento e quem chamou não deve mostrar toast de
 * erro (nem de sucesso) por uma escolha da pessoa.
 */
export function isShareCancelled(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return /cancel/i.test(message);
}
