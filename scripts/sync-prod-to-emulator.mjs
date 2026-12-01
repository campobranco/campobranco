/**
 * Sincroniza dados reais do Firestore de produção (usando .env.campobranco + login de admin)
 * para o emulador local do Firestore (localhost:8080).
 *
 * Uso:
 *   node scripts/sync-prod-to-emulator.mjs <email> <senha>
 *   ou: PROD_EMAIL=... PROD_PASSWORD=... node scripts/sync-prod-to-emulator.mjs
 */

import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
    getFirestore,
    connectFirestoreEmulator,
    collection,
    getDocs,
    doc,
    setDoc,
} from 'firebase/firestore';

function loadEnvFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const env = {};
    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        env[key] = val;
    }
    return env;
}

const COLLECTIONS = [
    'congregations',
    'users',
    'cities',
    'territories',
    'addresses',
    'shared_lists',
    'visits',
    'witnessing_points',
    'circuits',
];

async function main() {
    const email = process.argv[2] || process.env.PROD_EMAIL;
    const password = process.argv[3] || process.env.PROD_PASSWORD;

    if (!email || !password) {
        console.error('Uso: node scripts/sync-prod-to-emulator.mjs <email> <senha>');
        process.exit(1);
    }

    const envPath = path.resolve(process.cwd(), '.env.campobranco');
    if (!fs.existsSync(envPath)) {
        console.error(`Arquivo não encontrado: ${envPath}`);
        process.exit(1);
    }

    const env = loadEnvFile(envPath);
    const prodConfig = {
        apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
        authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
        projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
        appId: env.NEXT_PUBLIC_FIREBASE_APP_ID,
    };

    const prodApp = initializeApp(prodConfig, 'prod');
    const prodAuth = getAuth(prodApp);
    const prodDb = env.NEXT_PUBLIC_FIREBASE_DATABASE_ID
        ? getFirestore(prodApp, env.NEXT_PUBLIC_FIREBASE_DATABASE_ID)
        : getFirestore(prodApp);

    console.log(`Autenticando em ${prodConfig.projectId} como ${email}...`);
    await signInWithEmailAndPassword(prodAuth, email, password);
    console.log('Autenticado com sucesso.');

    const localApp = initializeApp({ projectId: 'campobrancodev' }, 'local');
    const localDb = getFirestore(localApp);
    connectFirestoreEmulator(localDb, '127.0.0.1', 8080);

    let totalDocs = 0;

    for (const colName of COLLECTIONS) {
        try {
            const snap = await getDocs(collection(prodDb, colName));
            console.log(`[${colName}] ${snap.size} documentos encontrados.`);
            for (const d of snap.docs) {
                await setDoc(doc(localDb, colName, d.id), d.data());
                totalDocs++;
            }
        } catch (err) {
            console.warn(`[${colName}] Erro ao ler/copiar: ${err.message}`);
        }
    }

    console.log(`Concluído! Total de documentos copiados para o emulador local: ${totalDocs}`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Erro fatal:', err);
    process.exit(1);
});
