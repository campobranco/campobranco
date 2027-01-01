#!/usr/bin/env node
// Prepara o repositorio F-Droid unico (producao + canario + desenvolvimento
// como tres pacotes no mesmo repo). Cada workflow publica so o seu APK, mas
// o indice e regenerado inteiro: sem buscar o que ja esta publicado, o
// `fdroid update` geraria um indice so com o pacote da vez e os outros dois
// sumiriam do cliente. Este script baixa o APK mais recente de cada outro
// pacote do indice atual (conferindo o SHA-256) e escreve os metadados dos
// tres pacotes, para o indice novo sair com todos.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function selectLatestOtherPackages(index, currentPackage) {
    const selected = [];
    for (const [packageName, versions] of Object.entries(index?.packages ?? {})) {
        if (packageName === currentPackage || !Array.isArray(versions) || versions.length === 0) continue;
        const latest = [...versions].sort((a, b) => (b.versionCode ?? 0) - (a.versionCode ?? 0))[0];
        if (latest?.apkName) selected.push({ packageName, ...latest });
    }
    return selected.sort((a, b) => a.packageName.localeCompare(b.packageName));
}

function yamlScalar(value) {
    return JSON.stringify(String(value));
}

export function metadataYaml({ name, summary, description, repository }) {
    return [
        'Categories:',
        '  - Productivity',
        'License: MIT',
        'AuthorName: Campo Branco',
        `SourceCode: https://github.com/${repository}`,
        `IssueTracker: https://github.com/${repository}/issues`,
        `Changelog: https://github.com/${repository}/blob/main/CHANGELOG.md`,
        `AutoName: ${yamlScalar(name)}`,
        `Summary: ${yamlScalar(summary)}`,
        'Description: |-',
        ...description.split('\n').map((line) => `  ${line}`),
        '',
    ].join('\n');
}

export function packageCatalog(env = process.env) {
    return [
        {
            packageName: env.FDROID_PACKAGE_PRODUCAO || 'com.campobranco.app',
            name: env.FDROID_NAME_PRODUCAO || 'Campo Branco',
            summary: 'Gestao de territorios, visitas e testemunho publico',
            description: [
                'Aplicativo open source e independente para digitalizar a gestao de',
                'territorios, visitas e testemunho publico de congregacoes locais,',
                'com cartoes digitais, links compartilhados, mapas, relatorios e',
                'controle de acesso por privilegio. Cada congregacao pode usar a',
                'instalacao publica ou hospedar a propria copia.',
            ].join('\n'),
        },
        {
            packageName: env.FDROID_PACKAGE_CANARY || 'com.campobranco.app.canary',
            name: env.FDROID_NAME_CANARY || 'Campo Branco Canary',
            summary: 'Canario pre-producao do Campo Branco com dados reais',
            description: 'Versao canario (pre-producao, dados reais) do Campo Branco, para testar antes da producao.',
        },
        {
            packageName: env.FDROID_PACKAGE_DESENVOLVIMENTO || 'com.campobranco.app.dev',
            name: env.FDROID_NAME_DESENVOLVIMENTO || 'Campo Branco Dev',
            summary: 'Desenvolvimento isolado do Campo Branco (banco dev)',
            description: 'Versao de desenvolvimento do Campo Branco, com banco de dados isolado (pode quebrar).',
        },
    ];
}

async function fetchBytes(url) {
    if (url.startsWith('file://')) return readFile(new URL(url));
    const response = await fetch(url);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GET ${url} respondeu ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
}

export async function prepareFdroidRepo({ currentPackage, repoUrl, outDir, env = process.env }) {
    if (!currentPackage) throw new Error('--current (pacote sendo publicado) e obrigatorio');
    if (!repoUrl) throw new Error('--repo-url e obrigatorio');
    const base = repoUrl.replace(/\/$/, '');
    const repoDir = join(outDir, 'repo');
    const metadataDir = join(outDir, 'metadata');
    await mkdir(repoDir, { recursive: true });
    await mkdir(metadataDir, { recursive: true });

    const repository = env.GITHUB_REPOSITORY || 'campobranco/campobranco';
    for (const pkg of packageCatalog(env)) {
        await writeFile(join(metadataDir, `${pkg.packageName}.yml`), metadataYaml({ ...pkg, repository }));
    }

    // Cache-bust: o CDN do GitHub Pages pode servir o indice anterior por
    // minutos e um pacote recem-publicado sumiria do indice regenerado.
    const indexUrl = base.startsWith('file://') ? `${base}/index-v1.json` : `${base}/index-v1.json?_=${Date.now()}`;
    const indexBytes = await fetchBytes(indexUrl);
    if (!indexBytes) {
        console.log('Sem indice F-Droid anterior: primeira publicacao do repositorio.');
        return [];
    }
    const index = JSON.parse(indexBytes.toString('utf8'));
    const preserved = [];
    for (const pkg of selectLatestOtherPackages(index, currentPackage)) {
        const fileName = basename(pkg.apkName);
        if (fileName !== pkg.apkName || !fileName.endsWith('.apk')) {
            throw new Error(`apkName inesperado no indice: ${pkg.apkName}`);
        }
        const apk = await fetchBytes(`${base}/${encodeURIComponent(fileName)}`);
        if (!apk) throw new Error(`APK publicado nao encontrado: ${fileName} (${pkg.packageName})`);
        if (pkg.hashType === 'sha256' && pkg.hash) {
            const actual = createHash('sha256').update(apk).digest('hex');
            if (actual !== pkg.hash) {
                throw new Error(`SHA-256 de ${fileName} nao confere com o indice publicado`);
            }
        }
        await writeFile(join(repoDir, fileName), apk);
        preserved.push({ packageName: pkg.packageName, apkName: fileName, versionName: pkg.versionName });
        console.log(`Preservado no indice: ${pkg.packageName} ${pkg.versionName ?? ''} (${fileName})`);
    }
    return preserved;
}

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 2) {
        const key = argv[i]?.replace(/^--/, '');
        if (!key || argv[i + 1] === undefined) throw new Error(`Argumento invalido: ${argv[i]}`);
        args[key] = argv[i + 1];
    }
    return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const args = parseArgs(process.argv.slice(2));
    prepareFdroidRepo({
        currentPackage: args.current,
        repoUrl: args['repo-url'],
        outDir: args.out || 'fdroid',
    }).catch((error) => {
        console.error(`prepare-fdroid-repo: ${error.message}`);
        process.exit(1);
    });
}
