/**
 * Lote 8 da matriz: servo (e quem tem members.invite ou members.manage) gera o próprio
 * convite, sem depender de token criado antes por ancião ou ADMIN.
 */
import { readFileSync } from 'fs';
import { checkPermission, getRoleFlags } from '../lib/rbac';
import { ensureCongregationInviteToken } from '../lib/utils/inviteToken';

const source = (path: string) => readFileSync(path, 'utf8');

describe('lote 8 — servo gera o próprio convite', () => {
    it('servo gera token quando a congregação ainda não tem convite', async () => {
        const flags = getRoleFlags('SERVO');
        expect(flags.canInviteMembers).toBe(true);
        expect(flags.canManageMembers).toBe(false);

        const created: string[] = [];
        const token = await ensureCongregationInviteToken({
            canInvite: flags.canInviteMembers,
            findExistingToken: async () => undefined,
            createToken: async (t) => { created.push(t); },
            generateToken: () => 'tok-servo-1',
        });

        expect(token).toBe('tok-servo-1');
        expect(created).toEqual(['tok-servo-1']);
    });

    it('publicador com members.invite gera token; publicador comum não cria', async () => {
        const created: string[] = [];

        const allowed = checkPermission({ role: 'PUBLICADOR', permissions: { members: { invite: true } } }, 'members.invite');
        const tokAllowed = await ensureCongregationInviteToken({
            canInvite: allowed,
            findExistingToken: async () => undefined,
            createToken: async (t) => { created.push(t); },
            generateToken: () => 'tok-perm-1',
        });
        expect(tokAllowed).toBe('tok-perm-1');

        const denied = checkPermission({ role: 'PUBLICADOR', permissions: {} }, 'members.invite');
        const tokDenied = await ensureCongregationInviteToken({
            canInvite: denied,
            findExistingToken: async () => undefined,
            createToken: async (t) => { created.push(t); },
            generateToken: () => 'tok-nao-pode',
        });
        expect(tokDenied).toBeNull();
        expect(created).toEqual(['tok-perm-1']);
    });

    it('reutiliza token existente sem criar outro', async () => {
        const createToken = jest.fn(async () => {});
        const token = await ensureCongregationInviteToken({
            canInvite: true,
            findExistingToken: async () => 'tok-existente',
            createToken,
            generateToken: () => 'tok-novo',
        });

        expect(token).toBe('tok-existente');
        expect(createToken).not.toHaveBeenCalled();
    });

    it('app/settings/page.tsx usa ensureCongregationInviteToken com canInviteMembers (sem travar em canManageMembers)', () => {
        const settings = source('app/settings/page.tsx');
        expect(settings).toContain('ensureCongregationInviteToken');
        expect(settings).toContain('canInvite: canInviteMembers');
        expect(settings).not.toMatch(/if\s*\(\s*!token\s*&&\s*canManageMembers\s*\)/);
    });

    it('firestore.rules permite create em /invites/{token} para servo, members.invite e members.manage', () => {
        const rules = source('firestore.rules');
        const invitesBlock = rules.slice(rules.indexOf('match /invites/{token}'), rules.indexOf('// 2. Coleção de Usuários'));

        expect(rules).toContain("action == 'invite' ? 'Invite' :");
        expect(invitesBlock).toContain('function canInvite(data)');
        expect(invitesBlock).toContain("isServant() || hasPermission('members', 'invite') || hasPermission('members', 'manage')");
        expect(invitesBlock).toContain('allow create: if isAuthenticated() && canInvite(request.resource.data);');
        expect(invitesBlock).toContain('allow list: if isAuthenticated() && (');
        expect(invitesBlock).toContain('canInvite(resource.data)');
    });
});
