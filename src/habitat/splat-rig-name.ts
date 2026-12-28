/** Returns an empty stem for the generic name, or undefined for other files. */
export function splatRigStem(path: string): string | undefined {
  const name = path.split('/').at(-1) ?? ''
  if (/^splat-rig\.json$/i.test(name)) return ''
  return name.match(/^(.+)\.splat-rig\.json$/i)?.[1]
}
