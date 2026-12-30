/**
 * Preenche `circuits.congregationIds` (e a marca `congregationsTracked`) a partir de
 * `congregations.circuitCode`. As regras só deixam excluir um circuito marcado e com a lista vazia.
 *
 * Por padrão apenas SIMULA. Para gravar, acrescente --apply. Pode ser repetido.
 *   node scripts/backfill-circuit-congregations.mjs --project=<id-do-projeto>
 *   node scripts/backfill-circuit-congregations.mjs --project=<id-do-projeto> --apply
 *
 * Credenciais: GOOGLE_APPLICATION_CREDENTIALS (ou FIRESTORE_EMULATOR_HOST para o emulador).
 * A saída mostra apenas IDs.
 */
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const projectId = process.argv.find(a => a.startsWith('--project='))?.split('=')[1];
const apply = process.argv.includes('--apply');

if (!projectId) {
    console.error('Informe o projeto: --project=<id-do-projeto>');
    process.exit(1);
}

const db = getFirestore(initializeApp({ projectId }), 'default');

const [circuitsSnap, congsSnap] = await Promise.all([db.collection('circuits').get(), db.collection('congregations').get()]);

const batch = db.batch();
console.log(`Projeto: ${projectId} | Circuitos: ${circuitsSnap.size} | Congregações: ${congsSnap.size}`);
for (const circuit of circuitsSnap.docs) {
    const ids = congsSnap.docs.filter(c => c.data().circuitCode === circuit.id).map(c => c.id);
    console.log(`  ${circuit.id}: ${ids.join(', ') || '(vazio)'}`);
    batch.update(circuit.ref, { congregationIds: ids, congregationsTracked: true });
}

if (!apply) {
    console.log('Simulação: nada foi gravado. Use --apply para gravar.');
} else {
    // Circuitos são poucos: cabem num lote
    await batch.commit();
    console.log(`Gravado: ${circuitsSnap.size}.`);
}
