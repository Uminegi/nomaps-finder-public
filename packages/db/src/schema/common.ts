import { customType } from 'drizzle-orm/pg-core';

export interface VectorConfig {
  dimensions?: number;
}

/**
 * PostgreSQL pgvector custom column type.
 * Supports both unconstrained vector ('vector') and dimension-constrained vector ('vector(dimensions)').
 * Conforms to requirements: does not hardcode arbitrary dimensions without an approved embedding model.
 */
export const pgVector = customType<{
  data: number[];
  config: VectorConfig;
}>({
  dataType(config) {
    if (config?.dimensions) {
      return `vector(${config.dimensions})`;
    }
    return 'vector';
  },
  fromDriver(value: unknown): number[] {
    if (typeof value === 'string') {
      return JSON.parse(value);
    }
    if (Array.isArray(value)) {
      return value as number[];
    }
    throw new Error(`Invalid vector value from driver: ${String(value)}`);
  },
  toDriver(value: number[]): string {
    return JSON.stringify(value);
  },
});
