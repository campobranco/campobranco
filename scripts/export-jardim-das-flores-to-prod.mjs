/**
 * Exporta visits e shared_lists da congregação google-play-review-demo
 * de campobrancodev (.env.development) para campo-branco (.env.campobranco).
 */

import fs from 'fs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
    getFirestore,
    collection,
    getDocs,
    query,
    where,
    doc,
    setDoc,
    deleteDoc,
} from 'firebase/firestore';

const CONG_ID = 'google-play-review-demo';
const EMAIL = process.argv[2] || process.env.SEED_EMAIL;
const PASSWORD = process.argv[3] || process.env.SEED_PASSWORD;

if (!EMAIL || !PASSWORD) {
    console.error('Informe as credenciais: argumentos <email> <senha> ou SEED_EMAIL e SEED_PASSWORD.');
    process.exit(1);
}

function loadEnv(filePath) {
    return Object.fromEntries(
        fs.readFileSync(filePath, 'utf8')
            .split(/\r?\n/)
            .filter(l => l && !l.startsWith('#') && l.includes('='))
            .map(l => {
                const i = l.indexOf('=');
                return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')];
            })
    );
}

const devEnv = loadEnv('.env.development');
const prodEnv = loadEnv('.env.campobranco');

const devApp = initializeApp({
    apiKey: devEnv.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: devEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: devEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
}, 'dev');

const prodApp = initializeApp({
    apiKey: prodEnv.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: prodEnv.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: prodEnv.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
}, 'prod');

await signInWithEmailAndPassword(getAuth(devApp), EMAIL, PASSWORD);
await signInWithEmailAndPassword(getAuth(prodApp), EMAIL, PASSWORD);

const devDb = getFirestore(devApp, devEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID);
const prodDb = getFirestore(prodApp, prodEnv.NEXT_PUBLIC_FIREBASE_DATABASE_ID);

for (const colName of ['visits', 'shared_lists']) {
    const prodOld = await getDocs(query(collection(prodDb, colName), where('congregationId', '==', CONG_ID)));
    for (const d of prodOld.docs) {
        await deleteDoc(doc(prodDb, colName, d.id));
    }
    const devSnap = await getDocs(query(collection(devDb, colName), where('congregationId', '==', CONG_ID)));
    for (const d of devSnap.docs) {
        await setDoc(doc(prodDb, colName, d.id), d.data());
    }
    console.log(`[${colName}] Removidos ${prodOld.size} antigos e exportados ${devSnap.size} registros para campo-branco.`);
}

console.log(`Exportação concluída para ${CONG_ID} em campo-branco!`);
process.exit(0);
