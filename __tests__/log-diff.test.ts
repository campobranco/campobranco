import { parseLogDiffs } from '../lib/utils/logDiff';

describe('parseLogDiffs - comparativo dos detalhes de log', () => {
    it('mantém inteiro o rótulo acentuado "Privilégio"', () => {
        const details = 'Alterações: [Privilégio: "PUBLICADOR" -> "ANCIAO"] | TargetUID: abc';

        expect(parseLogDiffs(details)).toEqual([
            { label: 'Privilégio', oldValue: 'PUBLICADOR', newValue: 'ANCIAO' },
        ]);
    });

    it('extrai vários comparativos com rótulos acentuados e sem acento', () => {
        const details = 'Alterações: [Privilégio: "Nenhum" -> "SERVO" | Congregação: "Sem Congregação" -> "c1" | Circuito: "c-a" -> "c-b" | endereço: "" -> "Rua A" | horário: "8h" -> "9h"] | ID: x';

        expect(parseLogDiffs(details).map(d => d.label)).toEqual([
            'Privilégio', 'Congregação', 'Circuito', 'endereço', 'horário',
        ]);
    });

    it('não gera comparativo para texto sem "antes -> depois"', () => {
        expect(parseLogDiffs('Privilégio anterior: PUBLICADOR | CongregationID: N/A')).toEqual([]);
    });
});
