/**
 * La charte du Groupe LMWR, reprise de `helpers/_variables.scss` du thème
 * lmwr : les trois couleurs de carrosserie et la typographie des titres.
 */
export const BRAND = {
  blue: '#1119d9',
  coral: '#ff535e',
  white: '#f3f1ea',
  /** La variable Jost, servie depuis `public/fonts/jost/`. */
  font: 'JostVar',
}

/** Les trois livrées que le kart peut prendre en traversant une boîte. */
export const LIVERIES = [BRAND.blue, BRAND.coral, BRAND.white]

/**
 * Attend que Jost soit prête avant de peindre un canevas : sans cela, le
 * texte se dessine en police de repli et la texture, une fois cuite, ne se
 * remet jamais à jour.
 */
export async function brandFontReady(sizes = [160, 220]) {
  if (!document.fonts) return
  await Promise.all(sizes.map((px) => document.fonts.load(`700 ${px}px ${BRAND.font}`)))
  await document.fonts.ready
}
