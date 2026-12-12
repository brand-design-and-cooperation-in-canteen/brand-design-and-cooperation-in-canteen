declare module 'node:sqlite' {
  export type SQLInputValue = null | number | bigint | string | Uint8Array;

  export interface SQLOutputValue {
    [key: string]: SQLInputValue;
  }

  export class StatementResultingChanges {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  }

  export class StatementSync {
    constructor(db: DatabaseSync, sql: string);
    setReadBigInts(enabled?: boolean): this;
    setReturnArrays(enabled?: boolean): this;
    run(...anonymousParameters: SQLInputValue[]): StatementResultingChanges;
    get(...anonymousParameters: SQLInputValue[]): SQLOutputValue | undefined;
    all(...anonymousParameters: SQLInputValue[]): SQLOutputValue[];
    iterate(...anonymousParameters: SQLInputValue[]): IterableIterator<SQLOutputValue>;
    columns(): Array<{ name: string; type: string }>;
  }

  export interface DatabaseSyncOptions {
    open?: boolean;
    readOnly?: boolean;
    enableForeignKeyConstraints?: boolean;
    enableDoubleQuotedStringLiterals?: boolean;
    allowExtension?: boolean;
    timeout?: number;
  }

  export class DatabaseSync {
    constructor(path: string, options?: DatabaseSyncOptions);
    open(): void;
    close(): void;
    isOpen: boolean;
    isTransaction: boolean;
    prepare(sql: string): StatementSync;
    exec(sql: string): void;
    location(name?: string): string;
    enableLoadExtension(enabled?: boolean): void;
    enableDefensive(enabled?: boolean): void;
    loadExtension(path: string): void;
  }
}
