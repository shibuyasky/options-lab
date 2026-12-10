export type AuditKind = 'scan'|'proposal'|'revalidation-failure'|'approval'|'decline'|'paper-fill'|'kill-switch';
type Detail = string | number | boolean | null;
export interface AuditEvent {
  readonly sequence:number;
  readonly at:number;
  readonly kind:AuditKind;
  readonly actor:string;
  readonly details:Readonly<Record<string,Detail>>;
}

export class AuditLog {
  readonly #events:AuditEvent[] = [];

  append(actor:string, at:number, kind:AuditKind, details:Record<string,Detail>) {
    const event = Object.freeze({sequence:this.#events.length + 1,actor,at,kind,details:Object.freeze({...details})});
    this.#events.push(event);
    return event;
  }
  entries():readonly AuditEvent[] { return Object.freeze([...this.#events]); }
}
