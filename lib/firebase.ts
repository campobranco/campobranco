/**
 * CONFIGURAÇÃO FIREBASE - CAMPO BRANCO
 * Centraliza a inicialização do Firebase e persistência de dados.
 * O projeto é configurado via variáveis de ambiente (.env.production / .env.development).
 */

import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, Auth, setPersistence, browserLocalPersistence, connectAuthEmulator } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, getFirestore, Firestore, connectFirestoreEmulator } from 'firebase/firestore';
import { FIREBASE_CONFIG, FIRESTORE_DATABASE_ID } from './config';

// Inicializa o app apenas uma vez (evita duplicatas em hot-reload do Next.js)
const app: FirebaseApp = !getApps().length ? initializeApp(FIREBASE_CONFIG) : getApp();

// Exporta instância do Auth (compatível com cliente, SSR e Node/Jest)
const auth: Auth = getAuth(app);

// Conecta o Auth ao emulador local apenas fora de produção (dev/test)
if (process.env.NODE_ENV !== 'production') {
    const authEmulatorHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
    if (authEmulatorHost) {
        connectAuthEmulator(auth, `http://${authEmulatorHost}`, { disableWarnings: true });
    }
}

// Configura persistência local exclusivamente no ambiente do navegador
if (typeof window !== 'undefined') {
    setPersistence(auth, browserLocalPersistence).catch((err) => {
        console.error('[FIREBASE] Erro ao configurar persistência:', err);
    });
}

// Configura Firestore com cache persistente multi-aba no cliente (browser/WebView) e padrão no SSR
let db: Firestore;
if (typeof window !== 'undefined') {
    db = initializeFirestore(app, {
        localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
        })
    }, FIRESTORE_DATABASE_ID);
} else {
    db = getFirestore(app, FIRESTORE_DATABASE_ID);
}

// Conecta o Firestore ao emulador local apenas fora de produção (dev/test)
const firestoreEmulatorHost = process.env.FIRESTORE_EMULATOR_HOST || process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST;
if (process.env.NODE_ENV !== 'production' && firestoreEmulatorHost) {
    const [host, port] = firestoreEmulatorHost.split(':');
    connectFirestoreEmulator(db, host, parseInt(port, 10));
}

import { getStorage, FirebaseStorage } from 'firebase/storage';

// Initialize Firebase Storage
const storage: FirebaseStorage = getStorage(app);

export { app, auth, db, storage };
