import { collection, query, where, getDocs, doc, getDoc, setDoc, deleteDoc, writeBatch, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { logActivity } from './audit_logs';
import { isMasterEmail } from '../rbac';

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

/**
 * Copia o circuito da congregação para `users.circuitCode`, campo usado pela consulta e pela
 * regra do Superintendente de Circuito. Grava apenas quem está divergente.
 * SC e ADMIN ficam de fora: o circuito do SC é o `circuitId`.
 */
export async function syncMembersCircuitCode(congregationId: string, circuitCode: string | null) {
    const snap = await getDocs(query(collection(db, 'users'), where('congregationId', '==', congregationId)));
    const outdated = snap.docs.filter(d => {
        const data = d.data() as any;
        return !['SC', 'ADMIN'].includes(data.role) && (data.circuitCode ?? null) !== circuitCode;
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
        const { id, name, city, category, termType, customId, code, circuitCode, startDate } = data;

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
            circuitCode: circuitCode || null,
            startDate: startDate || null,
            updatedAt: new Date().toISOString()
        }, { merge: true });

        await syncMembersCircuitCode(finalId, circuitCode || null);

        return { success: true, id: finalId };
    } catch (error: any) {
        console.error("Error saving congregation:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Deleta uma congregação
 */
export async function deleteCongregation(id: string, force: boolean = false) {
    try {
        if (!force) {
            // Check for relations before deleting
            const collectionsToCheck = ['users', 'territories', 'cities', 'shared_lists'];
            for (const col of collectionsToCheck) {
                const q = query(collection(db, col), where('congregationId', '==', id));
                const snap = await getDocs(q);
                if (!snap.empty) {
                    return { success: false, error: `Não é possível excluir. Existem registros (${snap.size}) em '${col}' vinculados a esta congregação.`, code: 'HAS_RELATIONS' };
                }
            }
        }

        // Se for force, poderíamos apagar tudo, mas no client-side é muito pesado.
        // O ideal é alertar o usuário para migrar os dados ou que a deleção forçada precisará limpar essas coleções manualmente.
        if (force) {
            const collectionsToClean = ['users', 'territories', 'cities', 'shared_lists', 'addresses', 'visits', 'witnessing_points'];
            for (const col of collectionsToClean) {
                const q = query(collection(db, col), where('congregationId', '==', id));
                const snap = await getDocs(q);
                if (!snap.empty) {
                    const batch = writeBatch(db);
                    snap.docs.forEach(d => batch.delete(d.ref));
                    await batch.commit();
                }
            }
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

        // 3. Update related collections
        const collections = ['cities', 'users', 'territories', 'addresses', 'witnessing_points', 'shared_lists', 'visits', 'invites'];
        for (const collName of collections) {
            const q = query(collection(db, collName), where('congregationId', '==', oldId));
            const snapshot = await getDocs(q);

            if (!snapshot.empty) {
                let batch = writeBatch(db);
                let count = 0;
                for (const d of snapshot.docs) {
                    batch.update(d.ref, { congregationId: newId });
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

        // A congregação de destino pode já existir em outro circuito
        const finalCongSnap = await getDoc(newCongRef);
        await syncMembersCircuitCode(newId, finalCongSnap.data()?.circuitCode || null);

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

export function resolveRoleAfterCircuitRemoval(congregationId?: string | null): 'ANCIAO' | 'PUBLICADOR' {
    return congregationId ? 'ANCIAO' : 'PUBLICADOR';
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
        const nextRole = data.role ?? oldRole;
        const involvesCircuit = data.circuitId !== undefined || oldRole === 'SC' || nextRole === 'SC';

        if (!involvesCircuit) {
            await setDoc(userRef, {
                ...data,
                updatedAt: now
            }, { merge: true });
        } else {
            const batch = writeBatch(db);
            const nextCircuitId = nextRole === 'SC'
                ? (data.circuitId !== undefined ? (data.circuitId || null) : (oldData?.circuitId || null))
                : null;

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
                    if (prevUserSnap.exists() && prevUserSnap.data()?.role !== 'ADMIN') {
                        batch.set(prevUserRef, {
                            role: resolveRoleAfterCircuitRemoval(prevUserSnap.data()?.congregationId),
                            circuitId: null,
                            updatedAt: now
                        }, { merge: true });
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
                ...data,
                circuitId: nextCircuitId,
                updatedAt: now
            }, { merge: true });

            await batch.commit();
        }

        // Identifica alterações de privilégios/cargos e permissões
        const changes: string[] = [];
        if (data.role && oldData?.role !== data.role) {
            changes.push(`Cargo: "${oldData?.role || 'Sem Cargo'}" -> "${data.role}"`);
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

        return { success: true };
    } catch (error: any) {
        console.error("Error updating user:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Exclui um usuário e seus rastros de dados das coleções
 */
export async function deleteUser(userId: string) {
    try {
        if (!userId) throw new Error("ID do usuário inválido");

        // 1. Em listas compartilhadas ATIVAS atribuídas ao usuário, libera apenas assignedTo
        // para outro publicador poder assumir. Visitas e listas concluídas/arquivadas permanecem intactas.
        const listsQuery = query(collection(db, 'shared_lists'), where('assignedTo', '==', userId));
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
            if (prevSnap.exists() && prevSnap.data()?.role !== 'ADMIN') {
                batch.set(prevRef, {
                    role: resolveRoleAfterCircuitRemoval(prevSnap.data()?.congregationId),
                    circuitId: null,
                    updatedAt: now
                }, { merge: true });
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
 * Exclui um circuito e desvincula seu(s) Superintendente(s)
 */
export async function deleteCircuit(id: string) {
    try {
        const circuitRef = doc(db, 'circuits', id);
        const snap = await getDoc(circuitRef);
        const circuitCode = snap.exists() ? (snap.data()?.code || id) : id;
        const overseerId: string | null = snap.exists() ? (snap.data()?.overseerId || null) : null;

        const batch = writeBatch(db);
        const now = new Date().toISOString();

        const usersByCircuitSnap = await getDocs(query(collection(db, 'users'), where('circuitId', '==', circuitCode)));
        const uidsToUnlink = new Set<string>();
        if (overseerId) uidsToUnlink.add(overseerId);
        usersByCircuitSnap.docs.forEach(d => uidsToUnlink.add(d.id));

        for (const uid of Array.from(uidsToUnlink)) {
            const uRef = doc(db, 'users', uid);
            const uSnap = await getDoc(uRef);
            if (uSnap.exists() && uSnap.data()?.role !== 'ADMIN') {
                batch.set(uRef, {
                    role: resolveRoleAfterCircuitRemoval(uSnap.data()?.congregationId),
                    circuitId: null,
                    updatedAt: now
                }, { merge: true });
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


