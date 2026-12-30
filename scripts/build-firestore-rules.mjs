/**
 * Gera `firestore.generated.rules` a partir de `firestore.rules`, gravando o e-mail master
 * desta instalação (NEXT_PUBLIC_MASTER_EMAIL, do ambiente ou dos arquivos .env do Next).
 *
 * O `firebase deploy` roda este script sozinho (predeploy em firebase.json).
 *   node scripts/build-firestore-rules.mjs              # deploy: falha sem um e-mail válido
 *   node scripts/build-firestore-rules.mjs --emulator   # local: sem e-mail, não existe master
 *
 * --out=<arquivo>   destino alternativo (usado pelos testes)
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';

const PLACEHOLDER = '__MASTER_EMAIL__';
const root = fileURLToPath(new URL('..', import.meta.url));
const emulator = process.argv.includes('--emulator');
const out = process.argv.find(a => a.startsWith('--out='))?.slice('--out='.length);
const target = resolve(root, out ?? 'firestore.generated.rules');

// Mesma precedência de arquivos .env que o build do app usa, para tela e regras concordarem
nextEnv.loadEnvConfig(root, emulator, { info: () => {}, error: console.error });
const email = (process.env.NEXT_PUBLIC_MASTER_EMAIL ?? '').trim().toLowerCase();

function fail(message) {
    // Uma geração antiga não pode sobrar para ser publicada
    rmSync(target, { force: true });
    console.error(message);
    process.exit(1);
}

// O valor entra numa string das regras: só caracteres de e-mail. Nunca é impresso.
const valid = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email);
if (email && !valid) fail('NEXT_PUBLIC_MASTER_EMAIL não é um e-mail válido. Regras não geradas.');
if (!email && !emulator) {
    fail('NEXT_PUBLIC_MASTER_EMAIL não definida. Regras não geradas (no GitHub Actions, defina a variável de repositório MASTER_EMAIL).');
}

const source = readFileSync(resolve(root, 'firestore.rules'), 'utf8');
if (source.split(PLACEHOLDER).length !== 2) fail(`firestore.rules deve conter ${PLACEHOLDER} exatamente uma vez.`);

writeFileSync(target, email ? source.replace(PLACEHOLDER, () => email) : source);
console.log(email ? 'Regras geradas com o e-mail master.' : 'Regras geradas sem master (emulador).');
