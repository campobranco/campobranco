// lib/services/shared_lists.ts
// Serviço de cliente para gestão de listas compartilhadas (designações)
// Substitui as APIs /api/shared_lists/* para compatibilidade com plano Spark

import { 
    collection, 
    doc, 
    getDoc,
    getDocs, 
    updateDoc, 
    deleteDoc, 
    query, 
    where, 
    limit,
    serverTimestamp,
    writeBatch,
    runTransaction,
    Timestamp,
    DocumentReference
} from 'firebase/firestore';
import { auth, db } from '@/lib/firebase';
import { canAssignTerritory, canReturnTerritory } from '../domain/territoryRules';
import { isClosedCard } from '../rbac';
import { logActivity } from './audit_logs';
import { linkToCardCongregation } from './membership';
import { studentSafeStatus } from '../domain/addressMarks';

const LISTS_TABLE = 'shared_lists';
const SNAPSHOTS_TABLE = 'shared_list_snapshots';
const VISITS_TABLE = 'visits';

const POST_RETURN_READONLY_HOURS = 24;
const AUTO_RETURN_FETCH_LIMIT = 50;
const AUTO_RETURN_BATCH_SIZE = 5;
const PURGE_FETCH_LIMIT = 30;
const PURGE_BATCH_CONCURRENCY = 5;
const FIRESTORE_BATCH_LIMIT = 400;

function generateShareToken(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
    }
    return Math.random().toString(36).slice(2, 12);
}

function stripUndefinedFields<T extends Record<string, any>>(obj: T): Record<string, any> {
    const clean: Record<string, any> = {};
    Object.keys(obj).forEach((key) => {
        if (obj[key] !== undefined) {
            clean[key] = obj[key];
        }
    });
    return clean;
}

// O snapshot é lido sem login: quem visitou, quando e o que anotou ficam só no
// endereço e nas visitas, que exigem conta.
const VISIT_HISTORY_FIELDS = [
    'notes', 'visit_notes', 'lastVisitedAt', 'last_visited_at',
    'lastVisitedBy', 'last_visited_by', 'revisitingBy', 'linkProof', 'doNotVisitVisitId',
];

function withoutVisitHistory(address: Record<string, any>): Record<string, any> {
    const clean = { ...address };
    VISIT_HISTORY_FIELDS.forEach((field) => delete clean[field]);
    return clean;
}

function getTimestampMs(val: any): number {
    if (!val) return 0;
    if (typeof val === 'number') return val;
    if (val instanceof Date || typeof val.getTime === 'function') {
        return val.getTime();
    }
    if (typeof val === 'string') {
        const parsed = new Date(val).getTime();
        return isNaN(parsed) ? 0 : parsed;
    }
    if (typeof val.toDate === 'function') {
        try {
            return val.toDate().getTime();
        } catch {
            return 0;
        }
    }
    if (typeof val.seconds === 'number') {
        return val.seconds * 1000;
    }
    return 0;
}

// O cartão é reaproveitado (mesmo ID) a cada designação: só contam as visitas a partir da atual
function visitsOfCurrentCycle<T extends { createdAt?: any }>(visits: T[], list: any): T[] {
    const assignedTime = getTimestampMs(list.assignedAt || list.createdAt);
    if (assignedTime <= 0) return visits;
    // Tolerância de 5 segundos para eventuais diferenças no relógio de atribuição do servidor
    return visits.filter(v => {
        const vTime = getTimestampMs(v.createdAt);
        return vTime === 0 || vTime >= assignedTime - 5000;
    });
}

/**
 * Retratos de endereço cujo status não bate com as visitas do ciclo atual. Sem visita no ciclo,
 * volta a 'none'. "Não visitar" é marcação do endereço e fica. Com \`complete\` falso (visitas
 * vindas do cache, possivelmente parciais) nada é zerado.
 */
function outdatedAddressStatuses<T extends { data: () => any; id: string }>(
    snapshotDocs: T[],
    cycleVisits: any[],
    complete: boolean
): { snapDoc: T; itemId: string; status: string }[] {
    const latestByAddress = pickLatestVisitByAddress(cycleVisits.filter(v => v.status));
    return snapshotDocs.flatMap((snapDoc) => {
        const snapData = snapDoc.data() as any;
        if (snapData.type !== 'address' && snapData.data?.street === undefined) return [];

        const itemId = snapData.itemId || snapDoc.id;
        const current = snapData.data?.visitStatus || 'none';
        const status = studentSafeStatus(snapData.data, latestByAddress.get(itemId)?.status || (complete ? 'none' : current));
        return current === 'doNotVisit' || current === status ? [] : [{ snapDoc, itemId, status }];
    });
}

// Mesma conta da tela de cobertura: endereços ativos do cartão, e todo status além de 'none'
// (inclusive "não visitar") conta. Sem endereço, undefined: o progresso gravado não muda.
function coverageProgress(addresses: Map<string, any>, territoryIds: string[]): number | undefined {
    const active = Array.from(addresses.values())
        .filter(a => a.isActive !== false && territoryIds.includes(a.territoryId));
    if (active.length === 0) return undefined;
    const processed = active.filter(a => a.visitStatus && a.visitStatus !== 'none').length;
    return Math.round((processed / active.length) * 100);
}

function coerceToArrays(territory: any): {
    activeLinkIds: string[];
    assignedToUsers: string[];
} {
    return {
        activeLinkIds: territory.activeLinkIds || 
                      (territory.activeLinkId ? [territory.activeLinkId] : []),
        assignedToUsers: territory.assignedToUsers || 
                        (territory.assignedTo ? [territory.assignedTo] : [])
    };
}

export const DEFAULT_LINK_HOURS = 30 * 24;

export const VALID_SHARED_LIST_TYPES = ['territory', 'LIST_CARDS'] as const;

export async function createSharedList(data: {
    title: string;
    type: 'territory' | 'LIST_CARDS';
    items: string[];
    congregationId: string;
    assignedTo: string;
    assignedName: string;
    // Sem informar: 30 dias. Nunca expira só com null, escolhido de propósito
    expiresInHours?: number | null;
    territories?: any[];
}) {
    if (!data.title || !data.title.trim()) {
        throw new Error('Título da lista compartilhada é obrigatório.');
    }
    if (!data.type || !VALID_SHARED_LIST_TYPES.includes(data.type as any)) {
        throw new Error(`Tipo de lista compartilhada inválido: '${data.type}'. Use: ${VALID_SHARED_LIST_TYPES.join(', ')}`);
    }
    if (!data.congregationId || !data.congregationId.trim()) {
        throw new Error('ID da congregação é obrigatório.');
    }
    if (!data.items || !Array.isArray(data.items) || data.items.length === 0) {
        throw new Error('Lista de itens compartilhados não pode estar vazia.');
    }
    // O cartão é da congregação do território: quem gera (ex.: o SC numa congregação
    // do circuito) não carimba a própria congregação nem mistura territórios de outra
    if (data.territories?.some((t: any) => t.congregationId && t.congregationId !== data.congregationId)) {
        throw new Error('Os territórios selecionados são de congregações diferentes. Gere um link para cada congregação.');
    }

    try {
        // PRE-FETCH: Lemos dados que não exigem bloqueio (Endereços) fora do retry loop
        let addressesDocs: any[] = [];
        if (data.type === 'territory' && data.territories && Array.isArray(data.territories)) {
            const territoryIds = data.territories.map((t: any) => t.id);
            if (territoryIds.length > 0) {
                const chunks = [];
                for (let i = 0; i < territoryIds.length; i += 30) {
                    chunks.push(territoryIds.slice(i, i + 30));
                }
                for (const chunk of chunks) {
                    // Filtrar pela congregação: sem isso a regra não prova a leitura do
                    // SC sem congregação no perfil (canReadField depende do campo)
                    const addrQ = query(collection(db, 'addresses'),
                        where('congregationId', '==', data.congregationId),
                        where('territoryId', 'in', chunk));
                    const addrSnap = await getDocs(addrQ);
                    addressesDocs.push(...addrSnap.docs);
                }
            }
        }

        // Cidade de cada território no retrato: quem abre o link sem login não
        // lê a coleção cities, e sem a cidade o mapa não tem centro certo
        // (notes do território é a descrição do cartão, não a cidade).
        // Falha aqui não bloqueia o link: a cidade da congregação é o reserva.
        let territoriesWithCity: any[] = data.territories || [];
        if (data.type === 'territory' && data.territories && Array.isArray(data.territories)) {
            const cityIds = Array.from(new Set(data.territories.map((t: any) => t.cityId).filter(Boolean)));
            const cityById = new Map<string, any>();
            await Promise.all(cityIds.map(async (cityId: string) => {
                try {
                    const citySnap = await getDoc(doc(db, 'cities', cityId));
                    if (citySnap.exists()) cityById.set(cityId, citySnap.data());
                } catch (cityErr) {
                    console.warn('[createSharedList] Cidade do território não lida para o retrato:', cityErr);
                }
            }));
            territoriesWithCity = data.territories.map((t: any) => {
                const city = t.cityId ? cityById.get(t.cityId) : null;
                if (!city) return t;
                return {
                    ...t,
                    ...stripUndefinedFields({
                        cityName: city.name || undefined,
                        cityUf: city.uf || undefined,
                        parentCity: city.parentCity || undefined,
                        cityLat: typeof city.lat === 'number' ? city.lat : undefined,
                        cityLng: typeof city.lng === 'number' ? city.lng : undefined,
                    }),
                };
            });
        }

        const sortedTerritoryIds = [...data.items].sort();
        const businessKey = sortedTerritoryIds.join('_');
        const listRef = doc(db, 'shared_lists', businessKey);

        const hours = data.expiresInHours === undefined ? DEFAULT_LINK_HOURS : data.expiresInHours;
        const expiresAt = hours ? new Date(Date.now() + hours * 60 * 60 * 1000) : null;
        const ttlTimestamp = expiresAt ? Timestamp.fromDate(expiresAt) : null;

        // Retrato do que o link mostra: territórios e endereços, sem histórico de visitas
        const snapshotItems = data.type === 'territory' && data.territories && Array.isArray(data.territories)
            ? [
                ...territoriesWithCity.map((t: any) => ({
                    itemId: t.id, type: 'territory', data: { ...t, visitStatus: 'none' }
                })),
                ...addressesDocs.map(d => ({
                    itemId: d.id,
                    type: 'address',
                    data: {
                        ...withoutVisitHistory(d.data()),
                        visitStatus: d.data().visitStatus === 'doNotVisit' ? 'doNotVisit' : 'none'
                    }
                }))
            ]
            : [];
        const writeSnapshot = (transaction: any, item: (typeof snapshotItems)[number]) => {
            transaction.set(doc(db, SNAPSHOTS_TABLE, `${businessKey}_${item.itemId}`), {
                sharedListId: businessKey,
                congregationId: data.congregationId,
                ...item,
                ttlExpiresAt: ttlTimestamp,
                createdAt: serverTimestamp()
            });
        };

        // Cartão já ativo: os retratos existentes guardam o andamento, só o prazo muda
        const listSnapshotIds = new Set<string>();
        // Status sem visita no ciclo atual não é andamento: sai junto com o link antigo
        const outdatedStatuses = new Map<string, string>();
        // Sai dos status que sobram; sem as visitas, fica como está
        let progress: number | undefined;
        const currentList = (await getDoc(listRef)).data();
        if (currentList?.status === 'active') {
            const snapshots = (await getDocs(query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', businessKey)))).docs;
            snapshots.forEach(d => listSnapshotIds.add(d.id));
            try {
                const visitsSnap = await getDocs(query(collection(db, VISITS_TABLE), where('sharedListId', '==', businessKey)));
                const cycleVisits = visitsOfCurrentCycle(visitsSnap.docs.map(d => d.data() as any), currentList);
                const complete = !visitsSnap.metadata?.fromCache;
                outdatedAddressStatuses(snapshots, cycleVisits, complete)
                    .forEach(({ snapDoc, status }) => outdatedStatuses.set(snapDoc.id, status));

                if (complete) {
                    // Endereços cadastrados depois entram neste link; o retrato existente prevalece
                    const addresses = new Map<string, any>(snapshotItems
                        .filter(item => item.type === 'address')
                        .map(item => [`${businessKey}_${item.itemId}`, item.data]));
                    snapshots.forEach(d => {
                        const status = outdatedStatuses.get(d.id);
                        addresses.set(d.id, { ...d.data().data, ...(status ? { visitStatus: status } : {}) });
                    });
                    progress = coverageProgress(addresses, data.items);
                }
            } catch (err) {
                // Sem ler as visitas não se mexe no andamento; a leitura autenticada do link corrige depois
                console.warn('[createSharedList] Visitas não lidas, status dos retratos mantido:', err);
            }
        }

        let resultLink: any = null;
        const recoveryLogs: any[] = [];
        let existingActiveLink = false;
        let swaps = false;

        await runTransaction(db, async (transaction) => {
            // FASE 1: LEITURA ATÔMICA DO DOCUMENTO DE NEGÓCIO DETERMINÍSTICO (V18)
            const listSnap = await transaction.get(listRef);

            swaps = false;

            // Document Existence is the Lock: se o documento físico já existe no Firestore
            if (listSnap.exists()) {
                const listVal = listSnap.data() as any;
                existingActiveLink = listVal.status === 'active';
                const hasResponsible = !!(listVal.assignedTo || listVal.assignedName);
                // Outra pessoa escolhida para cartão com responsável: o ciclo atual se encerra
                swaps = existingActiveLink && hasResponsible && !!data.assignedTo &&
                    listVal.assignedTo !== data.assignedTo;

                if (existingActiveLink && !swaps) {
                    // Gerar de novo substitui o link: novo token e a validade escolhida. O trabalho
                    // (responsável, visitas, progresso) continua o mesmo.
                    const assigns = !!data.assignedTo && !hasResponsible;

                    const territoryRefs: any[] = [];
                    if (assigns && data.type === 'territory') {
                        for (const id of data.items) {
                            const terrRef = doc(db, 'territories', id);
                            const terrDoc = await transaction.get(terrRef);
                            if (terrDoc.exists()) territoryRefs.push({ terrRef, terrDoc });
                        }
                    }

                    const replacement = {
                        shareToken: generateShareToken(),
                        version: (listVal.version || 0) + 1,
                        expiresAt: ttlTimestamp,
                        updatedAt: serverTimestamp(),
                        ...(assigns ? { assignedTo: data.assignedTo, assignedName: data.assignedName } : {}),
                        ...(progress !== undefined ? { progress } : {}),
                    };
                    transaction.update(listRef, replacement);

                    for (const { terrRef, terrDoc } of territoryRefs) {
                        const { assignedToUsers } = coerceToArrays(terrDoc.data());
                        transaction.update(terrRef, {
                            assignedToUsers: Array.from(new Set([...assignedToUsers, data.assignedTo])),
                            assignedTo: data.assignedTo,
                            updatedAt: serverTimestamp()
                        });
                    }

                    snapshotItems.forEach(item => {
                        const snapDocId = `${businessKey}_${item.itemId}`;
                        if (!listSnapshotIds.has(snapDocId)) writeSnapshot(transaction, item);
                    });
                    listSnapshotIds.forEach(snapDocId => {
                        const status = outdatedStatuses.get(snapDocId);
                        transaction.update(doc(db, SNAPSHOTS_TABLE, snapDocId), {
                            ttlExpiresAt: ttlTimestamp,
                            ...(status ? { 'data.visitStatus': status } : {})
                        });
                    });

                    resultLink = {
                        success: true,
                        id: businessKey,
                        shareData: { id: businessKey, ...listVal, ...replacement },
                    };
                    return;
                }
                // Se existe mas está inativo/devolvido, a transação avança incrementando a versão física (CAS)
            }

            // Leitura dos territórios para validação e auditoria
            const territoryDocs = [];
            if (data.type === 'territory' && data.territories && Array.isArray(data.territories)) {
                for (const t of data.territories) {
                    const terrRef = doc(db, 'territories', t.id);
                    const terrDoc = await transaction.get(terrRef);
                    if (!terrDoc.exists()) {
                        throw new Error(`Território ${t.id} inexistente.`);
                    }
                    territoryDocs.push({ t, terrRef, terrDoc });
                }
            }

            // Quem sai na troca deixa o território, salvo se tiver nele outro cartão ativo
            const leaving = new Map<string, string>();
            const previousAssignee = swaps ? (listSnap.data() as any).assignedTo : null;
            if (previousAssignee) {
                for (const { terrDoc } of territoryDocs) {
                    let stays = false;
                    for (const linkId of coerceToArrays(terrDoc.data()).activeLinkIds) {
                        if (linkId === businessKey) continue;
                        const other = (await transaction.get(doc(db, LISTS_TABLE, linkId as string))).data() as any;
                        stays ||= other?.status === 'active' && other.assignedTo === previousAssignee;
                    }
                    if (!stays) leaving.set(terrDoc.id, previousAssignee);
                }
            }

            // Inspeciona/valida territórios e coleta inconsistências para logging pós-commit
            for (const { terrDoc } of territoryDocs) {
                const tData = terrDoc.data() as any;

                const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);

                // Recomposição transacional automática (Self-Healing de domínio)
                const isOrphaned = !existingActiveLink;

                if (isOrphaned && (tData.status === 'Emprestado' || activeLinkIds.length > 0)) {
                    recoveryLogs.push({
                        type: 'ORPHAN_RECOVERED',
                        territoryId: terrDoc.id,
                        previousStatus: tData.status,
                        previousActiveLinkId: tData.activeLinkId || null
                    });
                }

                const tState = {
                    id: terrDoc.id,
                    ...tData,
                    assignedToUsers,
                    status: isOrphaned ? 'Disponível' : tData.status
                };

                // Valida as regras normais de domínio
                const validation = canAssignTerritory(tState, data.assignedTo);
                if (!validation.valid) {
                    throw new Error(validation.message || 'Território não disponível');
                }
            }

            const existingData = listSnap.exists() ? (listSnap.data() as any) : null;
            const currentVersion = existingData?.version || 0;
            const newVersion = currentVersion + 1;

            // Preserva o ciclo anterior em documento histórico determinístico antes de sobrescrever o businessKey
            if (
                existingData &&
                (swaps || (existingData.status !== 'active' &&
                    (existingData.assignedTo || existingData.assignedName || existingData.returnedAt)))
            ) {
                const archiveDocId = `${businessKey}__h_v${currentVersion}`;
                const archiveRef = doc(db, LISTS_TABLE, archiveDocId);
                const archivePayload = stripUndefinedFields({
                    congregationId: existingData.congregationId || data.congregationId,
                    type: existingData.type || data.type,
                    title: existingData.title || data.title,
                    items: existingData.items || data.items,
                    territoryId: existingData.territoryId,
                    assignedTo: existingData.assignedTo ?? null,
                    assignedName: existingData.assignedName ?? null,
                    createdBy: existingData.createdBy,
                    createdAt: existingData.createdAt || existingData.assignedAt || serverTimestamp(),
                    assignedAt: existingData.assignedAt || existingData.createdAt || serverTimestamp(),
                    // Na troca, o encerramento é o dia da troca e o andamento é o que havia
                    returnedAt: swaps ? serverTimestamp() : existingData.returnedAt || existingData.updatedAt || serverTimestamp(),
                    progress: existingData.progress ?? (swaps ? 0 : 100),
                    context: existingData.context,
                    version: currentVersion,
                    status: 'archived',
                    archivedFromKey: businessKey,
                    snapshotsPurgedAt: existingData.snapshotsPurgedAt || serverTimestamp(),
                    updatedAt: serverTimestamp(),
                });
                transaction.set(archiveRef, archivePayload);
            }

            // FASE 3: ESCRITAS (Commit Único Lógico V19 - CAS Versionado)
            const shareToken = generateShareToken();

            const listData = {
                title: data.title,
                type: data.type,
                items: data.items,
                congregationId: data.congregationId,
                assignedTo: data.assignedTo,
                assignedName: data.assignedName,
                status: 'active',
                version: newVersion,
                shareToken,
                progress: 0,
                returnedAt: null,
                snapshotsPurgedAt: null,
                assignedAt: serverTimestamp(),
                expiresAt: ttlTimestamp,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            };

            // 1. Grava a shared_list incrementando a versão física (CAS)
            transaction.set(listRef, listData);

            // 2. Atualiza territórios com os novos arrays
            for (const { terrRef, terrDoc } of territoryDocs) {
                if (terrDoc.exists()) {
                    const tData = terrDoc.data() as any;
                    const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);

                    const newActiveLinkIds = Array.from(new Set([...activeLinkIds, businessKey]));
                    const remaining = assignedToUsers.filter((uid: string) => uid !== leaving.get(terrDoc.id));
                    const newAssignedToUsers = data.assignedTo 
                        ? Array.from(new Set([...remaining, data.assignedTo]))
                        : remaining;

                    transaction.update(terrRef, {
                        activeLinkIds: newActiveLinkIds,
                        assignedToUsers: newAssignedToUsers,
                        activeLinkId: businessKey, // Manter o ID do link ativo para compatibilidade legada
                        assignedTo: data.assignedTo || null,
                        status: 'Emprestado',
                        updatedAt: serverTimestamp()
                    });
                }
            }

            // 3. Grava log de reconciliação de concorrência com chave determinística para evitar double-writes nos logs (Idempotência de Log)
            if (recoveryLogs.length > 0) {
                recoveryLogs.forEach((rLog) => {
                    const logDeterministicId = `${businessKey}_${rLog.territoryId}_v${newVersion}`;
                    const logRef = doc(db, 'security_logs', logDeterministicId);
                    transaction.set(logRef, {
                        ...rLog,
                        reconciledToLinkId: businessKey,
                        version: newVersion,
                        createdAt: serverTimestamp()
                    });
                });
            }

            snapshotItems.forEach(item => writeSnapshot(transaction, item));

            resultLink = { success: true, id: businessKey, shareData: { id: businessKey, ...listData } };
        });

        return resultLink;
    } catch (error: any) {
        console.error('Error creating shared list:', error);

        const isAlreadyAssignedError =
            error.message?.includes('Território já está emprestado') ||
            error.message?.includes('TERRITORY_ALREADY_ASSIGNED');

        if (isAlreadyAssignedError) {
            return {
                success: false,
                error: 'Este território já está emprestado em outra lista ativa. Escolha outro território.',
                code: 'TERRITORY_ALREADY_ASSIGNED'
            };
        }

        return { success: false, error: error.message };
    }
}

/**
 * Desfaz a designação antes de o cartão sumir: tira o link e o responsável dos territórios e
 * apaga o snapshot. As visitas ficam. Registro manual (S-13) não designa nada.
 */
async function releaseCardAssignment(id: string, card: any) {
    const snapshots = await getDocs(query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', id)));
    for (let i = 0; i < snapshots.docs.length; i += FIRESTORE_BATCH_LIMIT) {
        const batch = writeBatch(db);
        snapshots.docs.slice(i, i + FIRESTORE_BATCH_LIMIT).forEach(d => batch.delete(d.ref));
        await batch.commit();
    }

    for (const territoryId of card.items || []) {
        const territoryRef = doc(db, 'territories', territoryId);
        // Território que já não existe não se lê (a regra nega): não há designação a desfazer
        const territory = await getDoc(territoryRef).catch((error: any) => {
            if (error?.code !== 'permission-denied') throw error;
            return null;
        });
        if (!territory?.exists()) continue;

        const data = territory.data() as any;
        const { activeLinkIds, assignedToUsers } = coerceToArrays(data);
        if (!activeLinkIds.includes(id) && data.activeLinkId !== id) continue;

        // Sobram os outros cartões que ainda seguram o território (nem devolvidos nem arquivados)
        const others = await Promise.all(activeLinkIds.filter(linkId => linkId !== id).map(async linkId => {
            const snap = await getDoc(doc(db, LISTS_TABLE, linkId));
            return { linkId, data: snap.exists() ? snap.data() as any : null };
        }));
        const remaining = others.filter(({ data: other }) =>
            other && other.status !== 'completed' && other.status !== 'archived' && (other.items || []).includes(territoryId));
        // O mais recente é o último da lista
        const current = remaining[remaining.length - 1];
        const keepsAssignee = remaining.some(({ data: other }) => other.assignedTo === card.assignedTo);

        await updateDoc(territoryRef, {
            status: current ? 'Emprestado' : 'Disponível',
            activeLinkIds: remaining.map(({ linkId }) => linkId),
            assignedToUsers: card.assignedTo && !keepsAssignee
                ? assignedToUsers.filter(uid => uid !== card.assignedTo)
                : assignedToUsers,
            activeLinkId: current?.linkId ?? null,
            assignedTo: current?.data.assignedTo || null,
            updatedAt: serverTimestamp()
        });
    }
}

export async function deleteSharedList(id: string) {
    try {
        const listRef = doc(db, LISTS_TABLE, id);
        const card: any = (await getDoc(listRef)).data();
        // Cartão arquivado é o registro S-13: só sai na cascata da congregação
        if (card && card.status === 'archived' && card.title !== 'Registro Manual') {
            return { success: false, error: 'Cartão arquivado é o registro S-13 e não pode ser excluído.' };
        }
        if (card && card.title !== 'Registro Manual') await releaseCardAssignment(id, card);

        await deleteDoc(listRef);

        logActivity({
            level: 'WARN',
            category: 'ASSIGNMENTS',
            action: 'SHARED_LIST_DELETE',
            message: `SHARED_LIST_DELETE: Cartão compartilhado "${id}" excluído`,
            targetId: id
        });

        return { success: true };
    } catch (error: any) {
        console.error('Error deleting shared list:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Busca os dados completos de uma lista compartilhada, incluindo snapshots e visitas.
 * Substitui /api/shared_lists/get
 */
export async function getSharedListWithData(id: string, shareToken?: string | null) {
    try {
        const docSnap = await getDoc(doc(db, LISTS_TABLE, id));
        if (!docSnap.exists()) {
            return { success: false, error: 'Link não encontrado', status: 404 };
        }

        const list = { id: docSnap.id, ...docSnap.data() } as any;

        // Links já arquivados tiveram seus snapshots purgados e não devem mais abrir
        if (list.status === 'archived') {
            return { success: false, error: 'Link expirado', status: 410 };
        }

        // Valida token de ciclo quando o link possui shareToken e o chamador informou o parâmetro (null/string)
        if (list.shareToken && shareToken !== undefined) {
            if (!shareToken || shareToken !== list.shareToken) {
                return { success: false, error: 'Link expirado', status: 410 };
            }
        }

        // Verifica expiração
        const expiresAt = list.expiresAt;
        if (expiresAt) {
            const now = new Date();
            const expires = expiresAt.toDate ? expiresAt.toDate() : new Date(expiresAt);
            if (now > expires) {
                return { success: false, error: 'Link expirado', status: 410 };
            }
        }

        // Busca os snapshots em paralelo
        const snapshotsQuery = query(
            collection(db, SNAPSHOTS_TABLE),
            where('sharedListId', '==', id)
        );
        const snapshotsSnap = await getDocs(snapshotsQuery);
        
        // Deduplica itens de snapshot por itemId para evitar duplicidade de contagem em links reutilizados
        const itemsMap = new Map<string, any>();
        snapshotsSnap.docs.forEach(d => {
            const data = d.data() as any;
            const itemId = data.itemId || d.id;
            if (!itemsMap.has(itemId)) {
                itemsMap.set(itemId, { id: d.id, ...data });
            }
        });
        const items = Array.from(itemsMap.values());

        // Busca o histórico de visitas apenas quando há usuário autenticado
        let visits: any[] = [];
        if (auth.currentUser) {
            try {
            const visitsQuery = query(
                collection(db, VISITS_TABLE),
                where('sharedListId', '==', id)
            );
            const visitsSnap = await getDocs(visitsQuery);
            const rawVisits: any[] = visitsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

            // Filtrar visitas para considerar apenas as realizadas no ciclo da designação ATUAL (a partir de assignedAt / createdAt)
            visits = visitsOfCurrentCycle(rawVisits, list);

            // Auto-sincroniza os retratos com as visitas do ciclo quando o usuário autenticado as lê:
            // a tela e quem abre sem login passam a ver o mesmo
            const outdated = outdatedAddressStatuses(snapshotsSnap.docs, visits, !visitsSnap.metadata?.fromCache);
            if (outdated.length > 0) {
                const syncBatch = writeBatch(db);
                outdated.forEach(({ snapDoc, itemId, status }) => {
                    syncBatch.update(snapDoc.ref, { 'data.visitStatus': status });
                    const memItem = itemsMap.get(itemId);
                    if (memItem?.data) memItem.data.visitStatus = status;
                });
                syncBatch.commit().catch((syncErr) => {
                    console.warn('[getSharedListWithData] Falha ao auto-sincronizar snapshots:', syncErr);
                });
            }

            // Auto-sincroniza coordenadas/links faltantes de snapshots legados para usuários autenticados
            const missingCoordsSnaps = snapshotsSnap.docs.filter((snapDoc) => {
                const snapData = snapDoc.data() as any;
                const isAddressSnap = snapData.type === 'address' || snapData.data?.street !== undefined;
                return isAddressSnap && (!snapData.data?.lat || !snapData.data?.lng);
            });

            if (missingCoordsSnaps.length > 0) {
                try {
                    const coordBatch = writeBatch(db);
                    let coordUpdates = 0;
                    await Promise.all(
                        missingCoordsSnaps.map(async (snapDoc) => {
                            const snapData = snapDoc.data() as any;
                            const addrId = snapData.itemId || snapDoc.id;
                            const addrSnap = await getDoc(doc(db, 'addresses', addrId));
                            if (!addrSnap.exists()) return;
                            const addrData = addrSnap.data() as any;
                            const patch: Record<string, any> = {};
                            if (addrData.lat && addrData.lng) {
                                patch['data.lat'] = addrData.lat;
                                patch['data.lng'] = addrData.lng;
                            }
                            if (addrData.googleMapsLink) patch['data.googleMapsLink'] = addrData.googleMapsLink;
                            if (addrData.wazeLink) patch['data.wazeLink'] = addrData.wazeLink;

                            if (Object.keys(patch).length > 0) {
                                coordBatch.update(snapDoc.ref, patch);
                                coordUpdates++;
                                const memItem = itemsMap.get(addrId);
                                if (memItem?.data) {
                                    if (addrData.lat && addrData.lng) {
                                        memItem.data.lat = addrData.lat;
                                        memItem.data.lng = addrData.lng;
                                    }
                                    if (addrData.googleMapsLink) memItem.data.googleMapsLink = addrData.googleMapsLink;
                                    if (addrData.wazeLink) memItem.data.wazeLink = addrData.wazeLink;
                                }
                            }
                        })
                    );
                    if (coordUpdates > 0) {
                        coordBatch.commit().catch((err) => {
                            console.warn('[getSharedListWithData] Falha ao sincronizar coords no snapshot:', err);
                        });
                    }
                } catch (coordErr) {
                    console.warn('[getSharedListWithData] Erro ao buscar coords de endereços:', coordErr);
                }
            }
        } catch (err: any) {
            if (err.code === 'permission-denied') {
                console.warn('[getSharedListWithData] Visitas ocultas por falta de permissão.');
            } else {
                console.error('[getSharedListWithData] Erro ao buscar visitas:', err);
            }
        }
        }

        let congregationType: 'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null = null;
        let congregationCity: string | null = null;
        let congregationUf: string | null = null;
        let congregationLat: number | null = null;
        let congregationLng: number | null = null;
        let congregationCircuit: string | null = null;

        const congregationId = list.congregationId;
        if (congregationId) {
            try {
                const congSnap = await getDoc(doc(db, 'congregations', congregationId));
                if (congSnap.exists()) {
                    const congData = congSnap.data() as any;
                    const rawCat = congData.category || congData.type || null;
                    if (rawCat === 'Tradicional' || rawCat === 'tradicional' || rawCat === 'TRADITIONAL') {
                        congregationType = 'TRADITIONAL';
                    } else if (rawCat === 'Língua de Sinais' || rawCat === 'sinais' || rawCat === 'LS' || rawCat === 'SIGN_LANGUAGE') {
                        congregationType = 'SIGN_LANGUAGE';
                    } else if (rawCat === 'Língua Estrangeira' || rawCat === 'FOREIGN_LANGUAGE') {
                        congregationType = 'FOREIGN_LANGUAGE';
                    } else {
                        congregationType = null;
                    }
                    congregationCity = congData.city || null;
                    congregationUf = congData.uf || null;
                    congregationLat = typeof congData.lat === 'number' ? congData.lat : null;
                    congregationLng = typeof congData.lng === 'number' ? congData.lng : null;
                    congregationCircuit = congData.circuitCode || null;
                }
            } catch (err: any) {
                console.warn('Could not read congregation for shared list (might be public access):', err.message);
            }
        }

        if (!congregationType && list.congregationType) {
            congregationType = list.congregationType;
        }

        return {
            success: true,
            list,
            items,
            visits,
            congregationType, // Retorna o tipo normalizado
            congregationCity,
            congregationUf,
            congregationLat,
            congregationLng,
            congregationCircuit
        };

    } catch (error: any) {
        console.error("Error in getSharedListWithData:", error);
        return { success: false, error: error.message, status: 500 };
    }
}

async function syncSnapshotsTtlBestEffort(listId: string, ttlDate: Date | null): Promise<void> {
    try {
        const snapQuery = query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', listId));
        const snapDocs = await getDocs(snapQuery);
        if (snapDocs.empty) return;

        const ttlValue = ttlDate ? Timestamp.fromDate(ttlDate) : null;
        for (let i = 0; i < snapDocs.docs.length; i += FIRESTORE_BATCH_LIMIT) {
            const chunk = snapDocs.docs.slice(i, i + FIRESTORE_BATCH_LIMIT);
            const batch = writeBatch(db);
            chunk.forEach((d) => batch.update(d.ref, { ttlExpiresAt: ttlValue }));
            await batch.commit();
        }
    } catch (err) {
        console.warn(`[syncSnapshotsTtlBestEffort] Falha não-bloqueante ao atualizar ttlExpiresAt de ${listId}:`, err);
    }
}

/**
 * Processa ações em listas compartilhadas (devolver mapa, aceitar responsabilidade).
 * Substitui /api/shared_lists/return
 */
export async function processSharedListAction(id: string, action: string, payload: any = {}) {
    try {
        const listRef = doc(db, LISTS_TABLE, id);
        const { territoryId, undo, userId, userName, userCongregationId } = payload;

        // PRE-FETCH: Operações pesadas sem lock
        let snapshotsDocsToUpdate: any[] = [];
        if (action === 'returnTerritory' && territoryId) {
            const snapshotsQuery = query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', id), where('itemId', '==', territoryId));
            const snapshotsSnap = await getDocs(snapshotsQuery);
            snapshotsDocsToUpdate = snapshotsSnap.docs;
        } else if (action === 'returnMap') {
            const snapshotsSnap = await getDocs(query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', id)));
            snapshotsDocsToUpdate = snapshotsSnap.docs;
        }

        let returnGraceExpiresAt: Date | null = null;
        let wasUndoFromCompleted = false;
        let restoredExpiresAt: any = null;

        await runTransaction(db, async (transaction) => {
            // FASE 1: LEITURAS
            const listSnap = await transaction.get(listRef);
            if (!listSnap.exists()) throw new Error('Lista não encontrada');
            const listData = listSnap.data() as any;

            const territoryDocs = [];
            if (action === 'returnMap') {
                if (listData.items && Array.isArray(listData.items)) {
                    for (const tId of listData.items) {
                        const terrRef = doc(db, 'territories', tId);
                        const terrDoc = await transaction.get(terrRef);
                        territoryDocs.push({ tId, terrRef, terrDoc });
                    }
                }
            } else if (action === 'returnTerritory' && territoryId) {
                const terrRef = doc(db, 'territories', territoryId);
                const terrDoc = await transaction.get(terrRef);
                territoryDocs.push({ tId: territoryId, terrRef, terrDoc });
            }

            // FASE 2: VALIDAÇÃO (Domínio)
            // Devolver ou pegar de volta só enquanto o link vale (inclui as 24h após a devolução)
            const expiresMs = getTimestampMs(listData.expiresAt);
            if (listData.status === 'archived' || (expiresMs > 0 && expiresMs < Date.now())) {
                throw new Error('Este link expirou.');
            }

            // Território já devolvido avulso fica fora da devolução do mapa
            const heldDocs = territoryDocs.filter(({ terrDoc }) => terrDoc.exists() && (terrDoc.data() as any).status !== 'Disponível');

            if (action === 'returnMap') {
                for (const { tId, terrDoc } of heldDocs) {
                    if (terrDoc.exists()) {
                        const tState = { id: terrDoc.id, ...terrDoc.data() } as any;
                        const val = canReturnTerritory(tState, payload.currentUserRole || null, userId || listData.assignedTo);
                        if (!val.valid) throw new Error(`Falha ao devolver território ${tId}: ${val.message}`);
                    }
                }
            } else if (action === 'returnTerritory' && territoryId) {
                const { terrDoc } = territoryDocs[0];
                if (terrDoc.exists()) {
                    const tState = { id: terrDoc.id, ...terrDoc.data() } as any;
                    if (undo) {
                        const valAssign = canAssignTerritory(tState, userId || listData.assignedTo);
                        if (!valAssign.valid) throw new Error(valAssign.message);
                    } else {
                        const valReturn = canReturnTerritory(tState, payload.currentUserRole || null, userId || listData.assignedTo);
                        if (!valReturn.valid) throw new Error(valReturn.message);
                    }
                }
            }

            // FASE 3: ESCRITAS (Sem leitura daqui pra baixo)
            if (action === 'returnMap') {
                const expiresAt = new Date();
                expiresAt.setHours(expiresAt.getHours() + POST_RETURN_READONLY_HOURS);
                returnGraceExpiresAt = expiresAt;

                for (const { terrRef, terrDoc } of heldDocs) {
                    if (terrDoc.exists()) {
                        const tData = terrDoc.data() as any;
                        const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);

                        const newActiveLinkIds = activeLinkIds.filter((tid: string) => tid !== id);
                        const newAssignedToUsers = listData.assignedTo 
                            ? assignedToUsers.filter((uid: string) => uid !== listData.assignedTo)
                            : assignedToUsers;

                        const isStillAssigned = newActiveLinkIds.length > 0;

                        transaction.update(terrRef, {
                            status: isStillAssigned ? 'Emprestado' : 'Disponível',
                            activeLinkIds: newActiveLinkIds,
                            assignedToUsers: newAssignedToUsers,
                            activeLinkId: null,
                            assignedTo: null,
                            updatedAt: serverTimestamp()
                        });
                    }
                }

                transaction.update(listRef, {
                    status: 'completed',
                    returnedAt: serverTimestamp(),
                    expiresAt: Timestamp.fromDate(expiresAt),
                    // Validade escolhida na geração, restaurada se pegarem o mapa de volta
                    expiresAtBeforeReturn: listData.expiresAt ?? null
                });

                // Marca os territórios como devolvidos: é por eles que se pega de volta
                const items: string[] = listData.items || [];
                snapshotsDocsToUpdate
                    .filter(snap => items.includes((snap.data() as any).itemId))
                    .forEach(snap => transaction.update(snap.ref, { 'data.visitStatus': 'completed' }));

            } else if (action === 'returnTerritory' && territoryId) {
                const newStatus = undo ? 'active' : 'completed';
                const { terrRef, terrDoc } = territoryDocs[0];
                
                if (terrDoc.exists()) {
                    const tData = terrDoc.data() as any;
                    const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);

                    if (undo) {
                        const newActiveLinkIds = Array.from(new Set([...activeLinkIds, id]));
                        const newAssignedToUsers = listData.assignedTo 
                            ? Array.from(new Set([...assignedToUsers, listData.assignedTo]))
                            : assignedToUsers;

                        transaction.update(terrRef, {
                            status: 'Emprestado',
                            activeLinkIds: newActiveLinkIds,
                            assignedToUsers: newAssignedToUsers,
                            activeLinkId: id,
                            assignedTo: null,
                            updatedAt: serverTimestamp()
                        });
                    } else {
                        const newActiveLinkIds = activeLinkIds.filter((tid: string) => tid !== id);
                        const newAssignedToUsers = listData.assignedTo 
                            ? assignedToUsers.filter((uid: string) => uid !== listData.assignedTo)
                            : assignedToUsers;

                        const isStillAssigned = newActiveLinkIds.length > 0;

                        transaction.update(terrRef, {
                            status: isStillAssigned ? 'Emprestado' : 'Disponível',
                            activeLinkIds: newActiveLinkIds,
                            assignedToUsers: newAssignedToUsers,
                            activeLinkId: null,
                            assignedTo: null,
                            updatedAt: serverTimestamp()
                        });
                    }
                }

                snapshotsDocsToUpdate.forEach(snap => {
                    transaction.update(snap.ref, { 'data.visitStatus': newStatus });
                });

                if (undo && listData?.status === 'completed') {
                    wasUndoFromCompleted = true;
                    // Volta a validade escolhida. Se ela já passou, vale até o fim das 24h.
                    const original = listData.expiresAtBeforeReturn ?? null;
                    restoredExpiresAt = original && getTimestampMs(original) <= Date.now()
                        ? listData.expiresAt
                        : original;
                    transaction.update(listRef, {
                        status: 'active',
                        returnedAt: null,
                        expiresAt: restoredExpiresAt
                    });
                }
            }
        });

        if (action === 'returnMap') {
            if (returnGraceExpiresAt) {
                await syncSnapshotsTtlBestEffort(id, returnGraceExpiresAt);
            }
            return { success: true, message: 'Mapa devolvido com sucesso!' };
        }
        if (action === 'returnTerritory') {
            if (wasUndoFromCompleted) {
                await syncSnapshotsTtlBestEffort(id, restoredExpiresAt ? new Date(getTimestampMs(restoredExpiresAt)) : null);
            }
            return { success: true, message: undo ? 'Devolução desfeita!' : 'Território devolvido!' };
        }

        // AÇÃO 3: Aceitar responsabilidade pela lista
        if (action === 'acceptResponsibility') {
            if (!userId) {
                throw new Error('Usuário não informado');
            }

            let reloadRequired = false;

            // 0. Vincula ANTES da transação para que as regras não bloqueiem as próximas escritas.
            // Só quando o aceite é possível: aceite recusado não vincula.
            if (userCongregationId) {
                const card = (await getDoc(listRef)).data();
                const open = card && card.status !== 'completed' && card.status !== 'archived' &&
                    (!card.assignedTo || card.assignedTo === userId);
                if (open) reloadRequired = await linkToCardCongregation(userId, id, userCongregationId);
            }

        await runTransaction(db, async (transaction) => {
                const listSnap = await transaction.get(listRef);
                if (!listSnap.exists()) throw new Error('Lista não encontrada');
                const listData = listSnap.data() as any;

                if (listData.status === 'completed' || listData.status === 'archived') {
                    throw new Error('Este cartão já foi devolvido ou arquivado.');
                }
                if (listData.expiresAt) {
                    const expiresDate = listData.expiresAt.toDate ? listData.expiresAt.toDate() : new Date(listData.expiresAt);
                    if (expiresDate < new Date()) {
                        throw new Error('Este link expirou.');
                    }
                }
                if (listData.assignedTo && listData.assignedTo !== userId) {
                    throw new Error('Este cartão já possui um responsável.');
                }

                // 1. FAZ TODAS AS LEITURAS PRIMEIRAMENTE
                const territoryDocsToUpdate: any[] = [];
                if (listData.items && Array.isArray(listData.items)) {
                    for (const tId of listData.items) {
                        const terrRef = doc(db, 'territories', tId);
                        const terrDoc = await transaction.get(terrRef);
                        if (terrDoc.exists()) {
                            territoryDocsToUpdate.push({ terrRef, terrDoc });
                        }
                    }
                }

                // 2. FAZ TODAS AS ESCRITAS DEPOIS
                transaction.update(listRef, {
                    assignedTo: userId,
                    assignedName: userName || 'Irmão sem Nome',
                    status: 'active'
                });

                for (const { terrRef, terrDoc } of territoryDocsToUpdate) {
                    const tData = terrDoc.data() as any;
                    const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);
                    const newAssignedToUsers = Array.from(new Set([...assignedToUsers, userId]));
                    transaction.update(terrRef, {
                        status: 'Emprestado',
                        assignedToUsers: newAssignedToUsers,
                        activeLinkId: id,
                        assignedTo: null,
                        updatedAt: serverTimestamp()
                    });
                }
            });

            return { success: true, reloadRequired };
        }

        return { success: false, error: 'Ação inválida' };

    } catch (error: any) {
        console.error('Error in processSharedListAction:', error);
        return { success: false, error: error.message };
    }
}

/**
 * Executa a devolução atômica interna de uma lista compartilhada expirada.
 * Re-lê o documento dentro da transação para consistência ACID e revalida status e expiração.
 */
async function returnSharedListInternal(docRef: DocumentReference): Promise<{ success: boolean; skipped?: boolean; error?: string }> {
    try {
        let wasSkipped = false;

        await runTransaction(db, async (transaction) => {
            const listSnap = await transaction.get(docRef);
            if (!listSnap.exists()) {
                throw new Error('Lista não encontrada');
            }

            const listData = listSnap.data() as any;
            const now = new Date();

            // Revalidação atômica de status e prazo no milissegundo de escrita
            if (listData.status !== 'active') {
                wasSkipped = true;
                return;
            }

            const expiresMs = getTimestampMs(listData.expiresAt);
            if (!expiresMs || now.getTime() <= expiresMs) {
                wasSkipped = true;
                return;
            }

            // Leituras transacionais dos territórios vinculados
            const territoryDocs = [];
            if (listData.items && Array.isArray(listData.items)) {
                for (const tId of listData.items) {
                    const terrRef = doc(db, 'territories', tId);
                    const terrDoc = await transaction.get(terrRef);
                    territoryDocs.push({ terrRef, terrDoc });
                }
            }

            // Escritas transacionais
            for (const { terrRef, terrDoc } of territoryDocs) {
                if (terrDoc.exists()) {
                    const tData = terrDoc.data() as any;
                    const { activeLinkIds, assignedToUsers } = coerceToArrays(tData);
                    const newActiveLinkIds = activeLinkIds.filter((tid: string) => tid !== docRef.id);
                    const newAssignedToUsers = listData.assignedTo
                        ? assignedToUsers.filter((uid: string) => uid !== listData.assignedTo)
                        : assignedToUsers;

                    const isStillAssigned = newActiveLinkIds.length > 0;

                    transaction.update(terrRef, {
                        status: isStillAssigned ? 'Emprestado' : 'Disponível',
                        activeLinkIds: newActiveLinkIds,
                        assignedToUsers: newAssignedToUsers,
                        activeLinkId: null,
                        assignedTo: null,
                        updatedAt: serverTimestamp()
                    });
                }
            }

            // Libera o território sem mexer na validade: link vencido continua vencido.
            // As 24h para pegar de volta são só da devolução feita por alguém.
            transaction.update(docRef, {
                status: 'completed',
                returnedAt: serverTimestamp()
            });
        });

        return { success: true, skipped: wasSkipped };
    } catch (error: any) {
        console.error(`[returnSharedListInternal] Erro ao devolver lista ${docRef.id}:`, error);
        return { success: false, error: error.message };
    }
}

/**
 * Busca e devolve automaticamente designações de território expiradas.
 * Executa em lotes paralelos configuráveis (AUTO_RETURN_BATCH_SIZE) respeitando o limite global (AUTO_RETURN_FETCH_LIMIT).
 */
export async function returnExpiredTerritoryAssignments(congregationId?: string): Promise<{
    foundCount: number;
    processedCount: number;
    skippedCount: number;
    errorCount: number;
    hasMore: boolean;
    durationMs: number;
    errors: string[];
}> {
    const startTime = Date.now();
    const now = new Date();

    let foundCount = 0;
    let processedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    let hasMore = false;
    const errors: string[] = [];

    try {
        // Query estrita N+1 no Firestore para determinação exata de hasMore
        let q = query(
            collection(db, LISTS_TABLE),
            where('status', '==', 'active'),
            where('expiresAt', '<=', Timestamp.fromDate(now)),
            limit(AUTO_RETURN_FETCH_LIMIT + 1)
        );

        if (congregationId) {
            q = query(
                collection(db, LISTS_TABLE),
                where('congregationId', '==', congregationId),
                where('status', '==', 'active'),
                where('expiresAt', '<=', Timestamp.fromDate(now)),
                limit(AUTO_RETURN_FETCH_LIMIT + 1)
            );
        }

        const snap = await getDocs(q);
        hasMore = snap.docs.length > AUTO_RETURN_FETCH_LIMIT;
        const docs = snap.docs.slice(0, AUTO_RETURN_FETCH_LIMIT);
        foundCount = docs.length;

        if (foundCount === 0) {
            return {
                foundCount: 0,
                processedCount: 0,
                skippedCount: 0,
                errorCount: 0,
                hasMore: false,
                durationMs: Date.now() - startTime,
                errors: []
            };
        }

        // Sub-lotes paralelos de tamanho AUTO_RETURN_BATCH_SIZE
        for (let i = 0; i < docs.length; i += AUTO_RETURN_BATCH_SIZE) {
            const batchDocs = docs.slice(i, i + AUTO_RETURN_BATCH_SIZE);
            const results = await Promise.all(
                batchDocs.map(d => returnSharedListInternal(d.ref))
            );

            results.forEach(res => {
                if (res.success) {
                    if (res.skipped) {
                        skippedCount++;
                    } else {
                        processedCount++;
                    }
                } else {
                    errorCount++;
                    if (res.error) errors.push(res.error);
                }
            });
        }
        if (processedCount > 0) {
            logActivity({
                level: 'INFO',
                category: 'ASSIGNMENTS',
                action: 'MAP_AUTO_RETURN',
                message: `MAP_AUTO_RETURN: ${processedCount} designação(ões) expirada(s) devolvida(s) automaticamente`,
                congregationId: congregationId || undefined,
                metadata: {
                    processedCount,
                    foundCount,
                    skippedCount,
                    errorCount,
                    durationMs: Date.now() - startTime
                }
            });
        }
    } catch (error: any) {
        console.error('[returnExpiredTerritoryAssignments] Erro na consulta do Firestore:', error);
        errors.push(error.message || 'Erro ao consultar listas expiradas');
        errorCount++;
    }

    return {
        foundCount,
        processedCount,
        skippedCount,
        errorCount,
        hasMore,
        durationMs: Date.now() - startTime,
        errors
    };
}


export function getVisitTimestampMs(visit: any): number {
    if (!visit) return 0;
    const raw = visit.createdAt || visit.visitDate;
    if (!raw) return 0;
    if (typeof raw?.toMillis === 'function') return raw.toMillis();
    if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
    const ms = getTimestampMs(raw);
    if (ms > 0) return ms;
    if (typeof raw === 'string') {
        const parsed = Date.parse(raw);
        return Number.isNaN(parsed) ? 0 : parsed;
    }
    return 0;
}

export function pickLatestVisitByAddress(visits: any[]): Map<string, any> {
    const latestMap = new Map<string, any>();
    if (!Array.isArray(visits)) return latestMap;

    for (const v of visits) {
        if (!v?.addressId) continue;
        const prev = latestMap.get(v.addressId);
        if (!prev || getVisitTimestampMs(v) >= getVisitTimestampMs(prev)) {
            latestMap.set(v.addressId, v);
        }
    }
    return latestMap;
}

export function resolveAddressStatusForLatestCycle(
    address: { id: string; visitStatus?: string | null; lastVisitedAt?: any; isStudent?: boolean },
    latestVisitsByAddress: Map<string, any>
): { visitStatus: string; lastVisitedAt: any } {
    if (address.visitStatus === 'doNotVisit') {
        return {
            visitStatus: 'doNotVisit',
            lastVisitedAt: address.lastVisitedAt ?? null,
        };
    }

    const latestVisit = latestVisitsByAddress.get(address.id);
    if (latestVisit && latestVisit.status) {
        return {
            visitStatus: studentSafeStatus(address, latestVisit.status),
            lastVisitedAt: latestVisit.visitDate || latestVisit.createdAt || address.lastVisitedAt || null,
        };
    }

    return {
        visitStatus: 'none',
        lastVisitedAt: address.lastVisitedAt ?? null,
    };
}

export async function getLatestTerritoryCycleVisits(territoryId: string): Promise<{
    latestShareId: string | null;
    latestVisitsByAddress: Map<string, any>;
}> {
    const empty = { latestShareId: null, latestVisitsByAddress: new Map<string, any>() };
    if (!territoryId) return empty;

    try {
        const terrDocRes = await getDoc(doc(db, 'territories', territoryId));
        const terrCongregationId = terrDocRes.data()?.congregationId;
        // Cartões só são listados por quem os gerencia (null = sem essa permissão)
        const listsSnapRes = await getDocs(query(
            collection(db, LISTS_TABLE),
            ...(terrCongregationId ? [where('congregationId', '==', terrCongregationId)] : []),
            where('items', 'array-contains', territoryId)
        )).catch((error) => {
            if (error?.code !== 'permission-denied' || !terrCongregationId) throw error;
            return null;
        });

        const listsMap = new Map<string, any>();
        listsSnapRes?.docs.forEach((d) => {
            listsMap.set(d.id, { id: d.id, ...(d.data() as any) });
        });

        const missingIds = new Set<string>();
        if (terrDocRes.exists()) {
            const { activeLinkIds } = coerceToArrays(terrDocRes.data());
            activeLinkIds.forEach((id) => {
                if (id && !listsMap.has(id)) missingIds.add(id);
            });
        }

        // Quem ajuda outra congregação chega aos cartões pelas visitas do território,
        // que todo vínculo lê, e abre cada um pelo ID
        if (!listsSnapRes) {
            const terrVisits = await getDocs(query(
                collection(db, VISITS_TABLE),
                where('congregationId', '==', terrCongregationId),
                where('territoryId', '==', territoryId)
            ));
            terrVisits.docs.forEach((d) => {
                const { sharedListId } = d.data();
                if (sharedListId) missingIds.add(sharedListId);
            });
        }

        if (missingIds.size > 0) {
            const extraSnaps = await Promise.all(
                Array.from(missingIds, (shareId) => getDoc(doc(db, LISTS_TABLE, shareId)))
            );
            extraSnaps.forEach((s) => {
                if (s.exists()) {
                    listsMap.set(s.id, { id: s.id, ...(s.data() as any) });
                }
            });
        }

        const lists = Array.from(listsMap.values());
        if (lists.length === 0) return empty;

        lists.sort((a, b) => {
            const timeA = getTimestampMs(a.assignedAt || a.createdAt);
            const timeB = getTimestampMs(b.assignedAt || b.createdAt);
            if (timeB !== timeA) return timeB - timeA;
            if (a.status === 'active' && b.status !== 'active') return -1;
            if (b.status === 'active' && a.status !== 'active') return 1;
            return 0;
        });

        const latestList = lists[0];
        const visitsSnap = await getDocs(
            query(collection(db, VISITS_TABLE), where('sharedListId', '==', latestList.id))
        );
        const rawVisits = visitsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

        const assignedTime = getTimestampMs(latestList.assignedAt || latestList.createdAt);
        const cycleVisits = assignedTime > 0
            ? rawVisits.filter((v) => {
                const vTime = getTimestampMs((v as any).createdAt);
                return vTime === 0 || vTime >= assignedTime - 5000;
            })
            : rawVisits;

        return {
            latestShareId: latestList.id,
            latestVisitsByAddress: pickLatestVisitByAddress(cycleVisits),
        };
    } catch (error) {
        console.error('[getLatestTerritoryCycleVisits] Erro ao buscar ciclo mais recente do território:', error);
        return empty;
    }
}

/**
 * Purga snapshots pesados (shared_list_snapshots) de listas já concluídas e vencidas,
 * preservando o documento enxuto em shared_lists (status: 'archived') para S-13, Relatórios e Histórico.
 * Também higieniza listas legadas com status 'completed' sem expiresAt (mais antigas que 24h).
 */
export async function purgeExpiredSharedListSnapshots(congregationId: string): Promise<{
    foundCount: number;
    purgedListsCount: number;
    deletedSnapshotsCount: number;
    errorCount: number;
    hasMore: boolean;
    durationMs: number;
    errors: string[];
}> {
    const startTime = Date.now();
    const errors: string[] = [];

    if (!congregationId) {
        return {
            foundCount: 0,
            purgedListsCount: 0,
            deletedSnapshotsCount: 0,
            errorCount: 0,
            hasMore: false,
            durationMs: 0,
            errors: [],
        };
    }

    let foundCount = 0;
    let purgedListsCount = 0;
    let deletedSnapshotsCount = 0;
    let errorCount = 0;
    let hasMore = false;

    try {
        const q = query(
            collection(db, LISTS_TABLE),
            where('congregationId', '==', congregationId),
            where('status', '==', 'completed'),
            limit(PURGE_FETCH_LIMIT + 1)
        );

        const snap = await getDocs(q);
        hasMore = snap.docs.length > PURGE_FETCH_LIMIT;
        const docs = snap.docs.slice(0, PURGE_FETCH_LIMIT);
        const nowMs = Date.now();
        const graceMs = POST_RETURN_READONLY_HOURS * 60 * 60 * 1000;

        const eligibleDocs = docs.filter((d) => {
            const data = d.data() as any;
            if (data.title === 'Registro Manual') return false;

            const expiresMs = getTimestampMs(data.expiresAt);
            if (expiresMs > 0) {
                return nowMs > expiresMs;
            }

            // Legado sem expiresAt: purga após 24h de returnedAt/updatedAt/createdAt (ou imediato se sem data)
            const refMs = getTimestampMs(data.returnedAt) || getTimestampMs(data.updatedAt) || getTimestampMs(data.createdAt);
            return refMs === 0 || nowMs - refMs > graceMs;
        });

        foundCount = eligibleDocs.length;

        if (foundCount === 0) {
            return {
                foundCount: 0,
                purgedListsCount: 0,
                deletedSnapshotsCount: 0,
                errorCount: 0,
                hasMore,
                durationMs: Date.now() - startTime,
                errors: [],
            };
        }

        const purgeSingleList = async (listDoc: any) => {
            try {
                const snapsSnap = await getDocs(
                    query(collection(db, SNAPSHOTS_TABLE), where('sharedListId', '==', listDoc.id))
                );

                // Deleta snapshots em chunks antes de marcar a lista como archived (resiliência a falhas)
                for (let i = 0; i < snapsSnap.docs.length; i += FIRESTORE_BATCH_LIMIT) {
                    const chunk = snapsSnap.docs.slice(i, i + FIRESTORE_BATCH_LIMIT);
                    const batch = writeBatch(db);
                    chunk.forEach((s) => batch.delete(s.ref));
                    await batch.commit();
                    deletedSnapshotsCount += chunk.length;
                }

                await updateDoc(listDoc.ref, {
                    status: 'archived',
                    snapshotsPurgedAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                });

                purgedListsCount++;
            } catch (err: any) {
                errorCount++;
                const msg = err?.message || `Erro ao higienizar lista ${listDoc.id}`;
                errors.push(msg);
                console.warn(`[purgeExpiredSharedListSnapshots] Falha na lista ${listDoc.id}:`, err);
            }
        };

        for (let i = 0; i < eligibleDocs.length; i += PURGE_BATCH_CONCURRENCY) {
            const batchDocs = eligibleDocs.slice(i, i + PURGE_BATCH_CONCURRENCY);
            await Promise.all(batchDocs.map((d) => purgeSingleList(d)));
        }

        if (purgedListsCount > 0) {
            logActivity({
                level: 'INFO',
                category: 'ASSIGNMENTS',
                action: 'SHARED_LINKS_PURGED',
                message: `SHARED_LINKS_PURGED: ${purgedListsCount} link(s) arquivado(s) e ${deletedSnapshotsCount} snapshot(s) removido(s)`,
                congregationId,
                metadata: {
                    foundCount,
                    purgedListsCount,
                    deletedSnapshotsCount,
                    errorCount,
                    durationMs: Date.now() - startTime,
                },
            });
        }
    } catch (error: any) {
        console.error('[purgeExpiredSharedListSnapshots] Erro na consulta do Firestore:', error);
        errors.push(error?.message || 'Erro ao consultar listas concluídas');
        errorCount++;
    }

    return {
        foundCount,
        purgedListsCount,
        deletedSnapshotsCount,
        errorCount,
        hasMore,
        durationMs: Date.now() - startTime,
        errors,
    };
}

/**
 * Remove o responsável de um cartão aberto sem liberar o território (o território segue
 * designado para ninguém). Em cartão fechado ou Registro Manual, recusa para preservar o
 * nome gravado exibido no S-13.
 */
export async function removeCardResponsible(sharedListId: string): Promise<{ success: boolean; error?: string }> {
    try {
        if (!sharedListId) {
            return { success: false, error: 'ID do cartão inválido.' };
        }

        const listRef = doc(db, LISTS_TABLE, sharedListId);
        const listSnap = await getDoc(listRef);
        if (!listSnap.exists()) {
            return { success: false, error: 'Cartão não encontrado.' };
        }

        const card = listSnap.data() as any;
        if (isClosedCard(card) || card.title === 'Registro Manual') {
            return {
                success: false,
                error: 'Cartão fechado não pode ter o responsável removido para preservar o histórico do S-13.',
            };
        }

        await updateDoc(listRef, {
            assignedTo: null,
            assignedName: null,
            updatedAt: serverTimestamp(),
        });

        return { success: true };
    } catch (error: any) {
        console.error('[removeCardResponsible] Erro ao remover responsável:', error);
        return { success: false, error: error?.message || 'Erro ao remover responsável.' };
    }
}
