import { test, expect } from '@playwright/test';
import { emulatorAvailable, getDoc } from './actions/emulator';
import {
    assignFixture,
    assignTerritoryViaUi,
    returnFixture,
    returnTerritoryViaUi,
    seedTerritoryFixture,
} from './actions/test-actions';

/**
 * Fluxos centrais de território contra o Firebase Emulator (issue #29).
 *
 * Skip só condicional: sem emulador de pé (Firestore 8080 + Auth 9099) não há
 * o que executar e o motivo vai na mensagem. Com emulador — CI
 * (`playwright.yml`) e local com `emulators:exec` — os dois fluxos executam
 * de verdade e afirmam o estado final na interface E no Firestore do
 * emulador: quebrar a mutação de designar/devolver deixa o teste vermelho.
 *
 * Os testes de concorrência/transação (Flow 3 e 4) seguem nos testes de
 * integração (Jest + Emulator), fora do E2E de interface.
 */
test.describe('Core Mutations (Territórios)', () => {
    // Login + compilação fria da rota + mutação passam dos 30s padrão em
    // máquina lenta; o teto maior não mascara falha, só espera a interface.
    test.describe.configure({ timeout: 180_000 });

    test.beforeEach(async () => {
        const emulator = await emulatorAvailable();
        test.skip(
            !emulator.ok,
            `Firebase Emulator indisponível (${emulator.reason}); ` +
            'rode via CI (playwright.yml) ou `firebase emulators:exec --only firestore,auth --project demo-test "npm run test:e2e"`.',
        );
    });

    test('Flow 1: designar território pela interface grava cartão ativo e território emprestado', async ({ page }) => {
        const fx = assignFixture;
        await seedTerritoryFixture(fx, { assigned: false });

        await assignTerritoryViaUi(page, fx);

        // Estado final no Firestore do emulador.
        await expect.poll(async () => {
            const territory = await getDoc(`territories/${fx.territoryId}`);
            return {
                status: territory?.status,
                assignedTo: territory?.assignedTo,
                activeLinkId: territory?.activeLinkId,
                activeLinkIds: territory?.activeLinkIds,
                assignedToUsers: territory?.assignedToUsers,
            };
        }, { timeout: 15_000 }).toEqual({
            status: 'Emprestado',
            assignedTo: fx.publisherId,
            activeLinkId: fx.territoryId,
            activeLinkIds: [fx.territoryId],
            assignedToUsers: [fx.publisherId],
        });

        const card = await getDoc(`shared_lists/${fx.territoryId}`);
        expect(card).toMatchObject({
            type: 'territory',
            status: 'active',
            congregationId: fx.congregationId,
            items: [fx.territoryId],
            assignedTo: fx.publisherId,
            assignedName: fx.publisherName,
        });
        expect(card?.shareToken).toBeTruthy();

        const snapshot = await getDoc(`shared_list_snapshots/${fx.territoryId}_${fx.territoryId}`);
        expect(snapshot).toMatchObject({ sharedListId: fx.territoryId, itemId: fx.territoryId, type: 'territory' });
    });

    test('Flow 2: devolver território pela interface libera o território no Firestore', async ({ page }) => {
        const fx = returnFixture;
        await seedTerritoryFixture(fx, { assigned: true });

        await returnTerritoryViaUi(page, fx);

        // Estado final no Firestore do emulador: território livre de novo.
        await expect.poll(async () => {
            const territory = await getDoc(`territories/${fx.territoryId}`);
            return {
                status: territory?.status,
                assignedTo: territory?.assignedTo,
                activeLinkId: territory?.activeLinkId,
                activeLinkIds: territory?.activeLinkIds,
                assignedToUsers: territory?.assignedToUsers,
            };
        }, { timeout: 15_000 }).toEqual({
            status: 'Disponível',
            assignedTo: null,
            activeLinkId: null,
            activeLinkIds: [],
            assignedToUsers: [],
        });

        // O retrato do território no cartão fica marcado como devolvido.
        const snapshot = await getDoc(`shared_list_snapshots/${fx.territoryId}_${fx.territoryId}`);
        expect((snapshot?.data as Record<string, unknown> | undefined)?.visitStatus).toBe('completed');
    });
});
