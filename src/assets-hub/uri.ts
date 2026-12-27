import { z } from 'zod'

// Asset identity is independent of the store that currently serves its namespace.
export const assetUri = z
  .string()
  .regex(
    /^asset:\/\/[a-z][a-z0-9-]{0,39}\/[a-z0-9][a-z0-9_-]{0,79}@[1-9]\d{0,7}$/,
    '资产需使用带版本的 asset://来源/名称@版本',
  )
