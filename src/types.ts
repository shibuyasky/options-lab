export type Role = 'member'|'support'|'admin';
export interface Identity { id:string; role:Role; assurance:string }
export interface CredentialEnvelope { version:string; iv:string; ciphertext:string; tag:string }
