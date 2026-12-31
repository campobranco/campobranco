import { readFileSync } from 'fs';

describe('menu de membro: designar/remover privilégio', () => {
    const settings = readFileSync('app/settings/page.tsx', 'utf8');
    const menu = settings.slice(
        settings.indexOf('{/* Designar/Remover privilégio'),
        settings.indexOf('{/* Remover da Congregação')
    );
    const pt = JSON.parse(readFileSync('locales/pt-BR.json', 'utf8'));
    const actions = pt.settings.admin.actions;

    it('Superintendente de Serviço tem exatamente duas opções de remover, ambas laranja', () => {
        expect(actions.removeElderToPublisher).toBe(
            'Remover privilégio de Superintendente de Serviço (passa a Publicador)'
        );
        expect(actions.removeElder).toBe(
            'Remover privilégio de Superintendente de Serviço (passa a Servo de Territórios)'
        );
        expect(menu).toContain("handlePrivilegeChange(member.id, member.role, 'PUBLICADOR')");
        expect(menu).toContain("handlePrivilegeChange(member.id, member.role, 'SERVO')");
        expect(menu).toContain("t('settings.admin.actions.removeElderToPublisher')");
        expect(menu).toContain("t('settings.admin.actions.removeElder')");
        // As duas do ANCIAO e a de remover Servo usam a classe laranja compartilhada
        expect(settings).toMatch(/const removePrivilegeClass = '[^']*text-orange-600/);
        expect(menu.match(/className=\{removePrivilegeClass\}/g)).toHaveLength(3);
    });

    it('remover Servo de Territórios é laranja e designar é verde (primary), sem âmbar', () => {
        expect(menu).not.toContain('text-amber-600');
        expect(settings).toMatch(/const assignPrivilegeClass = '[^']*text-primary/);
        expect(menu).toContain("t('settings.admin.actions.removeServant')");
        expect(menu).toContain("t('settings.admin.actions.assignServant')");
        const assignElderButton = menu.slice(menu.indexOf("{/* Designar privilégio de Superintendente"));
        expect(assignElderButton).toContain('className={assignPrivilegeClass}');
    });

    it('handlePrivilegeChange aceita o papel de destino escolhido', () => {
        expect(settings).toContain('const handlePrivilegeChange = async (uid: string, currentRole: string, targetRole?: string)');
        expect(settings).toContain("if (targetRole) newRole = targetRole;");
    });
});
