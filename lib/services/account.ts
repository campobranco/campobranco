// Exclusão da própria conta: decisão individual, sem apagar nem anonimizar os registros da congregação.
import {
    arrayRemove, collection, deleteDoc, doc, getDoc, getDocsFromServer, query,
    serverTimestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isMasterEmail } from '@/lib/rbac';

const DELETION_KEY = 'accountBeingDeleted';
const DELETION_TTL_MS = 2 * 60 * 1000;
let deletingUid: string | null = null;

/**
 * Entre apagar o perfil e apagar o login a conta ainda está autenticada: sem este aviso o
 * AuthContext (nesta aba e nas outras do navegador) recriaria o perfil que acabou de sair.
 * A marca em localStorage vence sozinha para não travar a conta se a aba for fechada no meio.
 */
export function isAccountBeingDeleted(uid: string): boolean {
    if (deletingUid === uid) return true;
    const [markedUid, at] = (storage()?.getItem(DELETION_KEY) || '').split(':');
    return markedUid === uid && Date.now() - Number(at) < DELETION_TTL_MS;
}

// Fora do navegador não há armazenamento (há ambientes em que o objeto existe sem os métodos)
const storage = () =>
    typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function' ? localStorage : null;

function markDeletion(uid: string | null) {
    deletingUid = uid;
    if (uid) storage()?.setItem(DELETION_KEY, `${uid}:${Date.now()}`);
    else storage()?.removeItem(DELETION_KEY);
}

export interface OwnAccount {
    uid: string;
    email?: string | null;
    displayName?: string | null;
}

const millis = (value: any): number =>
    value?.toMillis ? value.toMillis() : value ? new Date(value).getTime() : 0;

const ignore = (codes: string[]) => (error: any) => {
    if (!codes.includes(error?.code)) throw error;
};

/** Cartão que alguém ainda pode trabalhar: ativo, no prazo e que não é registro manual da S-13 */
const isLiveCard = (card: any) =>
    card.title !== 'Registro Manual' && card.status === 'active' &&
    (!card.expiresAt || millis(card.expiresAt) > Date.now());

/**
 * Libera o cartão para outra pessoa pegar. A designação de quem sai fica num registro à parte,
 * com o nome e sem data de conclusão, para a S-13 e o histórico do território.
 */
async function releaseCard(cardId: string, card: any, uid: string, name: string) {
    const copied = Object.fromEntries(
        ['congregationId', 'type', 'title', 'items', 'createdAt', 'assignedAt']
            .filter(field => card[field] !== undefined)
            .map(field => [field, card[field]])
    );
    const batch = writeBatch(db);
    batch.set(doc(db, 'shared_lists', `${cardId}__left_${uid}_${Date.now()}`), {
        ...copied,
        releasedFrom: cardId,
        assignedTo: null,
        assignedName: card.assignedName || name,
        status: 'expired',
        expiresAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'shared_lists', cardId), {
        assignedTo: null,
        assignedName: null,
        updatedAt: serverTimestamp(),
    });
    await batch.commit();

    // Escrita sem leitura: quem já não tem vínculo não lê o território, mas pode sair dele
    for (const territoryId of card.items || []) {
        await updateDoc(doc(db, 'territories', territoryId), {
            assignedToUsers: arrayRemove(uid),
            assignedTo: null,
            updatedAt: serverTimestamp(),
        }).catch(ignore(['permission-denied', 'not-found']));
    }
}

/** Check-in do testemunho público é presença, não histórico: sai junto com a conta */
async function leaveWitnessingPoints(congregationId: string, uid: string) {
    const points = await getDocsFromServer(query(
        collection(db, 'witnessing_points'), where('congregationId', '==', congregationId)
    ));
    for (const point of points.docs) {
        const before: any[] = point.data().activeUsers || [];
        const after = before.filter(active => active.uid !== uid);
        if (after.length === before.length) continue;
        await updateDoc(point.ref, {
            activeUsers: after,
            status: after.length > 0 ? 'OCCUPIED' : 'AVAILABLE',
        });
    }
}

export const MASTER_ACCOUNT_MESSAGE =
    'A conta do administrador master não é excluída pelo app. Para trocar o master, altere o e-mail no ambiente da instalação.';

/**
 * Exclui a conta de quem está logado. O uid vem sempre da sessão: não há como apontar outra pessoa.
 * Qualquer falha antes de apagar o perfil interrompe tudo, para nenhum registro ficar sem nome.
 */
export async function deleteOwnAccount(account: OwnAccount, deleteLogin: () => Promise<void>) {
    const { uid } = account;
    // Antes de qualquer escrita: a troca de master é pelo env
    if (isMasterEmail(account.email)) throw new Error(MASTER_ACCOUNT_MESSAGE);
    const userRef = doc(db, 'users', uid);
    const profile: any = (await getDoc(userRef)).data() || {};
    const name: string = profile.name || account.displayName || account.email?.split('@')[0] || 'Publicador';

    // Visitas antigas sem nome gravado dependiam do perfil para exibir quem registrou
    const visits = await getDocsFromServer(query(collection(db, 'visits'), where('userId', '==', uid)));
    for (const visit of visits.docs) {
        const data = visit.data();
        if (data.publisherName || data.userName) continue;
        await updateDoc(visit.ref, { publisherName: name, userName: name });
    }

    const cards = await getDocsFromServer(query(collection(db, 'shared_lists'), where('assignedTo', '==', uid)));
    for (const card of cards.docs) {
        const data = card.data();
        if (isLiveCard(data)) await releaseCard(card.id, data, uid, name);
        // Registro encerrado continua como está; só ganha o nome se não tiver
        else if (!data.assignedName) await updateDoc(card.ref, { assignedName: name });
    }

    if (profile.circuitId) {
        const circuit = await getDoc(doc(db, 'circuits', profile.circuitId));
        if (circuit.data()?.overseerId === uid) {
            await updateDoc(circuit.ref, {
                overseerId: null,
                overseerName: null,
                overseerEmail: null,
                updatedAt: serverTimestamp(),
            });
        }
    }

    if (profile.congregationId) {
        // O check-in vence sozinho em 5 horas: não impede a exclusão
        await leaveWitnessingPoints(profile.congregationId, uid)
            .catch(error => console.warn('[ACCOUNT] Check-in de testemunho não removido:', error));
    }

    markDeletion(uid);
    try {
        await deleteDoc(userRef);
        await deleteLogin();
    } catch (error) {
        markDeletion(null);
        throw error;
    }
}
