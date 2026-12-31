// Standalone Node kits and file:// players have no server to fetch from.
// Vite gives this module a network-backed variant for the multi-page site.
export { default } from '../../public/assets/hub/simready-index.json' with { type: 'json' }
