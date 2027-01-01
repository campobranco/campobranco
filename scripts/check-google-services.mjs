// Valida o google-services.json injetado no build Android antes de gerar
// o APK. Sem isso, um JSON de outro pacote ou sem cliente OAuth gera APK
// que instala e abre, mas o login Google nativo falha no aparelho com
// erro genérico (default_web_client_id cai no placeholder do plugin).
//
// Uso: node scripts/check-google-services.mjs <google-services.json> <applicationId> [sha1-da-assinatura] [projectId-esperado]
import { readFileSync } from 'node:fs';

export function validateGoogleServices(json, expectedPackage, expectedSha1 = '', expectedProjectId = '') {
    const errors = [];
    // Canário pré-produção usa o banco de produção: JSON de outro projeto
    // (ex.: campobrancodev) gera token Google com audience errada e o
    // login nativo falha no aparelho. Falhar aqui, alto, antes do APK.
    if (expectedProjectId && json?.project_info?.project_id !== expectedProjectId) {
        errors.push(
            `projeto do google-services.json e ${json?.project_info?.project_id || '(ausente)'}, esperado ${expectedProjectId}: registre o app Android neste projeto no Firebase Console, baixe o JSON de novo e atualize o secret`
        );
    }
    const clients = Array.isArray(json?.client) ? json.client : [];
    const client = clients.find(
        (c) => c?.client_info?.android_client_info?.package_name === expectedPackage
    );
    if (!client) {
        const found = clients
            .map((c) => c?.client_info?.android_client_info?.package_name)
            .filter(Boolean);
        errors.push(
            `nenhum cliente Android para o pacote ${expectedPackage} (encontrados: ${found.join(', ') || 'nenhum'})`
        );
        return errors;
    }
    const oauth = Array.isArray(client.oauth_client) ? client.oauth_client : [];
    // client_type 3 = cliente web: dele o plugin google-services gera o
    // default_web_client_id que o login Google nativo usa como serverClientId.
    if (!oauth.some((o) => o?.client_type === 3 && o?.client_id)) {
        errors.push('sem cliente OAuth web (client_type 3): default_web_client_id não será gerado');
    }
    // client_type 1 = cliente Android, criado ao registrar o SHA-1 da
    // chave de assinatura no app Android do Firebase Console.
    const androidClients = oauth.filter((o) => o?.client_type === 1);
    if (androidClients.length === 0) {
        errors.push('sem cliente OAuth Android (client_type 1): registre o SHA-1 da assinatura no Firebase Console e baixe o google-services.json de novo');
    } else if (!androidClients.some((o) => o?.android_info?.certificate_hash)) {
        errors.push('cliente OAuth Android sem certificate_hash: SHA-1 não registrado no Firebase Console');
    } else if (expectedSha1) {
        // certificate_hash vem sem dois-pontos; SHA esperado pode vir com.
        const norm = (s) => String(s).replace(/[^0-9a-f]/gi, '').toLowerCase();
        const hashes = androidClients.map((o) => norm(o?.android_info?.certificate_hash || ''));
        if (!hashes.includes(norm(expectedSha1))) {
            errors.push('SHA-1 da chave que assina o APK não está registrado neste app Android: registre-o no Firebase Console e baixe o google-services.json de novo');
        }
    }
    return errors;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [, , file, expectedPackage, expectedSha1, expectedProjectId] = process.argv;
    if (!file || !expectedPackage) {
        console.error('Uso: node scripts/check-google-services.mjs <google-services.json> <applicationId>');
        process.exit(2);
    }
    let json;
    try {
        json = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
        console.error(`::error::google-services.json ilegível: ${e.message}`);
        process.exit(1);
    }
    const errors = validateGoogleServices(json, expectedPackage, expectedSha1, expectedProjectId);
    if (errors.length > 0) {
        for (const error of errors) console.error(`::error::google-services.json inválido para login Google: ${error}`);
        process.exit(1);
    }
    console.log(`google-services.json OK para ${expectedPackage}: cliente web e Android (SHA-1) presentes.`);
}
