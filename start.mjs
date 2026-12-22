// Start the prebuilt app. The optional device adapter never needs a cloud key.
if (process.platform === 'darwin' && !process.argv.includes('--offline')) {
  await import('./tools/native.mjs')
}
await import('./tools/serve.mjs')
