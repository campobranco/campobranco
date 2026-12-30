/**
 * Preenche `users.circuitCode` a partir do circuito da congregação de cada membro.
 *
 * Por padrão apenas SIMULA. Para gravar, acrescente --apply.
 *   node scripts/backfill-user-circuit-code.mjs --project=<id-do-projeto>
 *   node scripts/backfill-user-circuit-code.mjs --project=<id-do-projeto> --apply
 *
 * Credenciais: GOOGLE_APPLICATION_CREDENTIALS (ou FIRESTORE_EMULATOR_HOST para o emulador).
 * Não altera SC, o e-mail master (NEXT_PUBLIC_MASTER_EMAIL, no ambiente) nem usuários sem congregação. A saída mostra apenas IDs.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.argv.find(a => a.startsWith('--project='))?.split('=')[1];
const apply = process.argv.includes('--apply');
const masterEmail = process.env.NEXT_PUBLIC_MASTER_EMAIL?.trim().toLowerCase();

if (!projectId) {
    console.error('Informe o projeto: --project=<id-do-projeto>');
    process.exit(1);
}

const db = getFirestore(initializeApp({ projectId }), 'default');

const [congsSnap, usersSnap] = await Promise.all([db.collection('congregations').get(), db.collection('users').get()]);
const congs = new Map(congsSnap.docs.map(d => [d.id, d.data()]));

// Circuito gravado só em campo antigo: não adivinha, apenas avisa para corrigir no cadastro
const legacyOnly = [...congs].filter(([, c]) => !c.circuitCode && (c.circuitId || c.circuit)).map(([id]) => id);

const changes = [];
const orphans = [];
for (const d of usersSnap.docs) {
    const u = d.data();
    // 'ADMIN' gravado vale publicador; só o master fica fora
    const isMaster = !!masterEmail && u.email?.trim().toLowerCase() === masterEmail;
    if (!u.congregationId || u.role === 'SC' || isMaster) continue;
    const cong = congs.get(u.congregationId);
    if (!cong) {
        orphans.push(d.id);
        continue;
    }
    if (legacyOnly.includes(u.congregationId)) continue;
    const expected = cong.circuitCode || null;
    if ((u.circuitCode ?? null) !== expected) changes.push({ ref: d.ref, from: u.circuitCode ?? null, to: expected });
}

console.log(`Projeto: ${projectId} | Usuários: ${usersSnap.size} | A atualizar: ${changes.length}`);
for (const c of changes) console.log(`  ${c.ref.id}: ${c.from} -> ${c.to}`);
if (legacyOnly.length) console.log(`Congregações com circuito só em campo antigo (ignoradas): ${legacyOnly.join(', ')}`);
if (orphans.length) console.log(`Usuários apontando para congregação inexistente: ${orphans.join(', ')}`);

if (!apply) {
    console.log('Simulação: nada foi gravado. Use --apply para gravar.');
} else {
    for (let i = 0; i < changes.length; i += 400) {
        const batch = db.batch();
        changes.slice(i, i + 400).forEach(c => batch.update(c.ref, { circuitCode: c.to }));
        await batch.commit();
    }
    console.log(`Gravado: ${changes.length}.`);
}
