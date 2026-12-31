/**
 * Menu do cartão enviado: o botão ⋮ só aparece quando há alguma opção.
 * @jest-environment node
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { canUseCardLink, hasCardMenuOptions } from '../lib/rbac';

const source = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

const viewer = (role: string, extra: object = {}) =>
    ({ uid: 'u1', role, congregationId: 'congA', ...extra });
const card = { congregationId: 'congA', assignedTo: 'u1', status: 'active', title: '11 - Nosso Teto' };

describe('menu do cartão', () => {
    it.each(['PUBLICADOR', 'SERVO', 'ANCIAO', 'SC', 'ADMIN'])('arquivado comum não tem opção nenhuma: %s', (role) => {
        const who = viewer(role, { canEditMaps: true, canDeleteMaps: true });
        const archived = { ...card, status: 'archived' };
        expect(canUseCardLink(archived)).toBe(false);
        expect(hasCardMenuOptions(who, archived)).toBe(false);
    });

    it.each(['active', 'completed'])('cartão %s mantém as opções de link', (status) => {
        expect(canUseCardLink({ status })).toBe(true);
        expect(hasCardMenuOptions(viewer('PUBLICADOR'), { ...card, status })).toBe(true);
    });

    it('Registro Manual arquivado mantém o menu só para quem pode excluir', () => {
        const manual = { ...card, status: 'archived', title: 'Registro Manual' };
        expect(hasCardMenuOptions(viewer('SERVO'), manual)).toBe(true);
        expect(hasCardMenuOptions(viewer('ADMIN', { congregationId: 'congB' }), manual)).toBe(true);
        expect(hasCardMenuOptions(viewer('PUBLICADOR', { canDeleteMaps: true }), manual)).toBe(false);
        expect(hasCardMenuOptions(viewer('SERVO', { congregationId: 'congB' }), manual)).toBe(false);
    });

    it.each(['app/dashboard/page.tsx', 'app/dashboard/cards/page.tsx'])('%s condiciona o botão e o link às mesmas regras', (path) => {
        const page = source(path);
        expect(page).toMatch(/hasCardMenuOptions\([^\n]*list\) && \(\s*<button[^<]*(?:=>[^<]*)*<MoreVertical/);
        expect(page).toContain('{canUseCardLink(list) && (');
    });
});
