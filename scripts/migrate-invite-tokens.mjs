/**
 * Move `congregations/{id}.inviteToken` para `invites/{token}`, mantendo os links já enviados.
 * Rodar uma vez, junto com a publicação das regras.
 *
 * Por padrão apenas SIMULA. Para gravar, acrescente --apply.
 *   node scripts/migrate-invite-tokens.mjs --project=<id-do-projeto> [--database=<id>] [--apply]
 *
 * Credenciais: Application Default Credentials / GOOGLE_APPLICATION_CREDENTIALS
 * (ou FIRESTORE_EMULATOR_HOST para o emulador).
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const projectId = arg('project');
const apply = process.argv.includes('--apply');

if (!projectId) {
    console.error('Uso: node scripts/migrate-invite-tokens.mjs --project=<id> [--database=<id>] [--apply]');
    process.exit(1);
}

const app = initializeApp({ projectId });
const db = getFirestore(app, arg('database') || 'default');

const congregations = await db.collection('congregations').get();
let count = 0;

for (const cong of congregations.docs) {
    const token = cong.data().inviteToken;
    if (token === undefined) continue;
    count++;
    if (!apply) continue;

    const batch = db.batch();
    if (token) {
        batch.set(db.collection('invites').doc(token), { congregationId: cong.id, createdAt: FieldValue.serverTimestamp() });
    }
    batch.update(cong.ref, { inviteToken: FieldValue.delete() });
    await batch.commit();
}

console.log(apply
    ? `${count} convite(s) movido(s).`
    : `Simulação: ${count} congregação(ões) com convite a mover. Use --apply para gravar.`);
