import { loading } from './loading/loading.ts'

// The page's first script: small, so the loading screen moves at once. The game itself follows.
loading.start(document.getElementById('loading')!)
void import('./main.ts').catch((e: unknown) => {
  console.error(e)
  // a failed download (a dropped connection, a deploy between two files); without WebGL main has said so already
  if (!document.getElementById('loading')!.classList.contains('error')) loading.fail()
})
