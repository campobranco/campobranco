/**
 * Gera `firestore.generated.rules` e `storage.generated.rules` a partir das regras versionadas,
 * gravando o e-mail master desta instalação (NEXT_PUBLIC_MASTER_EMAIL, do ambiente ou dos
 * arquivos .env do Next).
 *
 * O `firebase deploy` roda este script sozinho (predeploy em firebase.json e firebase.storage.json).
 *   node scripts/build-firestore-rules.mjs              # deploy: falha sem um e-mail válido
 *   node scripts/build-firestore-rules.mjs --emulator   # local: sem e-mail, não existe master
 *
 * --rules=<firestore|storage>   gera só essas regras
 * --out=<arquivo>               destino alternativo de um único arquivo (testes); sem --rules, firestore
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';

const PLACEHOLDER = '__MASTER_EMAIL__';
const root = fileURLToPath(new URL('..', import.meta.url));
const emulator = process.argv.includes('--emulator');
const option = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = option('out');
const only = option('rules') ?? (out ? 'firestore' : undefined);
if (only && !['firestore', 'storage'].includes(only)) {
    console.error('--rules deve ser firestore ou storage.');
    process.exit(1);
}
const builds = (only ? [only] : ['firestore', 'storage']).map(name => ({
    source: `${name}.rules`,
    target: resolve(root, out ?? `${name}.generated.rules`),
}));

// Mesma precedência de arquivos .env que o build do app usa, para tela e regras concordarem
nextEnv.loadEnvConfig(root, emulator, { info: () => {}, error: console.error });
const email = (process.env.NEXT_PUBLIC_MASTER_EMAIL ?? '').trim().toLowerCase();

function fail(message) {
    // Uma geração antiga não pode sobrar para ser publicada
    for (const { target } of builds) rmSync(target, { force: true });
    console.error(message);
    process.exit(1);
}

// O valor entra numa string das regras: só caracteres de e-mail. Nunca é impresso.
const valid = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email);
if (email && !valid) fail('NEXT_PUBLIC_MASTER_EMAIL não é um e-mail válido. Regras não geradas.');
if (!email && !emulator) {
    fail('NEXT_PUBLIC_MASTER_EMAIL não definida. Regras não geradas (no GitHub Actions, defina a variável de repositório MASTER_EMAIL).');
}

// Todas as fontes são conferidas antes de gravar: não sobra geração pela metade
const contents = builds.map(({ source, target }) => {
    const text = readFileSync(resolve(root, source), 'utf8');
    if (text.split(PLACEHOLDER).length !== 2) fail(`${source} deve conter ${PLACEHOLDER} exatamente uma vez.`);
    return { target, text: email ? text.replace(PLACEHOLDER, () => email) : text };
});

for (const { target, text } of contents) writeFileSync(target, text);
console.log(email ? 'Regras geradas com o e-mail master.' : 'Regras geradas sem master (emulador).');
