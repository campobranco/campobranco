import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

const app = initializeApp({ projectId: 'campobrancodev' });
const db = getFirestore(app, 'default');

async function main() {
    console.log('Atualizando snapshots em shared_lists (_list_current)...');
    const listsSnap = await db.collection('shared_lists').get();
    const currentLists = listsSnap.docs.filter(d => d.id.endsWith('_list_current'));

    let batch = db.batch();
    let opCount = 0;
    let updated = 0;

    for (const listDoc of currentLists) {
        const data = listDoc.data();
        const terrId = data.territoryId;
        if (!terrId) continue;

        const addrSnap = await db.collection('addresses').where('territoryId', '==', terrId).get();
        const snapshot = addrSnap.docs.map(a => ({ id: a.id, ...a.data() }));

        batch.update(listDoc.ref, { snapshot });
        opCount++;
        updated++;

        if (opCount >= 300) {
            await batch.commit();
            batch = db.batch();
            opCount = 0;
        }
    }

    if (opCount > 0) {
        await batch.commit();
    }

    console.log(`Snapshots atualizados em ${updated} listas compartilhadas.`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Erro ao atualizar snapshots:', err);
    process.exit(1);
});
