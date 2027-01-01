
import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load env from .env.development
dotenv.config({ path: path.resolve(__dirname, '.env.development') });

export default defineConfig({
    testDir: './e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    // Um worker só, local e CI: a suíte é pequena e o dev server compilando
    // rotas em paralelo em máquina fraca gera timeout, não cobertura.
    workers: 1,
    reporter: 'html',
    use: {
        baseURL: 'http://localhost:3000',
        // Interface determinística: o app escolhe o idioma pelo navegador.
        locale: 'pt-BR',
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
        },
    ],
    webServer: {
        command: 'npm run dev',
        url: 'http://localhost:3000',
        // Nunca reaproveitar um dev server já de pé: ele pode estar com outra
        // configuração (projeto/banco) e o E2E semeia/afirma no demo-test.
        reuseExistingServer: false,
        // Compilação fria do Next em máquina lenta passa de 120s.
        timeout: 300 * 1000,
        env: {
            FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
            FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
            NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
            NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
            // Projeto fictício do emulador, fixo: o E2E nunca aponta para um
            // projeto real, mesmo com .env.development presente na máquina.
            // Variável já no ambiente do processo vence o arquivo .env do Next.
            NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'demo-test',
            NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'demo-test.firebaseapp.com',
            NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '1234567890',
            NEXT_PUBLIC_FIREBASE_APP_ID: '1:1234567890:web:mockappid',
            NEXT_PUBLIC_FIREBASE_DATABASE_ID: '(default)',
            NEXT_PUBLIC_FIREBASE_API_KEY: 'fake-api-key-for-testing',
            // Sem master no E2E: quem designa/devolve é ancião da congregação.
            NEXT_PUBLIC_MASTER_EMAIL: '',
        },
    },
});
