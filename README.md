# Kart de vœux

Balade contemplative en kart sur un circuit fermé. **Aucune commande clavier :**
le kart avance au défilement de la page, avec l'inertie de [Lenis](https://lenis.darkroom.engineering/).
Toute la scène — circuit, terrain, kart — est rendue en **cel-shading**.

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # bundle de production dans dist/
npm run preview
```

## Comment ça marche

### Le scroll est la seule commande

`src/core/Scroll.js` transforme le défilement en abscisse curviligne. La page
mesure trois tours de haut et se reboucle
discrètement en haut comme en bas : le circuit étant fermé, le raccord ne se
voit pas. `progress` est exprimé en tours (non borné), `speed` en tours/seconde
lissés. Le réglage est exprimé en **mètres de piste par pixel de molette**
(`METRES_PER_PIXEL`, 2 cm) plutôt qu'en pixels par tour : une molette
tranquille (~500 px/s) donne une quarantaine de km/h, l'allure d'un kart, et
le réglage reste juste si on agrandit le tracé. La hauteur de page en découle —
un peu plus de 320 000 px pour trois tours.

### Le circuit

`src/track/Circuit.js` part d'un tracé dessiné à la main en vue de dessus
(`LAYOUT`, dans le plan XZ), lissé par une `CatmullRomCurve3` fermée en
paramétrage centripète, puis agrandi par un facteur `SCALE` — 1,8, soit un
tour de 2 140 m, de quoi espacer les panneaux d'une centaine de mètres. Le circuit est de plain-pied — aucun relief, donc
aucun tremplin. Le tracé a été réglé pour que le rayon de courbure minimal
reste supérieur à ~25 m avant agrandissement : en dessous, le ruban de bitume
se replie sur lui-même dans les épingles.

Tout le reste en découle :

- un **repère par segment** (`_buildFrames`) — tangente, droite, normale, plus
  un dévers proportionnel à la courbure. On n'utilise pas les repères de Frenet
  de Three.js : ils vrillent sur une boucle fermée ;
- des **rubans** posés sur ces repères : bitume, vibreurs rouge/blanc, lignes de
  rive, damier de départ. Leur géométrie est dé-indexée, chaque quad portant
  ses propres sommets : sinon les couleurs des vibreurs s'interpoleraient d'un
  pavé au suivant et la bordure paraîtrait floue ;
- un **terrain** plan, une feuille unique posée deux centimètres sous le
  bitume.

Le tracé n'a ni relief ni dévers, et ce n'est pas qu'une question de goût :
incliné, le bord extérieur du bitume passerait sous la prairie et s'y
découperait en marches le long des coutures.

`frameAt(t)` interpole ce repère : c'est le seul point d'entrée dont ont besoin
le kart et la caméra.

### Les panneaux

`src/track/Billboards.js` répartit une vingtaine de panneaux le long du tracé,
en alternant les côtés, avec un décalage pseudo-aléatoire mais déterministe —
alignés au cordeau, ils trahiraient leur régularité dans les lignes droites.
Le modèle compte une trentaine de maillages pour cinq aplats de couleur : on
les fusionne par matériau et chaque couleur devient un `InstancedMesh`, soit
cinq appels de dessin au lieu de six cents.

Ils sont tous du côté **extérieur** du circuit, là où la caméra regarde le
plus en virage. Le côté est décidé une fois pour toutes par
`Circuit._outwardSign()` : chaque repère vote en comparant sa direction
`right` au centre de gravité du tracé — une boucle fermée a une orientation
constante, et le vote ne se laisse pas piéger par les portions concaves où un
test local se tromperait.

Ils pivotent sur leur pied pour rester face au kart — au sens propre du mot
*billboard* : seul le lacet change, un panneau ne bascule jamais. Les matrices
d'instance sont donc recalculées à chaque image, ce qui coûte cent écritures
et cinq envois de tampon : négligeable.

#### Les vidéos

Les films de projets de [lmwr.fr](https://lmwr.fr/) (flux HLS Mux) sont
réencodés en 640 px dans `public/videos`, et listés dans `src/videos.js`.

Sur les dix films de la page d'accueil, **un seul a vraiment du son** : les
autres sont des vidéos de couverture, muettes. Trois n'ont aucune piste audio,
et six en ont une mais remplie de silence numérique — à −91 dB, ce qui explique
qu'elles passent le test « a une piste audio » sans rien faire entendre. Seul
Krème est donc embarqué, et il est sur tous les panneaux. `src/videos.js` garde
les identifiants Mux et le niveau mesuré de chacun, avec la ligne `ffmpeg` pour
en réencoder d'autres.

Chaque panneau garde **son propre élément `<video>`**, même quand c'est le même
film, sinon son son ne pourrait pas être placé à son endroit.

Le clic sur le CTA ne fait qu'**armer** la lecture ; les vingt films démarrent
ensemble au premier coup de molette, chacun à un instant tiré au hasard. Sans
ce décalage, les panneaux joueraient tous la même image au même moment et le
circuit aurait l'air d'un mur d'écrans synchronisés. Ils tournent ensuite en
continu — vingt décodeurs, 60 images par seconde tenues — et seules les
textures des panneaux à l'écran sont effectivement envoyées à la carte, le
reste étant écarté par le culling.

L'affiche n'est pas perpendiculaire à l'axe du panneau : elle est de biais
d'une vingtaine de degrés. `panelFace()` la retrouve donc dans la géométrie —
plus grand triangle tourné vers l'avant, puis tout ce qui lui est coplanaire,
mesuré dans son propre plan. Une boîte englobante ne dirait pas cela, et le dos
du caisson a exactement la même surface que l'affiche : d'où le filtre sur
l'orientation, sans lequel l'écran se retrouve posé derrière.

#### Le son des panneaux

`src/audio/Speaker.js`. Chaque panneau porte une `PositionalAudio` pour la
spatialisation, et deux effets bien distincts s'y superposent.

**Le niveau** suit la distance : plein volume en deçà de 22 m, extinction
progressive jusqu'au silence à 55 m, avec une courbe en puissance 1,8 — douce
près du panneau, franche en s'éloignant. L'atténuation du `PannerNode` est
désactivée (`rolloffFactor = 0`) pour ne pas la compter deux fois.

**La hauteur** suit la vitesse radiale. C'est une vraie **transposition de
fréquence, à durée constante** : les ondes se compriment devant la source et
s'étirent derrière, sans que le débit change. Jouer la bande son plus vite
donnerait bien un son plus aigu, mais ce serait une lecture accélérée — et
l'image s'emballerait avec.

La vitesse radiale est obtenue en projetant la vitesse de l'auditeur sur l'axe
qui le relie au panneau — relevée une seule fois par image, pour tous les
panneaux. Dériver la distance reviendrait à soustraire deux longueurs voisines
(quelques centimètres d'écart sur une trentaine de mètres) et demanderait un
lissage lourd, qui se paie en retard pile au passage du panneau.

Les panneaux étant fixes, la formule du Doppler se réduit à sa branche
« auditeur mobile » : `f'/f = 1 − v_radiale / c`. Elle est linéaire, donc
symétrique — s'éloigner descend exactement d'autant que s'approcher monte — et
sans dénominateur qui puisse s'annuler. `AUDIO.pitchMax` n'est plus qu'un
garde-fou. La célérité reste la vraie, 343 m/s ; l'exagération nécessaire à
l'allure d'un kart passe par `AUDIO.dopplerLevel` (3,1 par défaut, soit « 3 fois
la réalité »), qui multiplie la vitesse et non la physique.

Web Audio ayant retiré le Doppler de son `PannerNode`, le décalage est fait
par un `AudioWorklet` (`public/audio/doppler-processor.js`) : décalage de
hauteur par ligne à retard, deux têtes de lecture en opposition de phase dont
le retard dérive à la vitesse `1 − ratio`, fenêtrées en Hann pour que le saut
de l'une soit couvert par l'autre. À rapport très proche de 1 les têtes ne
dérivent plus et leur somme dégénérerait en filtre en peigne : on repasse
alors sur une lecture sèche, au retard fixe d'un demi-grain. Mesuré hors ligne
sur une sinusoïde de 440 Hz : 356 Hz à 0,8 et 544 Hz à 1,25, **pour une durée
de sortie inchangée**. Le réglage par défaut est plus sage — 1,07, soit un
demi-ton — parce qu'à l'oreille, sur de la voix, c'est déjà net.

La vitesse radiale est bornée à `−0,8 c` avant la division : au-delà de la
célérité retenue, le rapport changerait de signe et un rapprochement très
rapide se mettrait à sonner grave.

La célérité retenue est de 110 m/s, très en dessous des 343 m/s réels : à
l'allure d'un kart, le vrai décalage serait inaudible.

L'oreille est un `AudioListener` accroché à la caméra, et rien ne démarre
avant le clic sur le CTA : c'est le geste qui autorise le son. L'opt-in du
splash commande le volume général. Sans `AudioWorklet`, on se rabat sur la
vitesse de lecture — moins juste, mais audible.

### Le ciel et la brume

`src/core/Sky.js` : un dôme peint, sans aucune géométrie de nuage. Le dégradé
va du bleu au zénith à une brume pâle à l'horizon, avec un renforcement
exponentiel dans les derniers degrés — c'est le banc de brouillard dans lequel
le circuit se perd. Le `fog` de la scène prend la même couleur, si bien que le
terrain s'y fond sans raccord. Les nuages sont tracés dans le fragment shader,
par seuillage d'un bruit fractal en deux paliers francs : un corps clair, une
ombre, dans le même langage d'aplats que le reste.

Le dôme est exclu de la passe normales (`userData.skipNormals`) et le trait
s'efface avec la distance, dans la même plage que la brume : sans cela, la
ligne d'horizon restait soulignée de noir en plein brouillard.

### Le message de vœux

`src/core/Greeting.js` : la phrase de vœux défile en bandeau tout autour de
l'horizon. Ce n'est ni un calque HTML ni un panneau orienté, c'est un
**anneau** — un cylindre ouvert, vu de l'intérieur — centré sur la caméra et
posé à la hauteur où le dôme de ciel bascule dans sa brume. Rien n'a donc
besoin de s'orienter : quel que soit le virage, quelle que soit la direction
prise, il y a toujours du bandeau devant soi, toujours à la même distance.

Le texte fait exactement un tour de l'anneau : la texture se referme sur
elle-même sans raccord, et il suffit de faire glisser ses coordonnées
horizontales pour que le message défile comme un ruban de bord de piste. Le
repli est laissé au mode de répétition de la texture — le plier à la main dans
le shader casserait les dérivées au raccord, et le mipmapping y tracerait une
couture floue. L'anneau étant vu de l'intérieur, son axe horizontal s'y lit à
l'envers : c'est le shader qui le retourne, pas le canevas, qui resterait
illisible à la relecture.

Le message est découpé en membres de phrase, chacun avec sa couleur de la
charte : « course circuitez » passe au corail, seul accent du bandeau, là où
porte le jeu de mots.

**Le calage au départ.** Le bandeau tourne depuis le chargement de la page :
sans recalage, on prendrait le message en cours de route, souvent par le
milieu. Au clic sur le CTA, `cue()` ramène le défilement à l'instant voulu —
le cap de la caméra donne la coordonnée de texture qu'on a droit devant soi,
la demi-ouverture du champ celle du bord droit de l'écran, et c'est là qu'on
veut voir entrer le premier mot, quelques secondes plus tard.

La brume n'est pas subie : le shader la peint lui-même, du bas du bandeau vers
le haut. Le pied des lettres se dissout dans le brouillard, leur haut ressort
dans le bleu franc de la charte — et il a disparu avant que la prairie ne le
recoupe, si bien qu'aucune arête ne trahit le cylindre. Les bornes du dégradé
suivent la ligne de base et la hauteur de capitale : étalé sur tout l'anneau,
il délaverait le bleu jusque dans les hampes.

**La géométrie découle de la typographie**, et non l'inverse. Le canevas fait
une largeur de tour ; le corps est déduit de la part de circonférence que la
phrase doit occuper, la hauteur du canevas du corps, la hauteur du bandeau du
rapport de forme obtenu, et l'altitude de l'anneau de la position de la ligne
de base — qui doit affleurer l'horizon. Changer le message ne demande donc
aucun réglage : tout se recalcule, y compris au moment où la police arrive et
où la phrase change de longueur.

La typographie est celle des titres de lmwr.fr : la variable **Jost**, reprise
telle quelle du thème (`public/fonts/jost/`), capitales, resserrées, dans le
bleu `#1119d9`. La Jost variable s'arrêtant à 700, la graisse est poussée plus
loin en repassant le tracé au trait avant de le remplir. Les lettres sont
condensées : le message faisant un tour pile, à largeur imposée c'est le seul
moyen de les grandir — c'est aussi la lettre des bandeaux de bord de piste,
haute et étroite.

### Les boîtes à livrée

`src/track/Crates.js` : des caisses en lévitation au-dessus du bitume,
frappées de l'astérisque de la marque sur chacune de leurs six faces.
L'astérisque vient du chemin vectoriel du logotype, recopié dans
`src/core/asterisk.js` : la texture est peinte à la volée, ce qui lui garde un
bord net à toutes les distances. C'est une donnée, pas du code — s'il change
dans la charte, il se remplace d'un bloc, en reprenant le `d` du chemin
`logo-star` de `public/lmwr.svg` et sa boîte englobante. La caisse porte un `MeshToonMaterial` comme le reste de
la scène ; son trait vient de la passe de contour, pas d'un traitement à part.

Chaque caisse porte la couleur qu'elle donne : ce qu'on voit arriver au loin
est ce que le kart portera en sortant. L'astérisque y reste blanc, sauf sur la
caisse blanche où il reprend le bleu de la marque — il faut bien qu'il
tranche. Les caisses se succèdent sur le tour dans l'ordre des trois teintes
de la charte, et leur nombre en est un multiple : le cycle se referme au
passage de la ligne, et aucune ne redonne jamais celle que le kart porte déjà.

Le kart ne se pilotant pas, le débattement latéral des caisses reste sous le
rayon de ramassage : une caisse plus au large ne serait qu'un décor qu'on ne prendrait
jamais. À l'impact elle se dilate en s'effaçant, puis revient sept secondes
plus tard, pour que le deuxième tour ait encore de quoi repeindre le kart.

Côté kart, les matériaux de carrosserie sont repérés à leur saturation : ce
sont les seuls colorés du modèle, tout le reste étant le noir des pneus, le
gris du châssis et le blanc des jantes. La nouvelle teinte est rattrapée image
par image, le temps que la caisse achève d'éclater.

### Les montagnes

`src/core/Mountains.js` : deux massifs peints, repris en nombre tout autour de
l'horizon. Comme le dôme de ciel et le bandeau de vœux, ils sont **ancrés sur
la caméra** : on ne s'en approche jamais, et leur distance au bandeau ne
change donc pas. Ce sont ces distances qui décident du plan, une fois pour
toutes — la grande chaîne est à 710 m, derrière le message, les quelques
sommets isolés à 505 m, devant lui. Fixées dans le monde, les montagnes se
seraient mises à doubler le message puis à se laisser rattraper, au gré du
tour.

L'ancrage voyage par un seul uniforme ajouté dans le vertex shader, pas en
réécrivant les sommets : c'est la position de la caméra, et elle suffit à
déplacer toute la chaîne d'un bloc.

Elles ne reçoivent pas le trait du cel-shading : à cette distance la passe de
contour l'efface de toute façon, et la planche est déjà encrée. La brume n'est
pas celle de la scène non plus, dont le dernier plan s'arrête bien avant elles
et qui les effacerait entièrement — elles ont la leur, plus douce, dosée pour
les poser dans le lointain sans les y dissoudre, et plus dense au pied qu'à la
crête pour qu'elles sortent du banc de brume au lieu d'être posées dessus.

Les massifs se recouvrent largement : c'est ce chevauchement qui donne une
chaîne continue plutôt qu'un chapelet de pyramides. Un sur deux est retourné,
si bien que deux dessins meublent le tour sans qu'on y reconnaisse une
répétition.

### Le décor de bord de piste

`src/track/Decor.js` : des arbres, et des dirigeables au-dessus. La planche
en offre bien d'autres — pneus, bottes de paille, gradins, arche d'arrivée,
barrières — mais le bord de piste s'en trouvait encombré : le circuit se lit
mieux dans une campagne vide. L'arbre feuillu partageait son détourage avec
une oriflamme de circuit plantée devant lui ; elle a été effacée de la
planche, et le rectangle resserré sur le seul feuillage. Ce sont des **images**, pas des volumes —
une planche de sprites peints, du même trait encré que le cel-shading du
reste. Chacun est un panneau dressé qui pivote vers la caméra autour de la
verticale **seulement** : il ne bascule jamais, et reste donc planté dans le
sol quelle que soit la hauteur du regard.

**Un seul appel de dessin pour tout le décor.** La planche sert d'atlas :
chaque sprite n'est qu'un rectangle de coordonnées dedans, et les trois cent
cinquante panneaux tiennent dans une seule géométrie. C'est le vertex shader
qui les redresse un à un vers la caméra, à partir de leur point d'ancrage au
sol — le faire sur le processeur demanderait de réécrire des milliers de
sommets à chaque image.

L'atlas est reconstruit à partir de la planche d'origine, pas découpé à l'œil :
les sprites y sont détourés par composantes connexes puis **repaqués**. Sans
cela, les boîtes se chevauchent — celle des tribunes avalait le dirigeable, et
il serait réapparu dans le ciel des gradins.

La brume est appliquée à la main : un `ShaderMaterial` ne reçoit pas le `fog`
de la scène tout cuit, et sans elle le décor lointain resterait net et coloré
devant un horizon noyé de blanc. La découpe passe par un seuil d'opacité
plutôt que par la transparence : le décor garde son contour sans rien devoir à
l'ordre de dessin.

**Le décor reçoit le trait comme le reste de la scène**, et c'est ce qui l'y
intègre. Il fournit pour cela sa propre version de la passe normales, percée
du même seuil d'opacité : sans elle, la passe ne verrait que les rectangles
porteurs et cernerait chaque arbre d'un cadre. La normale qu'elle sort est
plate, tournée vers l'œil — l'intérieur de l'image est déjà encré, seule sa
silhouette mérite un contour, et c'est la profondeur qui la donne. C'est
pourquoi `CelPipeline` échange les matériaux un à un plutôt que de tout
couvrir d'un `overrideMaterial` : un objet peut avoir besoin de sa propre
version de cette passe.

**Le semis** est déterministe : une même graine donne toujours le même
paysage, ce qui permet de régler une scène sans qu'elle se remette à bouger
sous les yeux à chaque rechargement. Il est régulier et brouillé plutôt que
pur hasard, qui faisait des grappes et laissait des lignes droites entièrement
nues. Chaque sprite déclare la bande de distance où il a sa place : ce qui
borde la piste est petit et proche, ce qui fait le paysage est grand et loin.
Il est semé des deux côtés du ruban, dehors comme dedans — mais à l'intérieur
la boucle se referme sur elle-même, et une pièce posée trop au large
retomberait sur la portion d'en face : on la rapproche du bord, puis on
renonce plutôt que de planter un arbre sur le bitume.

Le dirigeable ne se tire pas avec le reste — trop voyant pour se retrouver en
nombre au gré du hasard, il est posé à part, en compte fixe, dans le ciel.

### Les équipements

`src/kart/gear.js` : chaque caisse traversée fait piocher un objet, qui vient
se monter sur le kart et y reste. Le catalogue est une simple liste — un
fichier et la fonction qui l'ajuste — et ajouter une entrée suffit à enrichir
la pioche, sans toucher ni au kart ni aux caisses. Le rang est pris avant le
chargement : deux caisses rapprochées piochent bien deux objets différents, et
jamais deux fois le même. Un équipement introuvable ne fait qu'un
avertissement en console ; la balade continue.

Chaque modèle arrive avec ses unités, son cap et ses pièces en trop : c'est la
fonction d'ajustage qui en fait un équipement.

**Les skis.** Le fichier ne contient qu'un ski, un bâton et sa dragonne. Le
ski se reconnaît à son emprise au sol — de loin la pièce la plus étalée, là où
le bâton est fin et haut — puis il est redressé avant d'être mis à l'échelle :
il est posé de biais dans le fichier, et mesurer sa boîte englobante telle
quelle donnerait la diagonale, donc un ski deux fois trop court. Le cap du
grand axe se lit dans la covariance des sommets projetés au sol, qui a une
forme fermée en deux dimensions — inutile d'itérer comme on le fait sur les
roues du kart. Le ski redressé est enfin dupliqué de part et d'autre, à la
voie du kart, sous ses roues. Il est plus long que le kart à dessein : à sa
mesure, il disparaîtrait sous le carénage et le ramassage ne se verrait pas.

**Le paquet de chips.** Le fichier en contient cinq — cinq fois la même forme,
superposée, chacune piochant sa case dans un atlas d'emballages. On garde le
premier, le reste ne ferait que se battre pour la profondeur. Le maillage est
recopié dans son propre repère, transformations des parents cuites dans la
géométrie : le sortir de sa hiérarchie sans cela lui ferait perdre la
conversion d'axes que l'export a laissée au-dessus de lui.

**Les points de montage.** Un équipement déclare où il va. `floor` le range
dans le repère du kart, par rapport au sol et non par rapport au châssis, qui
est lui-même remonté de la hauteur des pneus. `flag` le hisse à la place du
drapeau : l'étoffe s'efface, l'objet s'installe dans son repère, à son
emplacement et à sa taille — et comme c'est le pivot de l'étoffe qui bat,
autour de l'axe du mât, il hérite du vent sans qu'on ait à l'animer. Sa taille
est lue sur l'étoffe plutôt que fixée en mètres : la géométrie du kart est
exprimée dans les unités de son fichier d'origine, et un équipement normalisé
ne saurait pas, seul, de combien s'y réduire.

Le ramassage déclenche un bond —
une arche d'un peu plus d'un demi-seconde, nez qui lève à la détente et pique
à la retombée. Il part à l'instant du contact, pas à la fin du chargement : il
ne faut pas attendre un fichier pour que le ramassage se voie.

### Le cel-shading

Deux moitiés, dans `src/core/` :

1. **Les aplats** — `toon.js` remplace les matériaux par des `MeshToonMaterial`
   partageant une rampe d'éclairage de quatre paliers (`makeToonGradient`).
2. **Le trait** — `CelPipeline.js` rend d'abord la scène en normales +
   profondeur dans une cible séparée (`MeshNormalMaterial` en override), puis
   une passe de composition détecte les arêtes : écart de normale pour les
   arêtes de forme, écart de profondeur pour les silhouettes. Le seuil de
   profondeur s'élargit avec la distance, sinon le lointain se couvre de traits
   parasites.

Le splash screen utilise exactement le même pipeline sur sa propre scène.

### Le moteur du kart

`src/audio/Engine.js` : une boucle de ralenti, transposée par la vitesse de
lecture. On ne cherche pas ici la rigueur du Doppler des panneaux — un moteur
qui monte dans les tours **est** une lecture accélérée, l'accélération de la
bande est l'effet et non un artefact à corriger. La vitesse de lecture va du
ralenti au plein régime, rattrapée d'image en image : le défilement peut
s'arrêter net sous le doigt, pas un moteur. Le niveau suit lui aussi la
vitesse, mais sans jamais descendre sous un plancher : le ralenti doit
s'entendre à l'arrêt.

Il est **coupé par défaut** : le ronron couvrait les panneaux et lassait vite.
Le moteur reste en place, et le curseur du panneau de réglages le rallume. La
lecture ne démarre qu'au premier niveau non nul — inutile de faire tourner une
source pour un silence.

Le son n'est pas spatialisé, contrairement à celui des panneaux. Le moteur est
celui qu'on pilote, pas un objet qu'on croise : la caméra lui colle au train
d'un bout à l'autre du tour, et le promener dans le champ stéréo ne ferait que
le déplacer sans raison. Il reste branché sur l'écoute de la scène, donc le
volume général de l'opt-in le coupe comme le reste, et son niveau de référence
se règle à part dans le panneau.

Le fichier manquant ne fait qu'un avertissement en console : la balade se
passe d'un moteur, elle ne doit pas s'arrêter pour lui.

### L'écran d'accueil

`src/ui/Splash.js` et la feuille de style : le splash est aux couleurs du
Groupe LMWR — logotype vectoriel, nuit bleue de la marque en fond, corail en
accent, et la variable Jost pour toute la page, la même que le bandeau de
l'horizon. Le bleu `#1119d9` ne porte pas de texte sur ce fond : il est trop
sombre pour cela, et il tient donc le fond pendant que le corail prend les
titres, le bouton et le HUD. Le contre-jour de la scène 3D reprend le corail,
pour que l'arête du kart réponde au reste de la page.

Le bloc de texte est haut — logotype, sur-titre, titre sur plusieurs lignes.
Le kart se tient donc franchement au-dessus de lui, et le voile qui l'assombrit
monte plus haut qu'il n'y paraît : sans cela, le logotype passe derrière une
roue et la signature devient illisible.

### Les réglages à chaud

Un panneau lil-GUI expose les trois réglages qu'on a envie de tâtonner à
l'oreille — hauteur maximale de la transposition, distance à partir de
laquelle le son décroît, volume général — et un bouton qui les copie en JSON
dans le presse-papiers. Ils modifient l'objet `AUDIO` de `audio/Speaker.js`,
que les haut-parleurs relisent à chaque image : rien à recharger.

Il s'affiche en développement, ou sur n'importe quelle mise en ligne en
ajoutant `?gui` à l'adresse. lil-GUI est chargé dynamiquement, il ne pèse donc
pas sur le bundle principal (30 ko dans un chunk à part, jamais téléchargé
sans la requête). Le curseur de volume se recale sur l'opt-in du splash.

### Images par seconde

Le rendu est plafonné à 60 images par seconde (`FRAME_MS` dans `main.js`) : sur
un écran à 120 Hz, une image sur deux est sautée, la balade n'y gagne rien et
le post-process coûte cher. En développement seulement, un compteur s'affiche
en haut à droite.

### Les ombres

Elles sont franches : `BasicShadowMap`, un seul échantillon, donc aucune
pénombre dégradée — le pendant, côté éclairage, des aplats du cel-shading. La
carte d'ombre est resserrée autour du kart (26 m de demi-côté pour 4 096 px,
soit un peu plus d'un centimètre par texel) et le soleil la suit.

### Le kart

`public/models/kart.glb`. Il arrive sans convention d'orientation (export OBJ) :
`loadKart()` le recentre, en déduit le sens de marche à partir de sa boîte
englobante, le met à l'échelle (3,4 m) et pose ses roues au sol. Pour en
changer, il suffit de remplacer le fichier.

Sur le circuit il ne pilote pas : il est posé à l'abscisse donnée par le scroll,
avec un roulis amorti qui le fait « s'asseoir » dans les courbes.

Ses pièces mobiles sont découpées de la géométrie au chargement
(`splitParts`), le modèle n'étant qu'un maillage par matériau :

- le **drapeau** se repère à sa hauteur : tous les triangles au-dessus d'une
  hauteur de coupe partent dans un pivot posé sur l'axe du mât, le mât restant
  donc soudé quand le pivot tourne. Il se couche vers l'arrière avec la
  vitesse, et l'étoffe bat autour de lui — une rotation autour de l'axe du mât,
  qui ne la décolle jamais de son accroche ;
- le **volant** et les **roues avant** sont des îlots de triangles isolés, que
  l'on retrouve par union-find sur les sommets puis que l'on identifie à leur
  position (haut et dans l'axe pour le volant, au sol et déportées côté nez
  pour les roues). L'axe de rotation du volant est celui de son disque : la
  direction dans laquelle ses sommets s'étalent le moins, trouvée par itération
  de puissance sur la covariance.

Les deux braquent d'un angle proportionnel à la courbure du tracé, normalisée
par le rayon du virage le plus serré.

### La caméra

Elle se tient toujours à `DISTANCE` derrière le kart, le long d'une **direction
amortie**. C'est ce qui lui évite de se cogner dans les virages — elle y entre
avec un temps de retard — tout en gardant un écart au kart rigoureusement
constant, la direction étant toujours unitaire. Amortir une position dans
l'espace, au contraire, ferait décrocher la caméra dès qu'on défile vite ; la
poser au point près sur le tracé la ferait osciller à chaque inflexion.

La visée suit la même règle : c'est la *direction* du regard qui est amortie,
pas le point regardé, qui filerait à l'horizon à grande vitesse. Mesuré dans
l'épingle, l'à-coup du regard est divisé par deux par rapport à une caméra
posée sur le tracé, et l'écart au kart ne varie pas d'un centimètre.

## Arborescence

```
src/
  core/      Stage, CelPipeline, toon, Sky, Mountains, Greeting, brand,
             asterisk, ChaseCamera, Scroll
  track/     Circuit (tracé, rubans, terrain), Billboards (+ écrans vidéo),
             Crates (boîtes à livrée), Decor (sprites de bord de piste)
  audio/     Speaker (son spatialisé et Doppler), Engine (moteur du kart)
  kart/      chargement, découpe du drapeau, pose du kart, équipements
  ui/        Splash, gui (réglages audio)
```

## Accès et déploiement

Un push sur `main` déclenche `.github/workflows/deploy.yml` : build avec
`BASE_PATH=/<nom npm>/`, puis rsync de `dist/` vers le lab. Le préfixe est lu
par `vite.config.js` pour les bundles, les feuilles de style et le gabarit, et
par `core/asset.js` pour les fichiers chargés en JavaScript (modèles, textures,
sons, vidéos) — que Vite ne réécrit pas.

La démo est fermée par le mot de passe du hub : le workflow dépose dans
`dist/.access` l'empreinte scrypt du secret `LAB_PAGE_PASSWORD`, que le hub lit
sans jamais la servir. Le hub demande alors un identifiant — libre, il n'est pas
vérifié — et ce mot de passe. Sans le secret, pas de fichier `.access`, et la
démo est publique.

Secrets à créer dans Settings › Secrets and variables › Actions : `LAB_SSH_HOST`,
`LAB_SSH_USER`, `LAB_SSH_PASSWORD`, `LAB_PAGE_PASSWORD`, et facultativement
`LAB_SSH_KNOWN_HOSTS` pour épingler l'empreinte du serveur.

## Réglages utiles

| Quoi | Où |
| --- | --- |
| Allure et longueur de page | `METRES_PER_PIXEL`, `LAPS_PER_PAGE` — `core/Scroll.js` |
| Inertie du scroll | `lerp` — `core/Scroll.js` |
| Tracé, taille, largeur de piste, vibreurs | `LAYOUT`, `SCALE`, `ROAD_WIDTH`, `KERB_PERIOD` — `track/Circuit.js` |
| Épaisseur et seuils du trait | uniformes `uThickness`, `uNormalEdge`, `uDepthEdge` — `core/CelPipeline.js` |
| Nombre de paliers d'éclairage | `makeToonGradient(4)` — `core/Stage.js` |
| Ciel, brume, densité de nuages | `ZENITH`, `HORIZON`, `HAZE` — `core/Stage.js`, `cover` — `core/Sky.js` |
| Braquage des roues et du volant | `WHEEL_LOCK`, `STEERING_LOCK` — `kart/Kart.js` |
| Position de la caméra | `DISTANCE`, `HEIGHT`, `LOOK_AHEAD` — `core/ChaseCamera.js` |
| Hauteur de découpe du drapeau | `FLAG_CUT` — `kart/Kart.js` |
| Souplesse de la caméra en virage | `TURN_DAMPING`, `AIM_DAMPING`, `LOOK_AHEAD` — `core/ChaseCamera.js` |
| Finesse du rendu (performance) | `PIXEL_RATIO_MAX` — `core/Stage.js` ; `FRAME_MS` — `main.js` |
| Nombre, taille et recul des panneaux | `count` (appel dans `main.js`), `HEIGHT`, `MARGIN` — `track/Billboards.js` |
| Avance du déclenchement des caisses | objet `CRATES` — `track/Crates.js`, ou le panneau lil-GUI |
| Ampleur et durée de l'explosion | objet `BURST` — `track/Burst.js`, ou le panneau lil-GUI ; `SHARDS`, `SIZE`, `SPEED` — même fichier |
| Distance d'extinction du haut-parleur | `HEARING_RADIUS` — `track/Billboards.js` |
| Déclenchement du flou de vitesse | objet `FRENZY` — `core/Scroll.js`, ou le panneau lil-GUI ; `RUSH`, `RUSH_ATTACK`, `RUSH_RELEASE` — `core/Stage.js` |
| Grain du flou | objet `GRAIN` — `core/CelPipeline.js`, ou le panneau lil-GUI |
| Force et traînée du flou | `RUSH_MAX` — `core/Stage.js` ; `TAPS`, `TRAIL`, `STRETCH` — `core/CelPipeline.js` |
| Portée et Doppler du son | objet `AUDIO` — `audio/Speaker.js`, ou le panneau lil-GUI |
| Finesse du transpositeur | `GRAIN`, `DRY_BELOW` — `public/audio/doppler-processor.js` |
| Plafond d'images par seconde | `FRAME_MS` — `main.js` |

## Limites connues

- Décor encore sommaire : prairie, ciel, circuit et panneaux publicitaires.
  Bâtiments, tribunes et végétation restent à faire.
- Les roues tournent dans les virages mais ne roulent pas : elles ne tournent
  pas sur elles-mêmes avec la vitesse.
- Le rebouclage en haut/bas de page coupe l'inertie en cours : le kart repart
  d'un scroll net.
