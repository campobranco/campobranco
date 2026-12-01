/**
 * Sincroniza dados reais do Firestore de produção (.env.campobranco)
 * para o Firestore real de desenvolvimento (.env.development - campobrancodev).
 *
 * Uso:
 *   node scripts/sync-prod-to-dev.mjs <email> <senha>
 *   ou: PROD_EMAIL=... PROD_PASSWORD=... node scripts/sync-prod-to-dev.mjs
 */

import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
    getFirestore,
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

function buildFirebaseConfig(env) {
    return {
        apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
        authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
        projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
        appId: env.NEXT_PUBLIC_FIREBASE_APP_ID,
    };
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
        console.error('Uso: node scripts/sync-prod-to-dev.mjs <email> <senha>');
        process.exit(1);
    }

    const prodEnvPath = path.resolve(process.cwd(), '.env.campobranco');
    const devEnvPath = path.resolve(process.cwd(), '.env.development');

    if (!fs.existsSync(prodEnvPath)) {
        console.error(`Arquivo não encontrado: ${prodEnvPath}`);
        process.exit(1);
    }
    if (!fs.existsSync(devEnvPath)) {
        console.error(`Arquivo não encontrado: ${devEnvPath}`);
        process.exit(1);
    }

    const prodEnv = loadEnvFile(prodEnvPath);
    const devEnv = loadEnvFile(devEnvPath);

    const prodConfig = buildFirebaseConfig(prodEnv);
    const devConfig = buildFirebaseConfig(devEnv);

    const prodApp = initializeApp(prodConfig, 'prod');
    const prodAuth = getAuth(prodApp);
    const prodDb = prodEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID
        ? getFirestore(prodApp, prodEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID)
        : getFirestore(prodApp);

    const devApp = initializeApp(devConfig, 'dev');
    const devAuth = getAuth(devApp);
    const devDb = devEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID
        ? getFirestore(devApp, devEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID)
        : getFirestore(devApp);

    console.log(`Autenticando em ${prodConfig.projectId} como ${email}...`);
    await signInWithEmailAndPassword(prodAuth, email, password);
    console.log(`Autenticado em ${prodConfig.projectId} com sucesso.`);

    console.log(`Autenticando em ${devConfig.projectId} como ${email}...`);
    await signInWithEmailAndPassword(devAuth, email, password);
    console.log(`Autenticado em ${devConfig.projectId} com sucesso.`);

    let totalDocs = 0;

    for (const colName of COLLECTIONS) {
        try {
            const snap = await getDocs(collection(prodDb, colName));
            console.log(`[${colName}] ${snap.size} documentos encontrados.`);
            for (const d of snap.docs) {
                await setDoc(doc(devDb, colName, d.id), d.data());
                totalDocs++;
            }
        } catch (err) {
            console.error(`[${colName}] Erro ao sincronizar:`, err.message);
        }
    }

    console.log(`Concluído! Total de documentos copiados para ${devConfig.projectId}: ${totalDocs}`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Erro fatal:', err);
    process.exit(1);
});
