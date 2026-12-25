import { inferTable, type TableInference } from '../composer/table-inference'
import { shapeTable } from '../composer/shape-table'
import type { FormaPlugin } from './types'

/** The same importer is used by the dialog and command line. */
export const builtinImporters: FormaPlugin[] = [
  {
    id: 'import-table',
    apiVersion: 1,
    version: '0.1.0',
    title: '表格',
    description: '从 CSV、TSV 或 Markdown 表格赋形。',
    register(host) {
      const registration = host.importers.register<TableInference>({
        id: 'table',
        title: '表格',
        accept(input) {
          return (
            !!input.text.trim() && (!input.name || /\.(csv|tsv|txt|md|markdown)$/i.test(input.name))
          )
        },
        infer(input, options) {
          return inferTable(input.text, options)
        },
        shape(base, inference) {
          return shapeTable(base, inference)
        },
      })
      return () => registration.dispose()
    },
  },
]
