import { z } from 'zod'
import { anchorSchema, idSchema, reviewKinds, type Feedback, type ReaderData, type ReadingFile, type Review, type Source } from './model.ts'
import type { Book, Catalog } from './library.ts'
import { batchSize } from './suggestions.ts'

export const targetSchema = z.strictObject({
  anchor: anchorSchema, annotationId: idSchema.nullable(), parentId: idSchema.nullable(),
})
export type Target = z.infer<typeof targetSchema>
export const askSchema = z.strictObject({
  id: idSchema, revision: z.int().positive(), question: z.string().trim().min(1).max(2000),
  target: targetSchema,
  turnId: idSchema.optional(), inline: z.boolean().optional(), review: z.enum(reviewKinds).optional(),
  vocabularyIds: z.array(idSchema).min(1).max(batchSize).optional(),
  automatic: z.strictObject({ token: idSchema, ids: z.array(idSchema).min(1).max(batchSize) }).optional(),
  questionId: idSchema.nullable().optional(),
})
export type Ask = z.infer<typeof askSchema>
/** A definition from the optional offline word list; the starter glossary never produces one. */
export type OfflineDefinition = { word: string; phonetic: string; pos: string; translation: string; source: 'ecdict' }
export type AgentStatus = {
  busy: boolean
  error: string | null
  feedback?: Feedback[]
  reviews?: Review[]
  feedbackVersion?: number
  move?: { token: string; offset: number }
}
export interface ReaderPort {
  list(): Promise<Catalog>
  open(id: string): Promise<Book>
  previous?(id: string): Promise<string>
  organize?(id: string, revision: number, source: Source): Promise<void>
  create(file: ReadingFile, archived?: boolean): Promise<Book>
  save(id: string, revision: number, data: ReaderData): Promise<{ revision: number }>
  archive(id: string, revision: number, archived: boolean, link?: boolean): Promise<void | number>
  syncArchive?(id: string, revision: number): Promise<void>
  ask?(request: Ask): Promise<void>
  startAuto?(id: string, revision: number, rounds: number): Promise<string>
  stopAuto?(id: string, token: string): Promise<void>
  state?(id: string, feedbackVersion: number): Promise<AgentStatus>
  cancel?(id: string): Promise<void>
  unlink?(id: string, revision: number): Promise<number>
  /** Exact headword lookups in the offline list, aligned with `words`. Absent when no list is available. */
  define?(words: string[], signal?: AbortSignal): Promise<(OfflineDefinition | null)[]>
}
