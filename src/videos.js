/**
 * Les vidéos diffusées sur les panneaux.
 *
 * Un panneau n'a d'intérêt que s'il a du son : c'est le seul critère d'entrée
 * dans cette liste. Sur les dix films de projets de la page d'accueil de
 * lmwr.fr, **un seul en a vraiment** — les autres sont des vidéos de
 * couverture, muettes. Trois n'ont aucune piste audio, et six en ont une, mais
 * remplie de silence numérique, à −91 dB : elles passent le test « a une piste
 * audio » sans rien faire entendre. D'où Krème, longtemps seul ici. Les films
 * venus d'ailleurs sur le site, comme Brets, ne sont pas soumis à ce sort.
 *
 * Les panneaux se répartissent la liste et la reprennent en boucle quand il y
 * a plus de panneaux que de films, chacun gardant son propre élément vidéo
 * pour que son son reste attaché à son panneau.
 *
 * **Format.** L'affiche des panneaux est en 2,015:1, mesurée sur le modèle et
 * non supposée (voir `panelFace` dans `track/Billboards.js`). Un film plus
 * étroit y est étiré en largeur : c'est le cas de Krème, en 16/9. À choisir,
 * mieux vaut une source panoramique.
 *
 * Pour en ajouter d'autres, le flux source est
 * `https://stream.mux.com/<id>.m3u8`, à réencoder avec :
 *
 *     ffmpeg -i <url> -vf scale=640:-2 -c:v libx264 -crf 27 -profile:v main \
 *            -pix_fmt yuv420p -c:a aac -b:a 96k -ac 1 -movflags +faststart <fichier>
 *
 * Les identifiants Mux relevés sur la page d'accueil, et leur niveau sonore
 * moyen mesuré à la source :
 *
 *   Krème          Yhv8ejlI3v3ykR8bvbgjUyxBD202m6LMVQYtLQiyrcm4   −12 dB
 *   Showreel       gukuhuOMTDFrMvfcAhgPgXIfRSFFSQf3SkDoF7Es901s   −91 dB (silence)
 *   Malo           LarQXTJEhXw1wF8gTD6nhO9YHeBnGN00uicMWsjMJxDc   −91 dB (silence)
 *   Thiriet        xqkmIVUUricfW8HHmFR4gcEPxLszut35wRheaocSrOY    −91 dB (silence)
 *   Ker Cadélac    d3I2rQl00D78LyO9pXE5KNwKvYVHDqEFyD48w006slWGs  −91 dB (silence)
 *   Le Guérandais  WTzDm02hw1Ql6JxJYgZorm02Hi8zchMpApEmwUYW1M9FM  −91 dB (silence)
 *   Mr Bricolage   bKsSWO6GqHJrwRp1YQBD62mE8U8fRbSvYd3ImHMVZqc    −91 dB (silence)
 *   Brets          TBU62GVJteU2w8tgzLMl1As9Uu58WS8ApkXtQbDgeWM    aucune piste
 *   Martinique     006zcxTtL47dA6pqB00hD9A6xKA4iDW7TS7A8U01GuGhzE aucune piste
 *   Corsica Ferries uldWkIwyZG3oJy9EYfGlRSiGofPM58NU018nnZxTIzSg  aucune piste
 *
 * Et hors page d'accueil :
 *
 *   Brets (film)   3zBimo3qrb7vEqnZjS015ltoLI5g6iLGY8LnoG56URRI   −20 dB
 *
 * À ne pas confondre avec le Brets de la page d'accueil, qui est une
 * couverture sans la moindre piste audio.
 */
export const VIDEOS = [
  { file: 'kreme.mp4', title: 'Krème' },
  { file: 'brets.mp4', title: 'Brets' },
]
