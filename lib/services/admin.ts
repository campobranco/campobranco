import { collection, query, where, getDocs, doc, getDoc, setDoc, deleteDoc, writeBatch, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { logActivity } from './audit_logs';
import { isMasterEmail, resolveRole } from '../rbac';

/**
 * Busca todas as congregações
 */
export async function getCongregations(circuitCode?: string | null) {
    try {
        // SC sem congregação só lista as do próprio circuito (firestore.rules)
        const ref = collection(db, 'congregations');
        const snapshot = await getDocs(circuitCode ? query(ref, where('circuitCode', '==', circuitCode)) : ref);
        const congregations = snapshot.docs.map(doc => ({
            id: doc.id,
            ...(doc.data() as any)
        }));
        return { success: true, congregations };
    } catch (error: any) {
        console.error("Error fetching congregations:", error);
        return { success: false, error: error.message };
    }
}

// Quem perde o privilégio volta a publicador comum: nada do privilégio antigo fica no documento
const PUBLISHER_PRIVILEGE = { role: 'PUBLICADOR', roles: ['PUBLICADOR'], permissions: {} };

// 'ADMIN' gravado em outra conta vale publicador, mas as regras não deixam o app apagar o valor
const publisherPrivilege = (role?: string) => role === 'ADMIN' ? { permissions: {} } : PUBLISHER_PRIVILEGE;

// SC e o master não herdam o circuito da congregação: o do SC é o `circuitId`
const isOutsideCongregationScope = (user: { role?: string; email?: string }) =>
    user.role === 'SC' || isMasterEmail(user.email);

/** Privilégio só vale com escopo: SC precisa de circuito; ancião e servo, de congregação. */
export function resolveRoleForScope(role?: string | null, congregationId?: string | null, circuitId?: string | null): string {
    if (role === 'SC') return circuitId ? 'SC' : 'PUBLICADOR';
    if ((role === 'ANCIAO' || role === 'SERVO') && !congregationId) return 'PUBLICADOR';
    return role || 'PUBLICADOR';
}

/** Circuito que o membro herda da congregação */
async function getCongregationCircuit(congregationId?: string | null): Promise<string | null> {
    if (!congregationId) return null;
    const snap = await getDoc(doc(db, 'congregations', congregationId));
    return snap.data()?.circuitCode || null;
}

/** Campos de quem fica sem o circuito. Só quem era SC perde o privilégio. */
async function circuitRemovalFields(user: { role?: string; congregationId?: string | null }, now: string) {
    if (user.role !== 'SC') return { circuitId: null, updatedAt: now };
    return {
        ...PUBLISHER_PRIVILEGE,
        circuitId: null,
        circuitCode: await getCongregationCircuit(user.congregationId),
        updatedAt: now
    };
}

/**
 * Copia o circuito da congregação para `users.circuitCode`, campo usado pela consulta e pela
 * regra do Superintendente de Circuito. Grava apenas quem está divergente.
 * SC e o master ficam de fora: o circuito do SC é o `circuitId`.
 */
export async function syncMembersCircuitCode(congregationId: string, circuitCode: string | null) {
    const snap = await getDocs(query(collection(db, 'users'), where('congregationId', '==', congregationId)));
    const outdated = snap.docs.filter(d => {
        const data = d.data() as any;
        return !isOutsideCongregationScope(data) && (data.circuitCode ?? null) !== circuitCode;
    });

    // Um por um: cada gravação consome leituras próprias nas regras, e um lote grande estouraria o limite
    for (const d of outdated) {
        await updateDoc(d.ref, { circuitCode, updatedAt: new Date().toISOString() });
    }
}

/**
 * Salva ou cria uma congregação
 */
export const VALID_CONGREGATION_CATEGORIES = ['TRADITIONAL', 'SIGN_LANGUAGE', 'FOREIGN_LANGUAGE'] as const;

export async function saveCongregation(data: any) {
    try {
        const { id, name, city, category, termType, customId, code, circuitCode, startDate, syncMembers = true } = data;

        if (!circuitCode) {
            throw new Error('Toda congregação precisa de um circuito.');
        }

        // Validação estrita de schema (enum de categorias válidas)
        if (category && !VALID_CONGREGATION_CATEGORIES.includes(category as any)) {
            throw new Error(`Categoria de congregação inválida: '${category}'. Use apenas: ${VALID_CONGREGATION_CATEGORIES.join(', ')}`);
        }

        let finalId = customId || id;
        if (!finalId) {
            finalId = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
        }

        const congRef = doc(db, 'congregations', finalId);
        await setDoc(congRef, {
            name,
            city,
            category,
            termType,
            code: code || null,
            circuitCode,
            startDate: startDate || null,
            updatedAt: new Date().toISOString()
        }, { merge: true });

        // Só o ADMIN troca o circuito (e pode listar os membros sem filtro); para o SC nada muda
        if (syncMembers) await syncMembersCircuitCode(finalId, circuitCode);

        return { success: true, id: finalId };
    } catch (error: any) {
        console.error("Error saving congregation:", error);
        return { success: false, error: error.message };
    }
}

type DeleteCongregationResult =
    | { success: true }
    | { success: false; error: string; code?: 'HAS_RELATIONS' };

/**
 * Deleta uma congregação. Os membros são desvinculados, nunca excluídos.
 */
export async function deleteCongregation(id: string, force: boolean = false): Promise<DeleteCongregationResult> {
    try {
        const members = await getDocs(query(collection(db, 'users'), where('congregationId', '==', id)));
        // SC e o master só estão de passagem: o escopo deles não é a congregação
        const dataCollections = ['territories', 'cities', 'shared_lists', 'addresses', 'visits', 'witnessing_points'];

        if (!force) {
            // Check for relations before deleting
            const relations = (col: string, size: number): DeleteCongregationResult => ({
                success: false,
                error: `Não é possível excluir. Existem registros (${size}) em '${col}' vinculados a esta congregação.`,
                code: 'HAS_RELATIONS'
            });
            const linked = members.docs.filter(d => !isOutsideCongregationScope(d.data()));
            if (linked.length > 0) return relations('users', linked.length);

            for (const col of dataCollections) {
                const snap = await getDocs(query(collection(db, col), where('congregationId', '==', id)));
                if (!snap.empty) return relations(col, snap.size);
            }
        }

        // Se for force, poderíamos apagar tudo, mas no client-side é muito pesado.
        // O ideal é alertar o usuário para migrar os dados ou que a deleção forçada precisará limpar essas coleções manualmente.
        if (force) {
            for (const col of dataCollections) {
                const q = query(collection(db, col), where('congregationId', '==', id));
                const snap = await getDocs(q);
                if (!snap.empty) {
                    const batch = writeBatch(db);
                    snap.docs.forEach(d => batch.delete(d.ref));
                    await batch.commit();
                }
            }
        }

        // Um por um, pelo limite de leituras das regras
        for (const d of members.docs) {
            const updatedAt = new Date().toISOString();
            await updateDoc(d.ref, isOutsideCongregationScope(d.data())
                ? { congregationId: null, updatedAt }
                : { ...publisherPrivilege(d.data().role), congregationId: null, circuitCode: null, updatedAt });
        }

        const invites = await getDocs(query(collection(db, 'invites'), where('congregationId', '==', id)));
        await Promise.all(invites.docs.map(d => deleteDoc(d.ref)));

        await deleteDoc(doc(db, 'congregations', id));

        logActivity({
            level: 'WARN',
            category: 'ADMIN',
            action: 'CONGREGATION_DELETE',
            message: `CONGREGATION_DELETE: Congregação "${id}" excluída${force ? ' (deleção forçada com cascata)' : ''}`,
            targetId: id,
            details: `Modo: ${force ? 'Force (cascata)' : 'Normal'} | ID: ${id}`
        });

        return { success: true };
    } catch (error: any) {
        console.error("Error deleting congregation:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Migra dados de uma congregação antiga para um novo ID
 */
export async function migrateCongregation(oldId: string, newId: string) {
    try {
        if (!oldId || !newId || oldId === newId) throw new Error("IDs inválidos");

        // 1. Fetch old congregation
        const oldCongRef = doc(db, 'congregations', oldId);
        const oldCongSnap = await getDoc(oldCongRef);
        if (!oldCongSnap.exists()) throw new Error("Congregação original não encontrada.");

        const originalCong = oldCongSnap.data();

        // 2. Create new congregation
        const newCongRef = doc(db, 'congregations', newId);
        const newCongSnap = await getDoc(newCongRef);
        if (!newCongSnap.exists()) {
            await setDoc(newCongRef, {
                ...originalCong,
                updatedAt: new Date().toISOString()
            });
        }

        // O membro herda o circuito do destino, que pode já existir em outro circuito
        const newCircuitCode = await getCongregationCircuit(newId);

        // 3. Update related collections
        const collections = ['cities', 'users', 'territories', 'addresses', 'witnessing_points', 'shared_lists', 'visits', 'invites'];
        for (const collName of collections) {
            const q = query(collection(db, collName), where('congregationId', '==', oldId));
            const snapshot = await getDocs(q);

            if (!snapshot.empty) {
                let batch = writeBatch(db);
                let count = 0;
                for (const d of snapshot.docs) {
                    const inherits = collName === 'users' && !isOutsideCongregationScope(d.data());
                    batch.update(d.ref, inherits
                        ? { congregationId: newId, circuitCode: newCircuitCode }
                        : { congregationId: newId });
                    count++;
                    if (count === 400) {
                        await batch.commit();
                        batch = writeBatch(db);
                        count = 0;
                    }
                }
                if (count > 0) {
                    await batch.commit();
                }
            }
        }

        // 4. Delete old congregation
        await deleteDoc(oldCongRef);

        logActivity({
            level: 'WARN',
            category: 'ADMIN',
            action: 'CONGREGATION_MIGRATED',
            message: `CONGREGATION_MIGRATED: Congregação migrada de "${oldId}" para "${newId}"`,
            targetId: newId,
            details: `Origem: ${oldId} | Destino: ${newId}`,
            metadata: {
                oldId,
                newId,
                collectionsAffected: ['cities', 'users', 'territories', 'addresses', 'witnessing_points', 'shared_lists', 'visits', 'invites']
            }
        });

        return { success: true };
    } catch (error: any) {
        console.error("Migration error:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Atualiza um usuário (somente campos permitidos como name, role, congregationId)
 */
export async function updateUser(userId: string, data: any) {
    try {
        if (!userId) throw new Error("ID do usuário inválido");

        const userRef = doc(db, 'users', userId);
        const oldSnap = await getDoc(userRef);
        const oldData = oldSnap.exists() ? oldSnap.data() : null;
        const targetEmail = oldData?.email || userId;
        const now = new Date().toISOString();

        const oldRole = oldData?.role;
        const requestedRole: string = data.role ?? oldRole ?? 'PUBLICADOR';
        const nextCongregationId = data.congregationId !== undefined ? data.congregationId : oldData?.congregationId;
        const requestedCircuitId = data.circuitId !== undefined ? data.circuitId : oldData?.circuitId;
        const nextRole = resolveRoleForScope(requestedRole, nextCongregationId, requestedCircuitId);
        const involvesCircuit = data.circuitId !== undefined || oldRole === 'SC' || requestedRole === 'SC';

        const lostScope = nextRole !== requestedRole || Boolean(oldData?.congregationId && !nextCongregationId);
        const changesToSave = {
            ...data,
            ...(nextRole !== requestedRole ? { role: nextRole } : {}),
            ...(oldData?.roles && nextRole !== oldRole ? { roles: [nextRole] } : {}),
            ...(lostScope && resolveRole(nextRole, false) === 'PUBLICADOR' ? publisherPrivilege(nextRole) : {}),
            ...(oldRole === 'SC' && nextRole !== 'SC' && nextCongregationId
                ? { circuitCode: await getCongregationCircuit(nextCongregationId) }
                : {})
        };

        if (!involvesCircuit) {
            await setDoc(userRef, {
                ...changesToSave,
                updatedAt: now
            }, { merge: true });
        } else {
            const batch = writeBatch(db);
            const nextCircuitId = nextRole === 'SC' ? requestedCircuitId : null;

            // Limpa circuitos anteriores onde este usuário era superintendente
            const prevCircuitsSnap = await getDocs(query(collection(db, 'circuits'), where('overseerId', '==', userId)));
            prevCircuitsSnap.docs.forEach(d => {
                if (d.id !== nextCircuitId) {
                    batch.set(d.ref, {
                        overseerId: null,
                        overseerName: null,
                        overseerEmail: null,
                        updatedAt: now
                    }, { merge: true });
                }
            });

            if (nextRole === 'SC' && nextCircuitId) {
                const circuitRef = doc(db, 'circuits', nextCircuitId);
                const circuitSnap = await getDoc(circuitRef);
                if (!circuitSnap.exists()) {
                    return { success: false, error: 'Circuito selecionado não encontrado.' };
                }

                const prevOverseerId = circuitSnap.data()?.overseerId || null;
                if (prevOverseerId && prevOverseerId !== userId) {
                    const prevUserRef = doc(db, 'users', prevOverseerId);
                    const prevUserSnap = await getDoc(prevUserRef);
                    if (prevUserSnap.exists() && !isMasterEmail(prevUserSnap.data()?.email)) {
                        batch.set(prevUserRef, await circuitRemovalFields(prevUserSnap.data(), now), { merge: true });
                    }
                }

                batch.set(circuitRef, {
                    overseerId: userId,
                    overseerName: data.name ?? oldData?.name ?? oldData?.email ?? null,
                    overseerEmail: oldData?.email ?? null,
                    updatedAt: now
                }, { merge: true });
            }

            batch.set(userRef, {
                ...changesToSave,
                circuitId: nextCircuitId,
                updatedAt: now
            }, { merge: true });

            await batch.commit();
        }

        // Identifica alterações de privilégios/cargos e permissões
        const changes: string[] = [];
        if (oldRole !== nextRole) {
            changes.push(`Privilégio: "${oldRole || 'Nenhum'}" -> "${nextRole}"`);
        }
        if (data.congregationId !== undefined && oldData?.congregationId !== data.congregationId) {
            changes.push(`Congregação: "${oldData?.congregationId || 'Sem Congregação'}" -> "${data.congregationId || 'Sem Congregação'}"`);
        }
        if (data.circuitId !== undefined && oldData?.circuitId !== data.circuitId) {
            changes.push(`Circuito: "${oldData?.circuitId || 'Sem Circuito'}" -> "${data.circuitId || 'Sem Circuito'}"`);
        }
        if (data.permissions) {
            changes.push(`Permissões atualizadas`);
        }

        const actionName = data.role ? 'USER_ROLE_UPDATE' : 'USER_UPDATE';

        logActivity({
            level: 'WARN',
            category: 'MEMBERS',
            action: actionName,
            message: `${actionName}: Privilégios/Dados do membro "${targetEmail}" alterados`,
            congregationId: data.congregationId || oldData?.congregationId,
            details: `Alterações: [${changes.join(' | ') || 'Atualização de perfil'}] | TargetUID: ${userId}`
        });

        return { success: true, role: nextRole };
    } catch (error: any) {
        console.error("Error updating user:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Exclui um usuário e seus rastros de dados das coleções
 */
export async function deleteUser(userId: string, scopeCongregationId?: string | null) {
    try {
        if (!userId) throw new Error("ID do usuário inválido");

        // 1. Em listas compartilhadas ATIVAS atribuídas ao usuário, libera apenas assignedTo
        // para outro publicador poder assumir. Visitas e listas concluídas/arquivadas permanecem intactas.
        // Quem não é ADMIN só lista (e libera) cartões da própria congregação
        const listsQuery = query(
            collection(db, 'shared_lists'),
            where('assignedTo', '==', userId),
            ...(scopeCongregationId ? [where('congregationId', '==', scopeCongregationId)] : [])
        );
        const listsSnap = await getDocs(listsQuery);
        const releasePromises = listsSnap.docs
            .filter(d => {
                const st = d.data()?.status;
                return st !== 'completed' && st !== 'archived';
            })
            .map(d => updateDoc(d.ref, { assignedTo: null }));

        if (releasePromises.length > 0) {
            await Promise.all(releasePromises);
        }

        // 2. Excluir o usuário (e desvincular de circuitos se era SC)
        const userDocSnap = await getDoc(doc(db, 'users', userId));
        const userData = userDocSnap.exists() ? userDocSnap.data() : null;

        if (userData?.role === 'SC' || userData?.circuitId) {
            const circuitsSnap = await getDocs(query(collection(db, 'circuits'), where('overseerId', '==', userId)));
            if (!circuitsSnap.empty) {
                const now = new Date().toISOString();
                await Promise.all(circuitsSnap.docs.map(d => updateDoc(d.ref, {
                    overseerId: null,
                    overseerName: null,
                    overseerEmail: null,
                    updatedAt: now
                })));
            }
        }

        await deleteDoc(doc(db, 'users', userId));

        logActivity({
            level: 'WARN',
            category: 'MEMBERS',
            action: 'USER_DELETE',
            message: `USER_DELETE: Membro "${userData?.email || userData?.name || userId}" removido do sistema`,
            congregationId: userData?.congregationId || undefined,
            targetId: userId,
            targetUser: userData?.email || userData?.name || userId,
            details: `Cargo anterior: ${userData?.role || 'PUBLICADOR'} | CongregationID: ${userData?.congregationId || 'N/A'}`
        });

        return { success: true };
    } catch (error: any) {
        console.error("Error deleting user:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Repara um registro órfão
 */
export async function repairOrphanData(id: string, type: string, updates: any) {
    try {
        if (!id || !type || !updates) throw new Error("Parâmetros inválidos");

        const collectionName = type === 'address' ? 'addresses' :
            type === 'territory' ? 'territories' :
                type === 'witnessing' ? 'witnessing_points' :
                    type === 'visit' ? 'visits' :
                        type === 'city' ? 'cities' :
                            type === 'shared_lists' ? 'shared_lists' : type;

        const docRef = doc(db, collectionName, id);

        await updateDoc(docRef, {
            ...updates,
            updatedAt: new Date().toISOString()
        });

        return { success: true, id };
    } catch (error: any) {
        console.error("Error repairing orphan data:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Exclui em massa registros órfãos
 */
export async function bulkDeleteOrphans(ids: string[], originalCollectionName: string) {
    try {
        if (!ids || ids.length === 0 || !originalCollectionName) {
            throw new Error("IDs e coleção são obrigatórios.");
        }

        let batch = writeBatch(db);
        let count = 0;
        let total = 0;

        for (const id of ids) {
            batch.delete(doc(db, originalCollectionName, id));
            count++;
            total++;

            if (count === 400) {
                await batch.commit();
                batch = writeBatch(db);
                count = 0;
            }
        }

        if (count > 0) {
            await batch.commit();
        }

        return { success: true, count: total };
    } catch (error: any) {
        console.error("Error bulk deleting orphans:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Cria ou atualiza um circuito e sincroniza o Superintendente de Circuito (1:1)
 */
export async function saveCircuit(data: { id?: string; code: string; region?: string | null; overseerId?: string | null; category?: string | null }) {
    try {
        const normalizedCode = data.code.trim().toUpperCase();
        if (!/^[A-Z]{2}-\d{2}$/.test(normalizedCode)) {
            return { success: false, error: 'Código do circuito inválido (use o padrão XX-00).' };
        }
        if (data.id && normalizedCode !== data.id) {
            return { success: false, error: 'O código de um circuito existente não pode ser alterado.' };
        }

        const finalId = data.id || normalizedCode;
        const now = new Date().toISOString();
        const circuitRef = doc(db, 'circuits', finalId);
        const existingSnap = await getDoc(circuitRef);
        const previousOverseerId: string | null = existingSnap.exists() ? (existingSnap.data()?.overseerId || null) : null;
        const nextOverseerId: string | null = data.overseerId || null;

        const batch = writeBatch(db);
        let overseerName: string | null = null;
        let overseerEmail: string | null = null;

        if (nextOverseerId) {
            const nextUserRef = doc(db, 'users', nextOverseerId);
            const nextUserSnap = await getDoc(nextUserRef);
            if (!nextUserSnap.exists()) {
                return { success: false, error: 'Usuário selecionado não encontrado.' };
            }
            const nextUserData = nextUserSnap.data();
            if (nextUserData?.role === 'ADMIN' || isMasterEmail(nextUserData?.email)) {
                return { success: false, error: 'Não é possível associar um Administrador global como Superintendente de Circuito.' };
            }

            // Transferência automática caso o usuário já seja SC de outro circuito
            const otherCircuitsSnap = await getDocs(query(collection(db, 'circuits'), where('overseerId', '==', nextOverseerId)));
            otherCircuitsSnap.docs.forEach(otherDoc => {
                if (otherDoc.id !== finalId) {
                    batch.set(otherDoc.ref, {
                        overseerId: null,
                        overseerName: null,
                        overseerEmail: null,
                        updatedAt: now
                    }, { merge: true });
                }
            });

            batch.set(nextUserRef, {
                role: 'SC',
                circuitId: finalId,
                updatedAt: now
            }, { merge: true });

            overseerName = nextUserData?.name || nextUserData?.email || null;
            overseerEmail = nextUserData?.email || null;
        }

        if (previousOverseerId && previousOverseerId !== nextOverseerId) {
            const prevRef = doc(db, 'users', previousOverseerId);
            const prevSnap = await getDoc(prevRef);
            if (prevSnap.exists() && !isMasterEmail(prevSnap.data()?.email)) {
                batch.set(prevRef, await circuitRemovalFields(prevSnap.data(), now), { merge: true });
            }
        }

        const nextCategory = data.category || 'TRADITIONAL';
        if (!VALID_CONGREGATION_CATEGORIES.includes(nextCategory as any)) {
            return { success: false, error: `Tipo de circuito inválido: '${nextCategory}'.` };
        }

        batch.set(circuitRef, {
            code: finalId,
            region: data.region?.trim() || null,
            category: nextCategory,
            overseerId: nextOverseerId,
            overseerName,
            overseerEmail,
            updatedAt: now,
            ...(data.id ? {} : { createdAt: now })
        }, { merge: true });

        // Propaga o tipo para todas as congregações vinculadas a este circuito
        const relatedCongsSnap = await getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', finalId)));
        relatedCongsSnap.docs.forEach((congDoc) => {
            batch.update(congDoc.ref, { category: nextCategory, updatedAt: now });
        });

        await batch.commit();

        logActivity({
            level: 'INFO',
            category: 'ADMIN',
            action: 'CIRCUIT_SAVE',
            message: `CIRCUIT_SAVE: Circuito "${finalId}" salvo${nextOverseerId ? ` (SC: ${overseerEmail || nextOverseerId})` : ''}`,
            targetId: finalId
        });

        return { success: true, id: finalId };
    } catch (error: any) {
        console.error("Error saving circuit:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Exclui um circuito sem congregações e remove o privilégio do(s) Superintendente(s)
 */
export async function deleteCircuit(id: string) {
    try {
        const circuitRef = doc(db, 'circuits', id);
        const snap = await getDoc(circuitRef);
        const circuitCode = snap.exists() ? (snap.data()?.code || id) : id;
        const overseerId: string | null = snap.exists() ? (snap.data()?.overseerId || null) : null;

        // Toda congregação tem circuito: não se exclui um circuito em uso
        const congsSnap = await getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', circuitCode)));
        if (!congsSnap.empty) {
            return { success: false, error: `Não é possível excluir: há ${congsSnap.size} congregação(ões) neste circuito. Mude o circuito delas antes.` };
        }

        const batch = writeBatch(db);
        const now = new Date().toISOString();

        const usersByCircuitSnap = await getDocs(query(collection(db, 'users'), where('circuitId', '==', circuitCode)));
        const uidsToUnlink = new Set<string>();
        if (overseerId) uidsToUnlink.add(overseerId);
        usersByCircuitSnap.docs.forEach(d => uidsToUnlink.add(d.id));

        for (const uid of Array.from(uidsToUnlink)) {
            const uRef = doc(db, 'users', uid);
            const uSnap = await getDoc(uRef);
            if (uSnap.exists() && !isMasterEmail(uSnap.data()?.email)) {
                batch.set(uRef, await circuitRemovalFields(uSnap.data()!, now), { merge: true });
            }
        }

        batch.delete(circuitRef);
        await batch.commit();

        logActivity({
            level: 'WARN',
            category: 'ADMIN',
            action: 'CIRCUIT_DELETE',
            message: `CIRCUIT_DELETE: Circuito "${id}" excluído`,
            targetId: id
        });

        return { success: true };
    } catch (error: any) {
        console.error("Error deleting circuit:", error);
        return { success: false, error: error.message };
    }
}


