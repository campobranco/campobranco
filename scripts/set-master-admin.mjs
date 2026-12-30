/**
 * Define o ADMIN (master) desta instalação em `users/{uid}`. Há um único ADMIN.
 *
 * A conta precisa já ter entrado no app (existir no Firebase Authentication).
 * Por padrão apenas SIMULA. Para gravar, acrescente --apply.
 *   node scripts/set-master-admin.mjs --project=<id-do-projeto> --email=<email> [--apply]
 *
 * --replace     remove o acesso do ADMIN anterior, que volta a PUBLICADOR
 * --database=   ID do banco Firestore (padrão: default)
 *
 * Credenciais: Application Default Credentials / GOOGLE_APPLICATION_CREDENTIALS
 * (ou FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST para o emulador).
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const projectId = arg('project');
const email = arg('email')?.trim().toLowerCase();
const apply = process.argv.includes('--apply');
const replace = process.argv.includes('--replace');

function fail(message) {
    console.error(message);
    process.exit(1);
}

if (!projectId || !email) fail('Uso: node scripts/set-master-admin.mjs --project=<id> --email=<email> [--replace] [--apply]');

const app = initializeApp({ projectId });
const db = getFirestore(app, arg('database') || 'default');

const account = await getAuth(app).getUserByEmail(email).catch(error => {
    if (error.code === 'auth/user-not-found') fail('Conta não encontrada no Authentication. Entre no app uma vez com este e-mail e rode de novo.');
    throw error;
});
// Sem verificação, qualquer um poderia ter registrado o seu e-mail antes de você
if (!account.emailVerified) fail('O e-mail desta conta não está verificado. Entre com o Google ou verifique o e-mail antes.');

const userRef = db.collection('users').doc(account.uid);
const [profile, admins] = await Promise.all([userRef.get(), db.collection('users').where('role', '==', 'ADMIN').get()]);
const others = admins.docs.filter(d => d.id !== account.uid);

console.log(`Projeto: ${projectId} | UID: ${account.uid} | Privilégio atual:${profile.data()?.role ?? '(sem perfil)'}`);
if (others.length && !replace) {
    fail(`Já existe outro ADMIN (UID: ${others.map(d => d.id).join(', ')}). Para trocar, acrescente --replace.`);
}
for (const d of others) console.log(`ADMIN anterior ${d.id} passa a PUBLICADOR.`);

if (!apply) {
    console.log('Simulação: nada foi gravado. Use --apply para gravar.');
} else {
    const batch = db.batch();
    const now = FieldValue.serverTimestamp();
    for (const d of others) batch.update(d.ref, { role: 'PUBLICADOR', roles: ['PUBLICADOR'], updatedAt: now });
    batch.set(userRef, {
        role: 'ADMIN',
        roles: ['ADMIN'],
        updatedAt: now,
        ...(profile.exists ? {} : {
            name: account.displayName || email.split('@')[0],
            email,
            congregationId: null,
            createdAt: now
        })
    }, { merge: true });
    await batch.commit();
    console.log('Gravado: esta conta é o ADMIN da instalação.');
}
