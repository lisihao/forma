import { copySetup } from '../../plugins/forge-sculta/setup'

copySetup(
  document.querySelector<HTMLButtonElement>('#agent-setup')!,
  document.querySelector<HTMLTextAreaElement>('#setup-prompt')!,
)
