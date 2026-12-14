declare module "bun:sqlite" {
  export type SQLiteParam = string | number | bigint | Uint8Array | null;

  export interface SQLiteStatement<TRow extends Record<string, unknown>> {
    all(...params: SQLiteParam[]): TRow[];
    get(...params: SQLiteParam[]): TRow | null;
    run(...params: SQLiteParam[]): {
      changes: number;
      lastInsertRowid: number | bigint;
    };
  }

  export interface DatabaseOptions {
    readonly?: boolean;
    create?: boolean;
    readwrite?: boolean;
  }

  export class Database {
    constructor(filename?: string, options?: DatabaseOptions | number);
    query<TRow extends Record<string, unknown>>(
      sql: string,
    ): SQLiteStatement<TRow>;
    run(
      sql: string,
      ...params: SQLiteParam[]
    ): { changes: number; lastInsertRowid: number | bigint };
    exec(sql: string): void;
    close(throwOnError?: boolean): void;
  }
}

declare module "bun:test" {
  export interface Matchers<T> {
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toContain(expected: string): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toBeDefined(): void;
    toBeUndefined(): void;
    toBeNull(): void;
    toThrow(expected?: string | RegExp): void;
    rejects: {
      toThrow(expected?: string | RegExp): Promise<void>;
    };
  }

  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function expect<T>(actual: T): Matchers<T>;
}
