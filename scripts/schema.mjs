import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { fileSchema } from '../src/core/model.ts'
import { envelope } from '../src/core/backup.ts'

const schema = z.toJSONSchema(fileSchema, { target: 'draft-2020-12', reused: 'ref' })
await writeFile('docs/margin-v4.schema.json', JSON.stringify({ title: 'Margin v4', ...schema }, null, 2) + '\n')
const library = z.toJSONSchema(envelope, { target: 'draft-2020-12' })
library.properties.entries.items.properties.file = { $ref: 'margin-v4.schema.json' }
await writeFile('docs/margin-library-v1.schema.json',
  JSON.stringify({ title: 'Margin 书库备份 v1', ...library }, null, 2) + '\n')
