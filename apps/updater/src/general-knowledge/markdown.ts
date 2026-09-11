import { z } from 'zod';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  GeneralKnowledgeCategorySchema,
  GeneralKnowledgeDocumentSchema,
  GeneralKnowledgeStatusSchema,
  GENERAL_KNOWLEDGE_SOURCE_HOSTS,
  type GeneralKnowledgeDocument,
} from '@nomaps/domain';
import { sha256 } from '../ingestion/hash';

const MetadataSchema = z.object({
  id: z.string().min(1).max(128).regex(/^[a-z0-9][a-z0-9_-]*$/),
  category: GeneralKnowledgeCategorySchema,
  edition_year: z.coerce.number().int().min(2026).max(2100),
  title: z.string().trim().min(1).max(200),
  sources: z.array(z.string().url()).default([]),
  checked_at: z.string().datetime({ offset: true }).nullable().default(null),
  status: GeneralKnowledgeStatusSchema.default('DRAFT'),
  version: z.coerce.number().int().positive(),
  dependent_rule_ids: z.array(z.string().min(1).max(128)).default([]),
}).strict();

export interface ParseGeneralKnowledgeOptions {
  allowedSourceHosts?: string[];
}

export class GeneralKnowledgeValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeneralKnowledgeValidationError';
  }
}

function parseScalar(raw: string): unknown {
  const value = raw.trim();
  if (value === 'null' || value === '~') return null;
  if (value === '[]') return [];
  if (value.startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      if (!Array.isArray(parsed)) throw new Error('not an array');
      return parsed;
    } catch {
      throw new GeneralKnowledgeValidationError(
        'Frontmatter arrays must use JSON array syntax with double-quoted strings.'
      );
    }
  }
  if (/^\d+$/.test(value)) return Number(value);
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function parseFrontmatter(block: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const match = line.match(/^([a-z_]+):\s*(.*)$/);
    if (!match) {
      throw new GeneralKnowledgeValidationError(`Unsupported frontmatter line: ${line}`);
    }
    result[match[1]] = parseScalar(match[2]);
  }
  return result;
}

function normalizeContent(content: string): string {
  return content.replace(/\r\n?|\r/g, '\n').trim();
}

export function validateGeneralKnowledgeDocument(
  document: GeneralKnowledgeDocument,
  allowedSourceHosts: readonly string[] = GENERAL_KNOWLEDGE_SOURCE_HOSTS
): void {
  const parsed = GeneralKnowledgeDocumentSchema.safeParse(document);
  if (!parsed.success) {
    throw new GeneralKnowledgeValidationError(parsed.error.message);
  }
  if (document.contentHash !== sha256(document.content)) {
    throw new GeneralKnowledgeValidationError(
      `General Knowledge document ${document.id} has a content_hash that does not match its content.`
    );
  }
  if (document.status !== 'APPROVED') return;

  if (!document.checkedAt) {
    throw new GeneralKnowledgeValidationError(
      `APPROVED document ${document.id} requires checked_at.`
    );
  }
  if (document.sources.length === 0) {
    throw new GeneralKnowledgeValidationError(
      `APPROVED document ${document.id} requires at least one official source.`
    );
  }

  for (const source of document.sources) {
    const url = new URL(source);
    if (url.protocol !== 'https:' || !allowedSourceHosts.includes(url.hostname)) {
      throw new GeneralKnowledgeValidationError(
        `APPROVED document ${document.id} has a source outside the allowlist: ${url.hostname}`
      );
    }
  }
}

/** Parses the deliberately small, auditable Markdown frontmatter format used by general/*.md. */
export function parseGeneralKnowledgeMarkdown(
  markdown: string,
  options: ParseGeneralKnowledgeOptions = {}
): GeneralKnowledgeDocument {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    throw new GeneralKnowledgeValidationError('General Knowledge Markdown requires frontmatter.');
  }

  const parsedMetadata = MetadataSchema.safeParse(parseFrontmatter(match[1]));
  if (!parsedMetadata.success) {
    throw new GeneralKnowledgeValidationError(parsedMetadata.error.message);
  }

  const content = normalizeContent(match[2]);
  if (!content) {
    throw new GeneralKnowledgeValidationError('General Knowledge content cannot be empty.');
  }

  const metadata = parsedMetadata.data;
  const document: GeneralKnowledgeDocument = {
    id: metadata.id,
    category: metadata.category,
    editionYear: metadata.edition_year,
    title: metadata.title,
    content,
    sources: metadata.sources,
    checkedAt: metadata.checked_at,
    status: metadata.status,
    contentHash: sha256(content),
    version: metadata.version,
    dependentRuleIds: metadata.dependent_rule_ids,
  };

  validateGeneralKnowledgeDocument(
    document,
    options.allowedSourceHosts ?? [...GENERAL_KNOWLEDGE_SOURCE_HOSTS]
  );
  return document;
}

export interface GeneralKnowledgeMarkdownFile {
  fileName: string;
  markdown: string;
}

/** Reads only direct .md children; crawling and symlink traversal are outside this boundary. */
export async function loadGeneralKnowledgeDirectory(
  directory: string
): Promise<GeneralKnowledgeMarkdownFile[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const markdownFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(
    markdownFiles.map(async (entry) => ({
      fileName: entry.name,
      markdown: await fs.readFile(path.join(directory, entry.name), 'utf8'),
    }))
  );
}
