import { saveCircuit, deleteCircuit } from '@/lib/services/admin';

// Camada de mutação para circuitos: a UI não acessa lib/services diretamente.
// Mantém o contrato de retorno original ({ success, error }).
export const saveCircuitMutation = (...args: Parameters<typeof saveCircuit>) => saveCircuit(...args);

export const deleteCircuitMutation = (...args: Parameters<typeof deleteCircuit>) => deleteCircuit(...args);
