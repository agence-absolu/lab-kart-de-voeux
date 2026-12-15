/**
 * URL d'un fichier de `public/`.
 *
 * Le lab sert la démo sous un préfixe (`/kart-de-voeux/`) : un chemin écrit en
 * dur depuis la racine y tomberait à côté. Vite réécrit les URL des gabarits et
 * des feuilles de style, mais pas celles construites en JavaScript — celles-ci
 * passent donc par ici.
 */
export const asset = (path) => import.meta.env.BASE_URL + path
