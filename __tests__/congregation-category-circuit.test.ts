/**
 * Tipo de Congregação segue exatamente o tipo do circuito (bloqueado, sem edição):
 * - criação em circuito SIGN_LANGUAGE mostra e salva SIGN_LANGUAGE;
 * - edição em circuito FOREIGN_LANGUAGE mostra FOREIGN_LANGUAGE, mesmo se a
 *   congregação estiver gravada com tipo divergente;
 * - circuito sem categoria válida NÃO vira TRADITIONAL silencioso.
 */
import { readFileSync } from 'fs';
import { categoryForCircuitCode, normalizeCongregationCategory } from '../lib/utils/circuitFilter';

const circuits = [
    { code: 'LS-04', category: 'SIGN_LANGUAGE' },
    { code: 'SP-56', category: 'FOREIGN_LANGUAGE' },
    { code: 'RJ-01', category: 'TRADITIONAL' },
    { code: 'MG-02', category: null },
    { code: 'BA-03' },
    { code: 'PR-07', category: 'QUALQUER' },
];

describe('tipo da congregação herdado do circuito', () => {
    it('criação: circuito SIGN_LANGUAGE gera congregação SIGN_LANGUAGE', () => {
        expect(categoryForCircuitCode(circuits, 'LS-04')).toBe('SIGN_LANGUAGE');
    });

    it('edição: vale o tipo do circuito, não o gravado divergente na congregação', () => {
        const congregation = { circuitCode: 'SP-56', category: 'TRADITIONAL' };
        expect(categoryForCircuitCode(circuits, congregation.circuitCode)).toBe('FOREIGN_LANGUAGE');
    });

    it('categoria ausente ou inválida não vira TRADITIONAL silencioso', () => {
        expect(categoryForCircuitCode(circuits, 'MG-02')).toBeNull();
        expect(categoryForCircuitCode(circuits, 'BA-03')).toBeNull();
        expect(categoryForCircuitCode(circuits, 'PR-07')).toBeNull();
        expect(categoryForCircuitCode(circuits, 'XX-99')).toBeNull();
        expect(categoryForCircuitCode(circuits, null)).toBeNull();
        expect(categoryForCircuitCode(circuits, '')).toBeNull();
        expect(normalizeCongregationCategory(null)).toBeNull();
        expect(normalizeCongregationCategory(undefined)).toBeNull();
        expect(normalizeCongregationCategory('')).toBeNull();
    });

    it('rótulos legados do circuito são normalizados para o enum', () => {
        expect(normalizeCongregationCategory('Língua de Sinais')).toBe('SIGN_LANGUAGE');
        expect(normalizeCongregationCategory('Língua Estrangeira')).toBe('FOREIGN_LANGUAGE');
        expect(normalizeCongregationCategory('Tradicional')).toBe('TRADITIONAL');
    });
});

describe('cadastro de congregação usa o tipo do circuito', () => {
    const page = readFileSync('app/admin/congregations/page.tsx', 'utf8');

    it('busca de circuitos traz category e SC lê o documento do próprio circuito', () => {
        expect(page).toContain('category: d.data().category || null');
        expect(page).toContain("getDoc(doc(db, 'circuits', userCircuitId))");
    });

    it('campo de tipo continua bloqueado e mostra a categoria derivada do circuito', () => {
        const select = page.match(/<select\s+disabled[\s\S]*?typePlaceholder[\s\S]*?<\/select>/);
        expect(select).not.toBeNull();
        expect(select![0]).toContain('value={selectedCircuitCategory}');
        expect(select![0]).toContain('opacity-70 cursor-not-allowed');
    });

    it('sem fallback silencioso para TRADITIONAL nem category null na submissão', () => {
        expect(page).not.toContain("cong.category || 'TRADITIONAL'");
        expect(page).not.toContain('newCategory.trim() || null');
        expect(page).toContain("t('admin.congregations.modal.typeRequired')");
    });
});
