// A headless Linux runner has no display for --enable-gpu autodetection.
// Select the ANGLE GLES driver at launch, before the first WebGL context.
// https://chromium.googlesource.com/chromium/src/+/HEAD/docs/gpu/swiftshader.md
export const chromeWebGLArgs =
  process.env.FORMA_CI_SWIFTSHADER === '1'
    ? ['--use-gl=angle', '--use-angle=swiftshader']
    : ['--enable-gpu']
