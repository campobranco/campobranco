/**
 * Acesso direto ao Firebase Emulator (Firestore + Auth) para o E2E.
 *
 * Por que o próprio teste semeia: no CI a ordem é `seed:integration` →
 * `test:integration` → `test:e2e`, e a suíte de integração limpa o banco
 * `demo-test` antes de cada teste — quando o E2E roda, o seed já foi apagado.
 * Semear aqui (idempotente, fixture própria por fluxo) deixa o teste verde
 * no CI, local com `emulators:exec` e em retry, sem depender da ordem.
 *
 * `Authorization: Bearer owner` é o bypass documentado do emulador: ignora as
 * regras só no emulador, nunca vale em produção.
 */

export const FIRESTORE_EMULATOR = 'http://127.0.0.1:8080';
export const AUTH_EMULATOR = 'http://127.0.0.1:9099';
export const EMULATOR_PROJECT = 'demo-test';

const DOCS_BASE = `${FIRESTORE_EMULATOR}/v1/projects/${EMULATOR_PROJECT}/databases/(default)/documents`;

/** Emulador de pé? Qualquer resposta HTTP conta; só falha de rede é "fora". */
export async function emulatorAvailable(): Promise<{ ok: boolean; reason: string }> {
    for (const [name, url] of [['Firestore', FIRESTORE_EMULATOR], ['Auth', AUTH_EMULATOR]] as const) {
        try {
            await fetch(url, { signal: AbortSignal.timeout(3000) });
        } catch {
            return { ok: false, reason: `emulador ${name} não responde em ${url}` };
        }
    }
    return { ok: true, reason: '' };
}

type FieldValue =
    | string
    | boolean
    | null
    | Date
    | string[]
    | { [key: string]: FieldValue };

function encodeValue(value: FieldValue): Record<string, unknown> {
    if (value === null) return { nullValue: null };
    if (typeof value === 'string') return { stringValue: value };
    if (typeof value === 'boolean') return { booleanValue: value };
    if (value instanceof Date) return { timestampValue: value.toISOString() };
    if (Array.isArray(value)) {
        return { arrayValue: { values: value.map(encodeValue) } };
    }
    return { mapValue: { fields: encodeFields(value) } };
}

function encodeFields(data: Record<string, FieldValue>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, encodeValue(v)]));
}

function decodeValue(value: any): unknown {
    if (!value || typeof value !== 'object') return value;
    if ('stringValue' in value) return value.stringValue;
    if ('booleanValue' in value) return value.booleanValue;
    if ('nullValue' in value) return null;
    if ('timestampValue' in value) return value.timestampValue;
    if ('integerValue' in value) return Number(value.integerValue);
    if ('doubleValue' in value) return value.doubleValue;
    if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decodeValue);
    if ('mapValue' in value) return decodeFields(value.mapValue.fields ?? {});
    return value;
}

function decodeFields(fields: Record<string, any>): Record<string, unknown> {
    return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));
}

async function emulatorFetch(path: string, init: RequestInit): Promise<Response> {
    return fetch(`${DOCS_BASE}/${path}`, {
        ...init,
        headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    });
}

/** Cria/substitui o documento inteiro (seed idempotente). */
export async function setDoc(path: string, data: Record<string, FieldValue>): Promise<void> {
    const res = await emulatorFetch(path, {
        method: 'PATCH',
        body: JSON.stringify({ fields: encodeFields(data) }),
    });
    if (!res.ok) throw new Error(`seed ${path} falhou: ${res.status} ${await res.text()}`);
}

export async function deleteDoc(path: string): Promise<void> {
    const res = await emulatorFetch(path, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
        throw new Error(`limpeza ${path} falhou: ${res.status} ${await res.text()}`);
    }
}

/** Documento decodificado, ou null se não existir. */
export async function getDoc(path: string): Promise<Record<string, unknown> | null> {
    const res = await emulatorFetch(path, { method: 'GET' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`leitura ${path} falhou: ${res.status} ${await res.text()}`);
    const body = await res.json();
    return decodeFields(body.fields ?? {});
}

/**
 * Usuário de e-mail/senha no Auth Emulator, idempotente: cria na primeira
 * vez, entra nas seguintes (retry). Devolve o uid para semear `users/{uid}`.
 */
export async function ensureAuthUser(email: string, password: string): Promise<string> {
    const call = async (action: string) => {
        const res = await fetch(
            `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:${action}?key=fake-api-key`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password, returnSecureToken: true }),
            },
        );
        return { ok: res.ok, body: await res.json().catch(() => ({})) };
    };

    const signUp = await call('signUp');
    if (signUp.ok) return signUp.body.localId as string;
    if (signUp.body?.error?.message !== 'EMAIL_EXISTS') {
        throw new Error(`criar usuário ${email} no emulador falhou: ${JSON.stringify(signUp.body)}`);
    }
    const signIn = await call('signInWithPassword');
    if (!signIn.ok) {
        throw new Error(`entrar como ${email} no emulador falhou: ${JSON.stringify(signIn.body)}`);
    }
    return signIn.body.localId as string;
}
