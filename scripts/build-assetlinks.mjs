// Gera public/.well-known/assetlinks.json (App Links verificados do
// Android) a partir de variáveis de ambiente, para nenhum fingerprint
// de assinatura ficar fixo no repositório: cada instalação/fork cadastra
// as próprias variables e o arquivo nasce no build (prebuild).
//
// Variáveis:
//   ANDROID_PACKAGE_NAME        pacote do APK (ou CAPACITOR_APP_ID)
//   ANDROID_SHA256_FINGERPRINTS SHA-256 de cada chave que assina o APK,
//                               separados por vírgula/espaço/quebra de linha
// Sem fingerprints: nenhum arquivo é gerado (instalação sem App Links
// verificados) e um arquivo gerado antes é removido, para não publicar
// fingerprint velho. Fingerprints sem pacote: erro, para não publicar
// assetlinks pela metade em silêncio.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function normalizeFingerprint(value) {
    const hex = String(value).replace(/[^0-9a-f]/gi, '').toUpperCase();
    if (!/^[0-9A-F]{64}$/.test(hex)) return null;
    return hex.match(/.{2}/g).join(':');
}

export function buildAssetLinks(packageName, fingerprintsRaw) {
    const pkg = String(packageName || '').trim();
    const raw = String(fingerprintsRaw || '').trim();
    if (!raw) return null;
    if (!pkg) {
        throw new Error(
            'assetlinks: ANDROID_SHA256_FINGERPRINTS definido sem ANDROID_PACKAGE_NAME (ou CAPACITOR_APP_ID)'
        );
    }
    if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(pkg)) {
        throw new Error(`assetlinks: pacote Android inválido: ${pkg}`);
    }
    const fingerprints = [...new Set(raw.split(/[\s,;]+/).filter(Boolean).map((f) => {
        const normalized = normalizeFingerprint(f);
        if (!normalized) throw new Error(`assetlinks: fingerprint SHA-256 inválido: ${f}`);
        return normalized;
    }))];
    return [{
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
            namespace: 'android_app',
            package_name: pkg,
            sha256_cert_fingerprints: fingerprints,
        },
    }];
}

export function writeAssetLinks(env, outPath) {
    const content = buildAssetLinks(
        env.ANDROID_PACKAGE_NAME || env.CAPACITOR_APP_ID,
        env.ANDROID_SHA256_FINGERPRINTS
    );
    if (!content) {
        rmSync(outPath, { force: true });
        return null;
    }
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(content, null, 2)}\n`);
    return content;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const outPath = join(process.cwd(), 'public', '.well-known', 'assetlinks.json');
    try {
        const content = writeAssetLinks(process.env, outPath);
        console.log(content
            ? `assetlinks.json gerado para ${content[0].target.package_name} (${content[0].target.sha256_cert_fingerprints.length} fingerprint(s))`
            : 'assetlinks.json não gerado: ANDROID_PACKAGE_NAME/ANDROID_SHA256_FINGERPRINTS não definidos');
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
