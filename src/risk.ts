export function executionGate():never {throw new Error('Execution disabled in Phase 2');}
export function canRead(role:string){return ['member','support','admin'].includes(role);}
