import { solveStack } from '../spatial/stack-solver'
self.onmessage = (event) => {
  try {
    self.postMessage({ result: solveStack(event.data) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '无法复核输入' })
  }
}
