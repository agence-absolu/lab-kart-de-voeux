import { defineConfig } from 'vite'

/**
 * Le lab sert chaque démo sous son propre préfixe (`/kart-de-voeux/`) : les
 * URL des bundles doivent en tenir compte. Le workflow de déploiement passe ce
 * préfixe dans `BASE_PATH` ; en développement, la racine suffit.
 */
export default defineConfig({
  base: process.env.BASE_PATH || '/',
})
