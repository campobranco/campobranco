import { Page, expect } from '@playwright/test';
import { deleteDoc, ensureAuthUser, getDoc, setDoc } from './emulator';

/**
 * Fixture E2E de designar/devolver território (issue #29).
 *
 * Cada fluxo tem congregação, território, ancião e publicador próprios: os
 * dois podem rodar em paralelo e em retry sem um pisar no estado do outro.
 * O ancião é um usuário real de e-mail/senha do Auth Emulator com perfil
 * ANCIAO na congregação do território — é ele quem gera o link e devolve,
 * pelas regras de verdade (sem master).
 */
export interface TerritoryFixture {
    congregationId: string;
    cityId: string;
    territoryId: string;
    territoryName: string;
    addressId: string;
    publisherId: string;
    publisherName: string;
    elderEmail: string;
    elderPassword: string;
    elderName: string;
    shareToken: string;
}

export const assignFixture: TerritoryFixture = {
    congregationId: 'e2e-cong-assign',
    cityId: 'e2e-city-assign',
    territoryId: 'e2e-terr-assign',
    territoryName: 'E2E-01',
    addressId: 'e2e-addr-assign',
    publisherId: 'e2e-pub-assign',
    publisherName: 'Publicador E2E Designar',
    elderEmail: 'e2e-anciao-designar@example.com',
    elderPassword: 'e2e-senha-designar',
    elderName: 'Ancião E2E Designar',
    shareToken: 'e2e-token-designar',
};

export const returnFixture: TerritoryFixture = {
    congregationId: 'e2e-cong-return',
    cityId: 'e2e-city-return',
    territoryId: 'e2e-terr-return',
    territoryName: 'E2E-02',
    addressId: 'e2e-addr-return',
    publisherId: 'e2e-pub-return',
    publisherName: 'Publicador E2E Devolver',
    elderEmail: 'e2e-anciao-devolver@example.com',
    elderPassword: 'e2e-senha-devolver',
    elderName: 'Ancião E2E Devolver',
    shareToken: 'e2e-token-devolver',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Semeia congregação/cidade/território/endereço/usuários do fluxo.
 * Com `assigned`, semeia também o estado já designado (cartão ativo +
 * retratos + visita concluída) para o fluxo de devolução partir dele —
 * a devolução em si é feita pela interface, não pelo seed.
 */
export async function seedTerritoryFixture(
    fx: TerritoryFixture,
    { assigned }: { assigned: boolean },
): Promise<void> {
    const now = new Date();
    const assignedAt = new Date(now.getTime() - DAY_MS);
    const expiresAt = new Date(now.getTime() + 30 * DAY_MS);

    // Limpa o ciclo anterior (retry/paralelo): cartão, retratos e visita.
    await Promise.all([
        deleteDoc(`shared_lists/${fx.territoryId}`),
        deleteDoc(`shared_list_snapshots/${fx.territoryId}_${fx.territoryId}`),
        deleteDoc(`shared_list_snapshots/${fx.territoryId}_${fx.addressId}`),
        deleteDoc(`visits/e2e-visit-${fx.territoryId}`),
    ]);

    const elderUid = await ensureAuthUser(fx.elderEmail, fx.elderPassword);

    await setDoc(`congregations/${fx.congregationId}`, {
        name: `Congregação E2E ${fx.territoryName}`,
        code: 'E2E00',
        circuitCode: 'E2E-00',
        circuitId: 'E2E-00',
        city: 'Cidade E2E',
        category: 'TRADITIONAL',
        congregationType: 'TRADITIONAL',
        termType: 'city',
    });
    await setDoc(`cities/${fx.cityId}`, {
        name: 'Cidade E2E',
        congregationId: fx.congregationId,
    });

    const territory = {
        name: fx.territoryName,
        description: `Território E2E ${fx.territoryName}`,
        cityId: fx.cityId,
        congregationId: fx.congregationId,
        status: assigned ? 'Emprestado' : 'Disponível',
        activeLinkId: assigned ? fx.territoryId : null,
        activeLinkIds: assigned ? [fx.territoryId] : [],
        assignedTo: assigned ? fx.publisherId : null,
        assignedToUsers: assigned ? [fx.publisherId] : [],
    };
    await setDoc(`territories/${fx.territoryId}`, territory);

    const address = {
        street: 'Rua E2E',
        number: '100',
        territoryId: fx.territoryId,
        cityId: fx.cityId,
        congregationId: fx.congregationId,
        visitStatus: assigned ? 'contacted' : 'none',
        isActive: true,
    };
    await setDoc(`addresses/${fx.addressId}`, address);

    await setDoc(`users/${elderUid}`, {
        name: fx.elderName,
        email: fx.elderEmail,
        role: 'ANCIAO',
        congregationId: fx.congregationId,
        termsAcceptedAt: now,
    });
    await setDoc(`users/${fx.publisherId}`, {
        name: fx.publisherName,
        email: `${fx.publisherId}@example.com`,
        role: 'PUBLICADOR',
        congregationId: fx.congregationId,
        termsAcceptedAt: now,
    });

    if (!assigned) return;

    // Cartão ativo como o createSharedList grava: id = território (businessKey).
    await setDoc(`shared_lists/${fx.territoryId}`, {
        title: `${fx.territoryName} - Território E2E ${fx.territoryName}`,
        type: 'territory',
        items: [fx.territoryId],
        congregationId: fx.congregationId,
        assignedTo: fx.publisherId,
        assignedName: fx.publisherName,
        status: 'active',
        shareToken: fx.shareToken,
        returnedAt: null,
        assignedAt,
        createdAt: assignedAt,
        updatedAt: assignedAt,
        expiresAt,
    });
    await setDoc(`shared_list_snapshots/${fx.territoryId}_${fx.territoryId}`, {
        sharedListId: fx.territoryId,
        itemId: fx.territoryId,
        type: 'territory',
        congregationId: fx.congregationId,
        data: { ...territory, visitStatus: 'none' },
        ttlExpiresAt: expiresAt,
        createdAt: assignedAt,
    });
    await setDoc(`shared_list_snapshots/${fx.territoryId}_${fx.addressId}`, {
        sharedListId: fx.territoryId,
        itemId: fx.addressId,
        type: 'address',
        congregationId: fx.congregationId,
        data: address,
        ttlExpiresAt: expiresAt,
        createdAt: assignedAt,
    });
    // Endereço já trabalhado neste ciclo: devolver não pede a confirmação
    // de "todas as ruas foram trabalhadas".
    await setDoc(`visits/e2e-visit-${fx.territoryId}`, {
        addressId: fx.addressId,
        territoryId: fx.territoryId,
        congregationId: fx.congregationId,
        sharedListId: fx.territoryId,
        status: 'contacted',
        userId: fx.publisherId,
        userName: fx.publisherName,
        createdAt: new Date(now.getTime() - 60 * 60 * 1000),
    });
}

/** Login real por e-mail/senha, já mirando a tela do fluxo. */
export async function loginAsElder(page: Page, fx: TerritoryFixture, redirectTo: string) {
    await page.goto(`/login?redirect=${encodeURIComponent(redirectTo)}`);
    await page.getByRole('button', { name: 'Fazer login com email e senha' }).click();
    await page.fill('input[type="email"]', fx.elderEmail);
    await page.fill('input[type="password"]', fx.elderPassword);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForURL(url => url.pathname !== '/login', { timeout: 90_000, waitUntil: 'commit' });
}

/**
 * Designa pela tela real: /share-setup?ids= → escolhe o publicador →
 * "Copiar Link" cria o cartão (a navegação client-side do "Abrir Link"
 * compila a rota /share no meio do clique e estoura timeout em máquina
 * lenta; o link gerado é aberto em seguida com goto, como quem o recebe).
 */
export async function assignTerritoryViaUi(page: Page, fx: TerritoryFixture) {
    await loginAsElder(page, fx, `/share-setup?ids=${fx.territoryId}&returnUrl=/dashboard`);

    await expect(page.getByRole('heading', { name: fx.territoryName })).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: /Nenhum membro selecionado/ }).click();
    await page.getByRole('button', { name: new RegExp(fx.publisherName) }).click();
    await expect(page.getByRole('button', { name: new RegExp(fx.publisherName) })).toBeVisible();

    await page.getByRole('button', { name: 'Copiar Link', exact: true }).click();

    // Estado final na interface da designação: selo de link gerado.
    await expect(page.getByText('Link Gerado', { exact: true })).toBeVisible({ timeout: 60_000 });

    // E o link aberto mostra o território designado para o publicador
    // escolhido, com a ação de devolver disponível.
    const card = await getDoc(`shared_lists/${fx.territoryId}`);
    const token = card?.shareToken as string | undefined;
    expect(token, 'cartão gravado deve ter shareToken').toBeTruthy();
    await page.goto(`/share?id=${fx.territoryId}&t=${encodeURIComponent(token!)}`, { waitUntil: 'commit' });
    await expect(page.getByRole('heading', { name: fx.territoryName })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`Designado para: ${fx.publisherName}`)).toBeVisible();
    await expect(page.locator('button[title="Devolver Território"]')).toBeVisible();
}

/**
 * Devolve pela tela real do link: botão Devolver Território → confirmação.
 */
export async function returnTerritoryViaUi(page: Page, fx: TerritoryFixture) {
    await loginAsElder(page, fx, `/share?id=${fx.territoryId}&t=${fx.shareToken}`);

    await expect(page.getByRole('heading', { name: fx.territoryName })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(`Designado para: ${fx.publisherName}`)).toBeVisible();

    await page.locator('button[title="Devolver Território"]').click();
    await expect(page.getByText(`Confirmar devolução do território ${fx.territoryName}?`)).toBeVisible();
    await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

    // Estado final na interface: toast de devolução e botão vira desfazer.
    await expect(page.getByText(`Território ${fx.territoryName} devolvido.`)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('button[title="Desfazer devolução"]')).toBeVisible();
}
