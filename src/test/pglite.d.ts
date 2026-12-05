declare module "@electric-sql/pglite" {
  export type Row = Record<string, unknown>;
  export interface Results<T> {
    rows: T[];
  }
  export class PGlite {
    constructor(dataDir?: string, options?: unknown);
    exec(sql: string): Promise<unknown>;
    query<T = Row>(sql: string, params?: unknown[]): Promise<Results<T>>;
    close(): Promise<void>;
  }
}
