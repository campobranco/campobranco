import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Issue #4 — supressão silenciosa em lib/lgpd-registry.ts.
 *
 * Critério por chamador (levantado na dev v1.1.86): ZERO chamadores.
 * logDataAccess/logDataDeletion/logFormalRequest nunca foram chamados por
 * nenhuma operação principal (acesso, exclusão ou solicitação formal), e o
 * arquivo morto já foi removido na v1.1.33 (lote 11). Logo:
 * - não há operação principal que dependa dessa escrita para torná-la
 *   obrigatória/propagar erro;
 * - não há log acessório em fluxo legítimo para exibir erro i18n ao usuário;
 * - ressuscitar o registro só para propagar erro criaria código morto e uma
 *   falsa promessa de conformidade que o LEGAL.md explicitamente não faz.
 *
 * A correção é manter o registro fora e travar a regressão: se um canal
 * formal de LGPD for criado no futuro, ele nasce com escrita obrigatória,
 * erro propagado e mensagem visível ao usuário — nunca com o try/catch
 * silencioso original. Este teste falharia no código antigo (arquivo e
 * funções presentes).
 */

const SOURCE_DIRS = ['app', 'components', 'lib'];
const REMOVED_SYMBOLS = [
    'LGPDRegistry',
    'logDataAccess',
    'logDataDeletion',
    'logFormalRequest',
    'lgpd-registry',
];

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return sourceFiles(path);
        return /\.(ts|tsx)$/.test(entry) ? [path] : [];
    });
}

describe('issue #4: registro LGPD silencioso não volta', () => {
    it('lib/lgpd-registry.ts continua removido', () => {
        expect(existsSync('lib/lgpd-registry.ts')).toBe(false);
    });

    it('nenhum código de produção referencia as funções removidas', () => {
        const offenders: string[] = [];
        for (const dir of SOURCE_DIRS) {
            for (const file of sourceFiles(dir)) {
                const content = readFileSync(file, 'utf8');
                for (const symbol of REMOVED_SYMBOLS) {
                    if (content.includes(symbol)) offenders.push(`${file}: ${symbol}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('nenhum código de produção escreve nas coleções históricas lgpd_*', () => {
        const offenders: string[] = [];
        for (const dir of SOURCE_DIRS) {
            for (const file of sourceFiles(dir)) {
                const content = readFileSync(file, 'utf8');
                if (content.includes('lgpd_logs') || content.includes('lgpd_requests')) {
                    offenders.push(file);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('LEGAL.md não promete conformidade que um log morto fingiria sustentar', () => {
        const legal = readFileSync('LEGAL.md', 'utf8');
        expect(legal).toContain('não declara conformidade com a LGPD');
    });
});
