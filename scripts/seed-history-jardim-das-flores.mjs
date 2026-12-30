/**
 * Popula histórico variado de visitas para a congregação google-play-review-demo
 * (Congregação Jardim das Flores) no projeto campobrancodev:
 * - 2024-2025 (set/2024 - ago/2025): 100% dos territórios com visitas
 * - 2025-2026 (set/2025 - ago/2026): 100% dos territórios com visitas
 * - 2026-2027 (set/2026 - nov/2026): parcial (~72% dos territórios, NÃO 100%)
 * - Horários variados (Manhã, Tarde, Noite) e status variados (contacted / notContacted)
 */

import fs from 'fs';
import { initializeApp } from 'firebase/app';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import {
    getFirestore,
    collection,
    getDocs,
    query,
    where,
    addDoc,
    deleteDoc,
    doc,
    Timestamp,
} from 'firebase/firestore';

const CONG_ID = 'google-play-review-demo';

const env = Object.fromEntries(
    fs.readFileSync('.env.development', 'utf8')
        .split(/\r?\n/)
        .filter(l => l && !l.startsWith('#') && l.includes('='))
        .map(l => {
            const i = l.indexOf('=');
            return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')];
        })
);

const app = initializeApp({
    apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
});

const auth = getAuth(app);
const email = process.argv[2] || process.env.SEED_EMAIL;
const password = process.argv[3] || process.env.SEED_PASSWORD;
if (!email || !password) {
    console.error('Informe as credenciais: argumentos <email> <senha> ou SEED_EMAIL e SEED_PASSWORD.');
    process.exit(1);
}
const cred = await signInWithEmailAndPassword(auth, email, password);
const userId = cred.user.uid;
const db = getFirestore(app, env.NEXT_PUBLIC_FIREBASE_DATABASE_ID);

// 1. Buscar territórios e endereços da congregação
const terrSnap = await getDocs(query(collection(db, 'territories'), where('congregationId', '==', CONG_ID)));
const territories = terrSnap.docs.map(d => ({ id: d.id, ...d.data() }));

const addrSnap = await getDocs(query(collection(db, 'addresses'), where('congregationId', '==', CONG_ID)));
const addressesByTerr = {};
addrSnap.docs.forEach(d => {
    const data = d.data();
    if (!addressesByTerr[data.territoryId]) addressesByTerr[data.territoryId] = [];
    addressesByTerr[data.territoryId].push({ id: d.id, ...data });
});

console.log(`Territórios encontrados: ${territories.length}, Endereços: ${addrSnap.size}`);

// 2. Limpar visitas e shared_lists antigas dessa congregação
const oldVisits = await getDocs(query(collection(db, 'visits'), where('congregationId', '==', CONG_ID)));
for (const d of oldVisits.docs) {
    await deleteDoc(doc(db, 'visits', d.id));
}
const oldLists = await getDocs(query(collection(db, 'shared_lists'), where('congregationId', '==', CONG_ID)));
for (const d of oldLists.docs) {
    await deleteDoc(doc(db, 'shared_lists', d.id));
}
console.log(`Removidos: ${oldVisits.size} visitas, ${oldLists.size} shared_lists.`);

const HOURS_POOL = [
    9, 9, 10, 10, 11,       // Manhã
    14, 15, 16, 17,         // Tarde
    18, 19, 20              // Noite
];
const PUBLISHERS = ['Carlos Silva', 'Ana Paula', 'Marcos Oliveira', 'Juliana Santos', 'Pedro Costa'];

function makeDate(year, monthIndex0, day, hour, minute) {
    // Horário de Brasília (-03:00) -> UTC +3h
    return new Date(Date.UTC(year, monthIndex0, day, hour + 3, minute, 0));
}

let created = 0;

async function createVisit(terr, dateObj, idx) {
    const addrs = addressesByTerr[terr.id] || [];
    const addrId = addrs.length > 0 ? addrs[idx % addrs.length].id : `addr_${terr.id}`;
    const status = idx % 3 === 0 ? 'notContacted' : 'contacted';
    const publisherName = PUBLISHERS[idx % PUBLISHERS.length];

    await addDoc(collection(db, 'visits'), {
        congregationId: CONG_ID,
        territoryId: terr.id,
        addressId: addrId,
        userId,
        publisherName,
        status,
        visitDate: dateObj.toISOString(),
        notes: '',
        createdAt: Timestamp.fromDate(dateObj),
    });

    const assignedDate = new Date(dateObj.getTime() - (7 + (idx % 14)) * 86400000);
    await addDoc(collection(db, 'shared_lists'), {
        congregationId: CONG_ID,
        territoryId: terr.id,
        items: [terr.id],
        type: 'territory',
        status: 'completed',
        assignedTo: userId,
        assignedName: publisherName,
        createdAt: Timestamp.fromDate(assignedDate),
        assignedAt: Timestamp.fromDate(assignedDate),
        returnedAt: Timestamp.fromDate(dateObj),
        completedAt: Timestamp.fromDate(dateObj),
    });

    created++;
}

function expandMonthOffsets(counts) {
    const offsets = [];
    counts.forEach((count, m) => {
        for (let k = 0; k < count; k++) offsets.push(m);
    });
    return offsets;
}

const ROUNDS_PATTERN = [2, 3, 4, 1, 5, 2, 3, 6, 4, 2, 7, 3];

// 3. Ano de Serviço 2024-2025 (Set/2024 a Ago/2025) - 100% dos territórios, 1x a 7x rodadas variadas
const dist2425 = expandMonthOffsets([2, 5, 3, 1, 4, 6, 2, 3, 5, 4, 1, 3]);
for (let i = 0; i < territories.length; i++) {
    const baseMonthOffset = dist2425[i % dist2425.length];
    const rounds = ROUNDS_PATTERN[i % ROUNDS_PATTERN.length];
    for (let r = 0; r < rounds; r++) {
        const mOff = (baseMonthOffset + r * 2) % 12;
        const year = mOff < 4 ? 2024 : 2025;
        const month = (8 + mOff) % 12;
        const day = 2 + ((i * 5 + r * 7) % 25);
        const hour = HOURS_POOL[(i + r) % HOURS_POOL.length];
        await createVisit(territories[i], makeDate(year, month, day, hour, (i * 13 + r * 11) % 60), i + r);
    }
}

// 4. Ano de Serviço 2025-2026 (Set/2025 a Ago/2026) - 100% dos territórios, 1x a 7x rodadas variadas
const dist2526 = expandMonthOffsets([3, 1, 6, 4, 2, 5, 3, 4, 2, 6, 1, 2]);
for (let i = 0; i < territories.length; i++) {
    const baseMonthOffset = dist2526[i % dist2526.length];
    const rounds = ROUNDS_PATTERN[(i + 3) % ROUNDS_PATTERN.length];
    for (let r = 0; r < rounds; r++) {
        const mOff = (baseMonthOffset + r * 2) % 12;
        const year = mOff < 4 ? 2025 : 2026;
        const month = (8 + mOff) % 12;
        const day = 2 + ((i * 7 + r * 5) % 25);
        const hour = HOURS_POOL[(i + 3 + r) % HOURS_POOL.length];
        await createVisit(territories[i], makeDate(year, month, day, hour, (i * 17 + r * 7) % 60), i + r + 1);
    }
}

// 5. Ano de Serviço corrente 2026-2027 (Set/2026 a Nov/2026) - Parcial (~72%, NÃO 100%), 1x a 4x rodadas variadas
const partialCount = Math.floor(territories.length * 0.72);
const dist2627 = expandMonthOffsets([6, 13, 9]);
const rounds2627 = [2, 3, 1, 4, 2, 3, 2, 1, 4, 2];
for (let i = 0; i < partialCount; i++) {
    const baseMonthOffset = dist2627[i % dist2627.length];
    const rounds = rounds2627[i % rounds2627.length];
    for (let r = 0; r < rounds; r++) {
        const mOff = (baseMonthOffset + r) % 3; // Set, Out, Nov 2026
        const month = 8 + mOff;
        const day = 2 + ((i * 3 + r * 6) % 26);
        const hour = HOURS_POOL[(i + 5 + r) % HOURS_POOL.length];
        await createVisit(territories[i], makeDate(2026, month, day, hour, (i * 11 + r * 13) % 60), i + r + 2);
    }
}

console.log(`Concluído! Total de visitas criadas para ${CONG_ID}: ${created}`);
process.exit(0);
