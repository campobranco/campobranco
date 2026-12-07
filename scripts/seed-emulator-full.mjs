import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';

const app = initializeApp({ projectId: 'campobrancodev' });
const db = getFirestore(app, 'default');

const CIRCUITS = [
    { code: 'ES-07', region: 'Região Espanhol', type: 'FOREIGN_LANGUAGE' },
    { code: 'LS-04', region: 'Interior de São Paulo', type: 'SIGN_LANGUAGE' },
    { code: 'SP-56', region: 'Grande São Paulo', type: 'TRADITIONAL' },
];

const VISIT_STATUSES = ['contacted', 'notContacted', 'moved', 'doNotVisit'];
const GENDERS = ['HOMEM', 'MULHER', 'CASAL'];
const HOURS = [9, 10, 14, 16, 19, 20]; // manhã, tarde, noite
const PUBLISHER_NAMES = [
    'Lucas Silva',
    'Mariana Costa',
    'Gabriel Oliveira',
    'Ana Paula Souza',
    'Rafael Santos',
    'Beatriz Almeida',
    'Thiago Pereira',
    'Juliana Ferreira',
];
const STREET_NAMES = [
    'Rua das Acácias',
    'Avenida Brasil',
    'Rua São João',
    'Rua Tiradentes',
    'Rua Dom Pedro II',
    'Rua das Palmeiras',
    'Rua Sete de Setembro',
    'Rua Quinze de Novembro',
    'Avenida Paulista',
    'Rua Marechal Deodoro',
    'Rua dos Ipês',
    'Rua Santa Catarina',
    'Rua Rio Branco',
    'Rua Duque de Caxias',
    'Rua Castro Alves',
];

const PLACE_NAMES = [
    'Jardim das Flores',
    'Bosque dos Ipês',
    'Vila Esperança',
    'Parque das Palmeiras',
    'Bela Vista do Sul',
    'Alto da Colina',
    'Jardim Primavera',
    'Recanto do Sol',
    'Campos Verdes',
    'Morada do Bosque',
    'Portal das Águas',
    'Estância Oliveira',
    'Vale dos Pinheiros',
    'Jardim Europa',
    'Vila Mariana',
];

let batch = db.batch();
let opCount = 0;
let totalOps = 0;

async function commitIfNeeded(force = false) {
    if (opCount >= 400 || (force && opCount > 0)) {
        await batch.commit();
        totalOps += opCount;
        batch = db.batch();
        opCount = 0;
    }
}

function addSet(col, id, data) {
    batch.set(db.collection(col).doc(id), data);
    opCount++;
}

async function main() {
    console.log('Iniciando seed no Firestore Emulator (demo-test)...');
    const now = Date.now();
    const fiveYearsMs = 5 * 365 * 24 * 60 * 60 * 1000;

    for (let cIdx = 0; cIdx < CIRCUITS.length; cIdx++) {
        const circuit = CIRCUITS[cIdx];
        addSet('circuits', circuit.code, {
            code: circuit.code,
            region: circuit.region,
            category: circuit.type,
            overseerId: null,
            overseerName: null,
            createdAt: Timestamp.now(),
        });
        await commitIfNeeded();

        for (let gIdx = 1; gIdx <= 3; gIdx++) {
            const congId = `${circuit.code.toLowerCase().replace('-', '')}_cong_${gIdx}`;
            const congCode = `${cIdx + 1}0${gIdx}00${gIdx}`;
            const termType = gIdx % 2 === 0 ? 'neighborhood' : 'city';

            const CONG_NAMES = [
                ['Espanhol Centro', 'Espanhol Sul', 'Espanhol Norte'],
                ['LS Catanduva', 'LS Ribeirão Preto', 'LS São José do Rio Preto'],
                ['Congregação Central', 'Congregação Bom Pastor', 'Congregação Jardim das Flores'],
            ];
            addSet('congregations', congId, {
                name: CONG_NAMES[cIdx][gIdx - 1],
                code: congCode,
                circuitCode: circuit.code,
                circuitId: circuit.code,
                city: `Cidade ${gIdx}`,
                category: circuit.type,
                congregationType: circuit.type,
                termType,
                startDate: '2021-09-01',
                createdAt: Timestamp.now(),
            });
            await commitIfNeeded();

            console.log(`Populando ${CONG_NAMES[cIdx][gIdx - 1]} (${circuit.code})...`);
            let dnvReviewCount = 0;

            for (let cityIdx = 1; cityIdx <= 10; cityIdx++) {
                const cityId = `${congId}_city_${cityIdx}`;
                const cityName = PLACE_NAMES[(cityIdx + gIdx * 3 + cIdx * 5) % PLACE_NAMES.length];

                addSet('cities', cityId, {
                    name: cityName,
                    congregationId: congId,
                    createdAt: Timestamp.now(),
                });
                await commitIfNeeded();

                // 3 pontos de Testemunho Público por cidade/bairro
                const WP_NAMES = ['Praça Central', 'Terminal Rodoviário', 'Calçadão Comercial'];
                for (let wpIdx = 1; wpIdx <= 3; wpIdx++) {
                    addSet('witnessing_points', `${cityId}_wp_${wpIdx}`, {
                        name: `${WP_NAMES[wpIdx - 1]} - ${cityName}`,
                        address: `${STREET_NAMES[(cityIdx + wpIdx) % STREET_NAMES.length]}, ${wpIdx * 100}`,
                        cityId,
                        congregationId: congId,
                        lat: -21.13 + (cityIdx * 0.005) + (wpIdx * 0.001),
                        lng: -48.97 + (gIdx * 0.005) + (wpIdx * 0.001),
                        status: 'AVAILABLE',
                        activeUsers: [],
                        createdAt: Timestamp.now(),
                    });
                    await commitIfNeeded();
                }

                for (let tIdx = 1; tIdx <= 10; tIdx++) {
                    const terrId = `${cityId}_terr_${tIdx}`;
                    const terrNum = String(tIdx).padStart(2, '0');

                    addSet('territories', terrId, {
                        name: terrNum,
                        description: `${cityName} - Quadra ${tIdx}`,
                        cityId,
                        congregationId: congId,
                        status: 'FREE',
                        createdAt: Timestamp.now(),
                    });
                    await commitIfNeeded();

                    // 2 pontos de referência por território
                    const REF_NAMES = ['Padaria Central', 'Escola Municipal'];
                    for (let refIdx = 1; refIdx <= 2; refIdx++) {
                        addSet('reference_points', `${terrId}_ref_${refIdx}`, {
                            name: `${REF_NAMES[refIdx - 1]} ${tIdx}`,
                            description: `Ponto de referência da quadra ${tIdx}`,
                            territoryId: terrId,
                            cityId,
                            congregationId: congId,
                            lat: -21.13 + (cityIdx * 0.005) + (tIdx * 0.0005) + (refIdx * 0.0002),
                            lng: -48.97 + (gIdx * 0.005) + (refIdx * 0.0003),
                            createdAt: Timestamp.now(),
                        });
                        await commitIfNeeded();
                    }

                    // Remove documentos legados de execuções anteriores do seed
                    batch.delete(db.collection('shared_lists').doc(`${terrId}_list_1`));
                    batch.delete(db.collection('shared_lists').doc(`${terrId}_list_2`));
                    opCount += 2;
                    await commitIfNeeded();

                    // Histórico de listas compartilhadas concluídas:
                    // 100% de cobertura de 2021-2022 até 2025-2026, e ~60% no ano corrente (2026-2027)
                    const pastYears = [2022, 2023, 2024, 2025, 2026];
                    for (let yIdx = 0; yIdx < pastYears.length; yIdx++) {
                        const yr = pastYears[yIdx];
                        // Ciclos variados: maioria 2-4, alguns 1, alguns até 8
                        const cycleCounts = [3, 2, 4, 2, 8, 1, 3, 4, 2, 6];
                        const numCycles = cycleCounts[(tIdx + yIdx + cityIdx) % cycleCounts.length];
                        for (let cyc = 0; cyc < numCycles; cyc++) {
                            const syMonth = (cyc * 2 + (tIdx % 3)) % 12;
                            const actualYear = syMonth < 4 ? yr - 1 : yr;
                            const actualMonth = syMonth < 4 ? syMonth + 8 : syMonth - 4;
                            const histReturned = new Date(actualYear, actualMonth, 5 + ((tIdx + cyc * 3) % 20), HOURS[(tIdx + cyc) % HOURS.length], 15, 0, 0);
                            const histCreated = new Date(histReturned.getTime() - (10 + (cyc % 7)) * 24 * 60 * 60 * 1000);
                            const listId = `${terrId}_list_${yr}_${cyc}`;

                            addSet('shared_lists', listId, {
                                congregationId: congId,
                                territoryId: terrId,
                                cityId,
                                type: 'territory',
                                items: [terrId],
                                title: `${terrNum} • ${cityName}`,
                                status: 'completed',
                                assignedName: PUBLISHER_NAMES[(tIdx + yIdx + cityIdx + cyc) % PUBLISHER_NAMES.length],
                                createdAt: Timestamp.fromDate(histCreated),
                                returnedAt: Timestamp.fromDate(histReturned),
                            });
                            await commitIfNeeded();
                        }
                    }

                    const currentLimit = [2, 4, 5, 7, 8, 9, 3, 10, 1, 6][(cityIdx - 1) % 10];
                    if (tIdx <= currentLimit) {
                        const curOffsets = [2, 15, 35, 55, 75, 10, 25, 45, 65, 85];
                        const isInProgress = tIdx === currentLimit && currentLimit < 10; // alguns em andamento (sem returnedAt)
                        const histReturned = new Date(now - curOffsets[(tIdx + cityIdx) % curOffsets.length] * 24 * 60 * 60 * 1000);
                        histReturned.setHours(HOURS[tIdx % HOURS.length], 20, 0, 0);
                        const histCreated = new Date(histReturned.getTime() - 12 * 24 * 60 * 60 * 1000);
                        addSet('shared_lists', `${terrId}_list_current`, {
                            congregationId: congId,
                            territoryId: terrId,
                            cityId,
                            type: 'territory',
                            items: [terrId],
                            title: `${terrNum} • ${cityName}`,
                            status: isInProgress ? 'active' : 'completed',
                            assignedName: PUBLISHER_NAMES[(tIdx + cityIdx) % PUBLISHER_NAMES.length],
                            createdAt: Timestamp.fromDate(histCreated),
                            ...(isInProgress ? {} : { returnedAt: Timestamp.fromDate(histReturned) }),
                        });
                        await commitIfNeeded();
                    } else {
                        batch.delete(db.collection('shared_lists').doc(`${terrId}_list_current`));
                        opCount++;
                        await commitIfNeeded();
                    }

                    const terrAddresses = [];
                    for (let aIdx = 1; aIdx <= 10; aIdx++) {
                        const addrId = `${terrId}_addr_${aIdx}`;
                        const status = VISIT_STATUSES[(aIdx + tIdx + cityIdx) % VISIT_STATUSES.length];
                        const hour = HOURS[(aIdx + tIdx) % HOURS.length];
                        const daysAgo = tIdx <= currentLimit
                            ? (aIdx * 3 + tIdx * 2)
                            : (120 + aIdx * 15 + tIdx * 20);
                        const visitDate = new Date(now - daysAgo * 24 * 60 * 60 * 1000);
                        visitDate.setHours(hour, (aIdx * 7) % 60, 0, 0);

                        const streetName = STREET_NAMES[(aIdx * 3 + tIdx * 7 + cityIdx) % STREET_NAMES.length];
                        const hasNumber = circuit.type !== 'TRADITIONAL' || status === 'doNotVisit';
                        const addrNumber = hasNumber ? String(aIdx * 10 + tIdx) : '';
                        const isDnv = status === 'doNotVisit';
                        let addrIsActive = true;
                        if (isDnv) {
                            if (dnvReviewCount < 2) {
                                addrIsActive = true;
                                dnvReviewCount++;
                            } else {
                                addrIsActive = false;
                            }
                        }
                        const addrData = {
                            street: hasNumber ? `${streetName}, ${addrNumber}` : streetName,
                            number: addrNumber,
                            territoryId: terrId,
                            cityId,
                            congregationId: congId,
                            visitStatus: status,
                            isActive: addrIsActive,
                            lastVisitedAt: visitDate.toISOString(),
                            lat: -21.13 + (cityIdx * 0.005) + (tIdx * 0.0005),
                            lng: -48.97 + (aIdx * 0.0005) + (gIdx * 0.005),
                            createdAt: Timestamp.now(),
                        };

                        if (circuit.type !== 'TRADITIONAL') {
                            const g = GENDERS[(aIdx + tIdx) % GENDERS.length];
                            addrData.gender = g;
                            addrData.residentsCount = g === 'CASAL' ? 2 : 1;
                        }

                        addSet('addresses', addrId, addrData);
                        if (tIdx <= currentLimit) {
                            addSet('shared_list_snapshots', `${terrId}_list_current_${addrId}`, {
                                sharedListId: `${terrId}_list_current`,
                                itemId: addrId,
                                congregationId: congId,
                                territoryId: terrId,
                                data: { id: addrId, ...addrData },
                            });
                        }
                        terrAddresses.push({ id: addrId, ...addrData });
                        await commitIfNeeded();

                        const visitsCount = (aIdx % 2 === 0) ? 3 : 2;
                        for (let vIdx = 1; vIdx <= visitsCount; vIdx++) {
                            const vDate = new Date(visitDate.getTime() - (visitsCount - vIdx) * (45 + vIdx * 15) * 24 * 60 * 60 * 1000);
                            vDate.setHours(HOURS[(aIdx + tIdx + vIdx) % HOURS.length], (aIdx * 7 + vIdx * 11) % 60, 0, 0);
                            const vStatus = vIdx === visitsCount ? status : (vIdx % 2 === 1 ? 'notContacted' : 'contacted');
                            const visitId = `${addrId}_v${vIdx}`;
                            addSet('visits', visitId, {
                                addressId: addrId,
                                territoryId: terrId,
                                cityId,
                                congregationId: congId,
                                status: vStatus,
                                userName: PUBLISHER_NAMES[(aIdx + tIdx + cityIdx + vIdx) % PUBLISHER_NAMES.length],
                                date: vDate.toISOString(),
                                visitDate: vDate.toISOString(),
                                createdAt: vDate.toISOString(),
                            });
                            await commitIfNeeded();
                        }
                    }
                }
            }
        }
    }

    await commitIfNeeded(true);
    console.log(`Seed concluído! Total de documentos gravados: ${totalOps}`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Erro no seed:', err);
    process.exit(1);
});
