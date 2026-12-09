/**
 * Catalogue maison, phase 20 (docs/ENTRAINEMENT.md) : exercices au poids du corps sans matériel (débutant à
 * confirmé) et étirements proposés après la séance. Identifiants stables `FWA_…`, textes rédigés pour l'application
 * (aucune copie) en français, allemand de Suisse (« Sie », sans « ß »), italien (« Lei ») et anglais britannique,
 * avec consignes de sécurité. Sans charge (`loadable: false`) : progression en répétitions ou en durée.
 *
 * Mouvements classiques de la préparation physique au poids du corps (pompes, squats, fentes, ponts, gainage…) ;
 * étirements statiques tenus 30 s, jusqu'à une légère tension, sans douleur (ACSM, *Guidelines for Exercise Testing
 * and Prescription*, 11e éd., 2021).
 */
import type { AppLocale, ExerciseLevel, ExerciseMeasure } from '../../../shared/types';
import type { HouseExercise, HouseTexts } from './houseExercises';

type Lang = AppLocale;
type Safety = Readonly<Record<Lang, string>>;
/** Nom puis consignes, par langue. */
type Texts = Readonly<Record<Lang, readonly [string, ...string[]]>>;

/* ───────────── Consignes de sécurité communes ───────────── */
const STOP: Safety = {
  fr: 'Arrêtez en cas de douleur, de vertige ou d’essoufflement inhabituel.',
  de: 'Hören Sie bei Schmerzen, Schwindel oder ungewöhnlicher Atemnot sofort auf.',
  it: 'Si fermi in caso di dolore, capogiri o fiato corto insolito.',
  en: 'Stop if you feel any pain, dizziness or unusual breathlessness.',
};
const BREATHE: Safety = {
  fr: 'Respirez pendant l’effort, sans bloquer votre souffle.',
  de: 'Atmen Sie während der Anstrengung weiter, ohne die Luft anzuhalten.',
  it: 'Respiri durante lo sforzo, senza trattenere il fiato.',
  en: 'Keep breathing throughout; do not hold your breath.',
};
const BACK: Safety = {
  fr: 'Gardez le dos neutre : ne creusez pas les reins.',
  de: 'Halten Sie den Rücken neutral: kein Hohlkreuz.',
  it: 'Tenga la schiena neutra: non inarchi la zona lombare.',
  en: 'Keep your back neutral: do not arch your lower back.',
};
const KNEE: Safety = {
  fr: 'Le genou suit la direction des orteils, sans rentrer vers l’intérieur.',
  de: 'Das Knie zeigt in Richtung der Zehen und kippt nicht nach innen.',
  it: 'Il ginocchio segue la direzione delle dita del piede, senza rientrare verso l’interno.',
  en: 'Keep your knee in line with your toes; do not let it cave inwards.',
};
const STABLE: Safety = {
  fr: 'Utilisez une chaise, un banc ou une marche bien stable, calé contre un mur.',
  de: 'Verwenden Sie einen sehr stabilen Stuhl, eine Bank oder eine Stufe, an eine Wand gestellt.',
  it: 'Usi una sedia, una panca o un gradino ben stabile, appoggiato a una parete.',
  en: 'Use a very stable chair, bench or step, placed against a wall.',
};
const WRISTS: Safety = {
  fr: 'Mains à plat sous les épaules ; si les poignets tirent, passez à une version plus facile.',
  de: 'Hände flach unter den Schultern; wenn die Handgelenke ziehen, wählen Sie eine leichtere Variante.',
  it: 'Mani appoggiate sotto le spalle; se i polsi tirano, passi a una versione più facile.',
  en: 'Hands flat under your shoulders; if your wrists complain, switch to an easier version.',
};
const IMPACT: Safety = {
  fr: 'Sol non glissant et chaussures ; sans sauter si les genoux ou le dos sont sensibles.',
  de: 'Rutschfester Boden und Schuhe; ohne Springen, wenn Knie oder Rücken empfindlich sind.',
  it: 'Pavimento non scivoloso e scarpe; senza saltare se ginocchia o schiena sono sensibili.',
  en: 'Non-slip floor and shoes; do it without jumping if your knees or back are sensitive.',
};
const STRETCH: Safety = {
  fr: 'Étirez jusqu’à une légère tension, jamais jusqu’à la douleur, sans à-coups.',
  de: 'Dehnen Sie bis zu einer leichten Spannung, nie bis zum Schmerz, ohne zu wippen.',
  it: 'Allunghi fino a una leggera tensione, mai fino al dolore, senza molleggiare.',
  en: 'Stretch to a gentle tension, never to the point of pain, and do not bounce.',
};
const FLOOR: Safety = {
  fr: 'Prenez votre temps pour vous relever du sol, en passant par le côté.',
  de: 'Nehmen Sie sich Zeit, um über die Seite vom Boden aufzustehen.',
  it: 'Si prenda il tempo di rialzarsi dal pavimento, passando dal fianco.',
  en: 'Take your time getting up from the floor, rolling onto your side first.',
};

interface Meta {
  measure: ExerciseMeasure;
  level: ExerciseLevel;
  category: HouseExercise['category'];
  force: HouseExercise['force'];
  mechanic: HouseExercise['mechanic'];
  primary: string[];
  secondary?: string[];
}

function home(id: string, m: Meta, t: Texts, safety: readonly Safety[]): HouseExercise {
  const texts = {} as Record<Lang, HouseTexts>;
  for (const l of ['fr', 'de', 'it', 'en'] as const) {
    const [name, ...instructions] = t[l];
    texts[l] = { name, instructions, safety: safety.map((s) => s[l]) };
  }
  return {
    id,
    measure: m.measure,
    level: m.level,
    category: m.category,
    equipment: 'body only',
    force: m.force,
    mechanic: m.mechanic,
    primary_muscles: m.primary,
    secondary_muscles: m.secondary ?? [],
    texts,
  };
}

const reps = (level: ExerciseLevel, force: Meta['force'], mechanic: Meta['mechanic'], primary: string[], secondary: string[] = []): Meta => ({
  measure: 'reps',
  level,
  category: 'strength',
  force,
  mechanic,
  primary,
  secondary,
});
const hold = (level: ExerciseLevel, primary: string[], secondary: string[] = [], category: Meta['category'] = 'strength'): Meta => ({
  measure: 'time',
  level,
  category,
  force: 'static',
  mechanic: category === 'stretching' ? null : 'compound',
  primary,
  secondary,
});
const stretch = (primary: string[], secondary: string[] = []): Meta => hold('beginner', primary, secondary, 'stretching');

/* ───────────── Exercices au poids du corps ───────────── */
export const HOME_EXERCISES: readonly HouseExercise[] = [
  home('FWA_Incline_Pushup', reps('beginner', 'push', 'compound', ['chest'], ['triceps', 'shoulders']), {
    fr: ['Pompes inclinées (mains sur une table)', 'Posez les mains sur le bord d’une table stable ou d’un plan de travail, un peu plus large que les épaules.', 'Reculez les pieds pour que le corps forme une ligne droite de la tête aux talons.', 'Descendez la poitrine vers le bord en pliant les coudes, puis repoussez.'],
    de: ['Schräge Liegestütze (Hände auf einem Tisch)', 'Legen Sie die Hände etwas breiter als schulterbreit auf die Kante eines stabilen Tisches oder einer Arbeitsfläche.', 'Gehen Sie mit den Füssen zurück, bis der Körper vom Kopf bis zu den Fersen eine gerade Linie bildet.', 'Senken Sie die Brust durch Beugen der Ellbogen zur Kante und drücken Sie sich wieder hoch.'],
    it: ['Piegamenti inclinati (mani su un tavolo)', 'Appoggi le mani sul bordo di un tavolo stabile o di un piano di lavoro, un po’ più larghe delle spalle.', 'Arretri i piedi finché il corpo forma una linea retta dalla testa ai talloni.', 'Porti il petto verso il bordo piegando i gomiti, poi si spinga di nuovo su.'],
    en: ['Incline press-up (hands on a table)', 'Place your hands on the edge of a sturdy table or worktop, slightly wider than your shoulders.', 'Walk your feet back until your body forms a straight line from head to heels.', 'Bend your elbows to lower your chest towards the edge, then push back up.'],
  }, [STABLE, BACK, STOP]),
  home('FWA_Knee_Pushup', reps('beginner', 'push', 'compound', ['chest'], ['triceps', 'shoulders']), {
    fr: ['Pompes sur les genoux', 'À genoux sur un tapis, posez les mains au sol un peu plus large que les épaules.', 'Avancez les mains pour que le corps forme une ligne droite des genoux à la tête.', 'Descendez la poitrine près du sol en gardant les coudes à environ 45° du corps, puis repoussez.'],
    de: ['Liegestütze auf den Knien', 'Knien Sie auf einer Matte und setzen Sie die Hände etwas breiter als schulterbreit auf den Boden.', 'Schieben Sie die Hände nach vorne, bis der Körper von den Knien bis zum Kopf eine gerade Linie bildet.', 'Senken Sie die Brust nahe zum Boden, die Ellbogen etwa 45° vom Körper, und drücken Sie sich wieder hoch.'],
    it: ['Piegamenti sulle ginocchia', 'In ginocchio su un tappetino, appoggi le mani a terra un po’ più larghe delle spalle.', 'Porti avanti le mani finché il corpo forma una linea retta dalle ginocchia alla testa.', 'Porti il petto vicino al pavimento con i gomiti a circa 45° dal corpo, poi si spinga su.'],
    en: ['Kneeling press-up', 'Kneel on a mat and place your hands on the floor slightly wider than your shoulders.', 'Move your hands forward until your body forms a straight line from knees to head.', 'Lower your chest close to the floor with your elbows at about 45° to your body, then push back up.'],
  }, [WRISTS, BACK, STOP]),
  home('FWA_Pushup', reps('intermediate', 'push', 'compound', ['chest'], ['triceps', 'shoulders', 'abdominals']), {
    fr: ['Pompes', 'En appui sur les mains et la pointe des pieds, mains un peu plus large que les épaules.', 'Serrez abdominaux et fessiers : le corps reste gainé comme une planche.', 'Descendez jusqu’à frôler le sol, coudes à environ 45° du corps, puis repoussez d’un bloc.'],
    de: ['Liegestütze', 'Stützen Sie sich auf Hände und Zehenspitzen, die Hände etwas breiter als schulterbreit.', 'Spannen Sie Bauch und Gesäss an: Der Körper bleibt gerade wie ein Brett.', 'Senken Sie sich, bis Sie fast den Boden berühren, die Ellbogen etwa 45° vom Körper, und drücken Sie sich in einem Stück hoch.'],
    it: ['Piegamenti sulle braccia', 'In appoggio sulle mani e sulle punte dei piedi, mani un po’ più larghe delle spalle.', 'Contragga addominali e glutei: il corpo resta rigido come un’asse.', 'Scenda fino a sfiorare il pavimento, gomiti a circa 45° dal corpo, poi risalga tutto d’un pezzo.'],
    en: ['Press-up', 'Support yourself on your hands and toes, hands slightly wider than your shoulders.', 'Brace your abs and glutes so your body stays as straight as a plank.', 'Lower until you almost touch the floor, elbows at about 45° to your body, then push up in one piece.'],
  }, [WRISTS, BACK, STOP]),
  home('FWA_Diamond_Pushup', reps('expert', 'push', 'compound', ['triceps'], ['chest', 'shoulders']), {
    fr: ['Pompes mains rapprochées', 'En position de pompe, rapprochez les mains sous la poitrine, pouces et index presque en contact.', 'Descendez lentement en gardant les coudes près du corps.', 'Repoussez jusqu’aux bras tendus sans verrouiller les coudes.'],
    de: ['Liegestütze mit enger Handstellung', 'Bringen Sie in der Liegestützposition die Hände unter der Brust zusammen, Daumen und Zeigefinger berühren sich fast.', 'Senken Sie sich langsam, die Ellbogen nah am Körper.', 'Drücken Sie sich hoch, bis die Arme gestreckt sind, ohne die Ellbogen durchzudrücken.'],
    it: ['Piegamenti a mani strette', 'In posizione di piegamento, avvicini le mani sotto il petto, pollici e indici quasi a contatto.', 'Scenda lentamente tenendo i gomiti vicini al corpo.', 'Spinga fino alle braccia tese senza bloccare i gomiti.'],
    en: ['Close-grip press-up', 'In the press-up position, bring your hands together under your chest, thumbs and index fingers almost touching.', 'Lower slowly, keeping your elbows close to your body.', 'Push up until your arms are straight without locking your elbows.'],
  }, [WRISTS, BACK, STOP]),
  home('FWA_Pike_Pushup', reps('intermediate', 'push', 'compound', ['shoulders'], ['triceps', 'chest']), {
    fr: ['Pompes en V (épaules)', 'Mains au sol largeur d’épaules, levez les hanches pour former un V à l’envers, jambes aussi tendues que possible.', 'Pliez les coudes pour amener le sommet de la tête vers le sol, entre les mains.', 'Repoussez pour revenir en V.'],
    de: ['Liegestütze im V (Schultern)', 'Hände schulterbreit am Boden, heben Sie die Hüfte zu einem umgekehrten V, die Beine möglichst gestreckt.', 'Beugen Sie die Ellbogen und führen Sie den Scheitel zwischen den Händen zum Boden.', 'Drücken Sie sich zurück ins V.'],
    it: ['Piegamenti a V (spalle)', 'Mani a terra alla larghezza delle spalle, sollevi i fianchi formando una V capovolta, gambe il più possibile tese.', 'Pieghi i gomiti portando la sommità della testa verso il pavimento, tra le mani.', 'Spinga per tornare a V.'],
    en: ['Pike press-up (shoulders)', 'Hands on the floor shoulder-width apart, lift your hips into an upside-down V, legs as straight as possible.', 'Bend your elbows to bring the top of your head towards the floor between your hands.', 'Push back up into the V.'],
  }, [WRISTS, STOP]),
  home('FWA_Chair_Dip', reps('intermediate', 'push', 'compound', ['triceps'], ['chest', 'shoulders']), {
    fr: ['Dips sur une chaise', 'Assis au bord d’une chaise stable, mains de chaque côté des hanches, doigts vers l’avant.', 'Avancez les fesses hors de la chaise, pieds au sol, genoux pliés.', 'Pliez les coudes vers l’arrière pour descendre de quelques centimètres, puis remontez bras tendus.'],
    de: ['Dips am Stuhl', 'Setzen Sie sich auf die Kante eines stabilen Stuhls, die Hände neben der Hüfte, die Finger nach vorne.', 'Schieben Sie das Gesäss vor den Stuhl, die Füsse am Boden, die Knie gebeugt.', 'Beugen Sie die Ellbogen nach hinten, senken Sie sich einige Zentimeter und kommen Sie mit gestreckten Armen wieder hoch.'],
    it: ['Dip su una sedia', 'Seduto sul bordo di una sedia stabile, mani ai lati dei fianchi, dita in avanti.', 'Porti i glutei fuori dalla sedia, piedi a terra, ginocchia piegate.', 'Pieghi i gomiti all’indietro per scendere di qualche centimetro, poi risalga a braccia tese.'],
    en: ['Chair dip', 'Sit on the edge of a sturdy chair with your hands beside your hips, fingers pointing forwards.', 'Slide your bottom off the chair, feet on the floor, knees bent.', 'Bend your elbows backwards to lower a few centimetres, then press back up with straight arms.'],
  }, [STABLE, {
    fr: 'Ne descendez pas plus bas que les épaules à hauteur des coudes.',
    de: 'Gehen Sie nicht tiefer, als bis die Schultern auf Höhe der Ellbogen sind.',
    it: 'Non scenda oltre il punto in cui le spalle sono all’altezza dei gomiti.',
    en: 'Do not go lower than your shoulders level with your elbows.',
  }, STOP]),
  home('FWA_Bodyweight_Squat', reps('beginner', 'push', 'compound', ['quadriceps'], ['glutes', 'hamstrings']), {
    fr: ['Squat au poids du corps', 'Debout, pieds largeur de hanches ou un peu plus, pointes légèrement ouvertes.', 'Poussez les hanches en arrière et pliez les genoux comme pour vous asseoir, talons au sol, buste fier.', 'Descendez aussi bas que confortable, puis remontez en poussant dans les talons.'],
    de: ['Kniebeuge ohne Gewicht', 'Stehen Sie mit hüftbreiten oder etwas breiteren Füssen, die Fussspitzen leicht nach aussen.', 'Schieben Sie die Hüfte nach hinten und beugen Sie die Knie, als wollten Sie sich setzen; Fersen am Boden, Brust aufrecht.', 'Gehen Sie so tief, wie es angenehm ist, und drücken Sie sich über die Fersen wieder hoch.'],
    it: ['Squat a corpo libero', 'In piedi, piedi alla larghezza dei fianchi o poco più, punte leggermente aperte.', 'Porti i fianchi indietro e pieghi le ginocchia come per sedersi, talloni a terra, busto eretto.', 'Scenda fin dove è comodo, poi risalga spingendo sui talloni.'],
    en: ['Bodyweight squat', 'Stand with your feet hip-width apart or slightly wider, toes turned out a little.', 'Push your hips back and bend your knees as if sitting down, heels on the floor, chest up.', 'Go as low as is comfortable, then stand up by driving through your heels.'],
  }, [KNEE, BACK, STOP]),
  home('FWA_Reverse_Lunge', reps('beginner', 'push', 'compound', ['quadriceps'], ['glutes', 'hamstrings']), {
    fr: ['Fente arrière', 'Debout, faites un grand pas en arrière avec une jambe.', 'Descendez le genou arrière vers le sol, le buste droit, le poids sur la jambe avant.', 'Poussez sur le talon avant pour revenir debout. Alternez les jambes.'],
    de: ['Ausfallschritt nach hinten', 'Machen Sie aus dem Stand einen grossen Schritt mit einem Bein nach hinten.', 'Senken Sie das hintere Knie zum Boden, der Oberkörper bleibt aufrecht, das Gewicht auf dem vorderen Bein.', 'Drücken Sie sich über die vordere Ferse zurück in den Stand. Wechseln Sie die Beine.'],
    it: ['Affondo all’indietro', 'In piedi, faccia un lungo passo indietro con una gamba.', 'Porti il ginocchio posteriore verso il pavimento, busto dritto, peso sulla gamba anteriore.', 'Spinga sul tallone anteriore per tornare in piedi. Alterni le gambe.'],
    en: ['Reverse lunge', 'From standing, take a long step backwards with one leg.', 'Lower your back knee towards the floor, upper body upright, weight on your front leg.', 'Drive through your front heel to return to standing. Alternate legs.'],
  }, [KNEE, {
    fr: 'Tenez-vous à un mur ou à une chaise si l’équilibre est difficile.',
    de: 'Halten Sie sich an einer Wand oder einem Stuhl fest, wenn das Gleichgewicht schwierig ist.',
    it: 'Si tenga a una parete o a una sedia se l’equilibrio è difficile.',
    en: 'Hold on to a wall or chair if balance is difficult.',
  }, STOP]),
  home('FWA_Split_Squat_Chair', reps('expert', 'push', 'compound', ['quadriceps'], ['glutes', 'hamstrings']), {
    fr: ['Squat bulgare (pied arrière sur une chaise)', 'Dos à une chaise stable, posez le dessus d’un pied sur l’assise derrière vous.', 'Le pied avant est assez loin pour que le genou reste au-dessus de la cheville en bas.', 'Descendez le genou arrière vers le sol, puis remontez en poussant sur la jambe avant. Changez de jambe.'],
    de: ['Bulgarische Kniebeuge (hinterer Fuss auf einem Stuhl)', 'Stellen Sie sich mit dem Rücken zu einem stabilen Stuhl und legen Sie den Fussrücken eines Fusses hinter sich auf die Sitzfläche.', 'Der vordere Fuss steht so weit vorne, dass das Knie unten über dem Knöchel bleibt.', 'Senken Sie das hintere Knie zum Boden und drücken Sie sich über das vordere Bein hoch. Wechseln Sie das Bein.'],
    it: ['Squat bulgaro (piede posteriore su una sedia)', 'Di spalle a una sedia stabile, appoggi il dorso di un piede sulla seduta dietro di sé.', 'Il piede anteriore è abbastanza avanti perché il ginocchio resti sopra la caviglia in basso.', 'Porti il ginocchio posteriore verso il pavimento, poi risalga spingendo sulla gamba anteriore. Cambi gamba.'],
    en: ['Bulgarian split squat (back foot on a chair)', 'With your back to a sturdy chair, rest the top of one foot on the seat behind you.', 'Place your front foot far enough forward that your knee stays above your ankle at the bottom.', 'Lower your back knee towards the floor, then push up through your front leg. Change legs.'],
  }, [STABLE, KNEE, STOP]),
  home('FWA_Step_Up', reps('beginner', 'push', 'compound', ['quadriceps'], ['glutes', 'calves']), {
    fr: ['Montée sur une marche', 'Face à la première marche d’un escalier, une main sur la rampe.', 'Posez tout le pied sur la marche et montez en poussant sur cette jambe, sans vous élancer avec l’autre.', 'Redescendez lentement. Faites toutes les répétitions d’un côté, puis changez.'],
    de: ['Aufsteigen auf eine Stufe', 'Stellen Sie sich vor die unterste Treppenstufe, eine Hand am Geländer.', 'Setzen Sie den ganzen Fuss auf die Stufe und steigen Sie mit Kraft aus diesem Bein hoch, ohne mit dem anderen Schwung zu holen.', 'Steigen Sie langsam wieder ab. Machen Sie alle Wiederholungen auf einer Seite und wechseln Sie dann.'],
    it: ['Salita su un gradino', 'Di fronte al primo gradino di una scala, una mano sul corrimano.', 'Appoggi tutto il piede sul gradino e salga spingendo su quella gamba, senza slanciarsi con l’altra.', 'Scenda lentamente. Faccia tutte le ripetizioni da un lato, poi cambi.'],
    en: ['Step-up', 'Face the bottom step of a staircase with one hand on the banister.', 'Place your whole foot on the step and stand up by pushing through that leg, without bouncing off the other.', 'Step down slowly. Do all the reps on one side, then switch.'],
  }, [{
    fr: 'Marche basse et stable, main sur la rampe, chaussures fermées.',
    de: 'Niedrige, stabile Stufe, Hand am Geländer, geschlossene Schuhe.',
    it: 'Gradino basso e stabile, mano sul corrimano, scarpe chiuse.',
    en: 'Low, stable step, hand on the banister, closed shoes.',
  }, KNEE, STOP]),
  home('FWA_Glute_Bridge', reps('beginner', 'push', 'compound', ['glutes'], ['hamstrings', 'lower back']), {
    fr: ['Pont fessier', 'Allongé sur le dos, genoux pliés, pieds à plat largeur de hanches, bras le long du corps.', 'Serrez les fessiers et soulevez le bassin jusqu’à former une ligne épaules-genoux.', 'Marquez une seconde en haut, puis redescendez lentement.'],
    de: ['Gesässbrücke', 'Legen Sie sich auf den Rücken, Knie gebeugt, Füsse hüftbreit flach am Boden, Arme neben dem Körper.', 'Spannen Sie das Gesäss an und heben Sie das Becken, bis Schultern, Hüfte und Knie eine Linie bilden.', 'Halten Sie oben eine Sekunde und senken Sie das Becken langsam ab.'],
    it: ['Ponte per i glutei', 'Sdraiato sulla schiena, ginocchia piegate, piedi appoggiati alla larghezza dei fianchi, braccia lungo il corpo.', 'Contragga i glutei e sollevi il bacino fino a formare una linea spalle-ginocchia.', 'Mantenga un secondo in alto, poi scenda lentamente.'],
    en: ['Glute bridge', 'Lie on your back, knees bent, feet flat and hip-width apart, arms by your sides.', 'Squeeze your glutes and lift your hips until your shoulders, hips and knees are in line.', 'Pause for a second at the top, then lower slowly.'],
  }, [BACK, FLOOR, STOP]),
  home('FWA_Single_Leg_Glute_Bridge', reps('intermediate', 'push', 'compound', ['glutes'], ['hamstrings']), {
    fr: ['Pont fessier sur une jambe', 'Allongé sur le dos, genoux pliés, tendez une jambe dans le prolongement de la cuisse.', 'Poussez dans le talon au sol pour monter le bassin, sans le laisser pencher.', 'Redescendez lentement. Faites toutes les répétitions d’un côté, puis changez.'],
    de: ['Einbeinige Gesässbrücke', 'Legen Sie sich mit gebeugten Knien auf den Rücken und strecken Sie ein Bein in Verlängerung des Oberschenkels.', 'Drücken Sie über die Ferse am Boden das Becken hoch, ohne es kippen zu lassen.', 'Senken Sie es langsam ab. Machen Sie alle Wiederholungen auf einer Seite und wechseln Sie dann.'],
    it: ['Ponte per i glutei su una gamba', 'Sdraiato sulla schiena, ginocchia piegate, distenda una gamba in linea con la coscia.', 'Spinga sul tallone a terra per sollevare il bacino, senza lasciarlo inclinare.', 'Scenda lentamente. Faccia tutte le ripetizioni da un lato, poi cambi.'],
    en: ['Single-leg glute bridge', 'Lie on your back with knees bent and straighten one leg in line with your thigh.', 'Push through the heel on the floor to lift your hips, without letting them tilt.', 'Lower slowly. Do all the reps on one side, then switch.'],
  }, [BACK, FLOOR, STOP]),
  home('FWA_Wall_Sit', hold('beginner', ['quadriceps'], ['glutes']), {
    fr: ['Chaise contre le mur', 'Dos contre un mur, avancez les pieds d’environ deux longueurs de pied.', 'Glissez le long du mur jusqu’à ce que les genoux soient pliés à 90° au plus (moins si c’est difficile).', 'Tenez la position, mains sur les cuisses, puis remontez en glissant.'],
    de: ['Wandsitzen', 'Lehnen Sie den Rücken an eine Wand und stellen Sie die Füsse etwa zwei Fusslängen nach vorne.', 'Rutschen Sie an der Wand hinunter, bis die Knie höchstens 90° gebeugt sind (weniger, wenn es schwer ist).', 'Halten Sie die Position, die Hände auf den Oberschenkeln, und rutschen Sie wieder hoch.'],
    it: ['Sedia al muro', 'Schiena contro una parete, porti avanti i piedi di circa due lunghezze di piede.', 'Scivoli lungo la parete finché le ginocchia sono piegate al massimo a 90° (meno se è difficile).', 'Mantenga la posizione, mani sulle cosce, poi risalga scivolando.'],
    en: ['Wall sit', 'Lean your back against a wall and walk your feet about two foot-lengths forward.', 'Slide down the wall until your knees are bent to 90° at most (less if it is hard).', 'Hold the position with your hands on your thighs, then slide back up.'],
  }, [KNEE, BREATHE, STOP]),
  home('FWA_Forearm_Plank', hold('beginner', ['abdominals'], ['shoulders', 'glutes']), {
    fr: ['Planche sur les avant-bras', 'Avant-bras au sol, coudes sous les épaules, jambes tendues sur la pointe des pieds (ou sur les genoux pour débuter).', 'Serrez abdominaux et fessiers : le corps forme une ligne droite, sans fesses en l’air ni dos creusé.', 'Tenez en respirant calmement.'],
    de: ['Unterarmstütz', 'Unterarme am Boden, Ellbogen unter den Schultern, Beine gestreckt auf den Zehenspitzen (oder für den Anfang auf den Knien).', 'Spannen Sie Bauch und Gesäss an: Der Körper bildet eine gerade Linie, weder Gesäss in der Luft noch Hohlkreuz.', 'Halten Sie die Position und atmen Sie ruhig.'],
    it: ['Plank sugli avambracci', 'Avambracci a terra, gomiti sotto le spalle, gambe tese sulle punte (o sulle ginocchia per iniziare).', 'Contragga addominali e glutei: il corpo forma una linea retta, senza glutei in alto né schiena inarcata.', 'Mantenga respirando con calma.'],
    en: ['Forearm plank', 'Forearms on the floor, elbows under your shoulders, legs straight on your toes (or on your knees to start).', 'Brace your abs and glutes so your body forms a straight line, with no raised bottom or sagging back.', 'Hold while breathing calmly.'],
  }, [BACK, BREATHE, STOP]),
  home('FWA_Side_Plank', hold('intermediate', ['abdominals'], ['shoulders', 'glutes', 'abductors']), {
    fr: ['Gainage latéral', 'Allongé sur le côté, coude sous l’épaule, jambes l’une sur l’autre (ou genoux pliés pour débuter).', 'Soulevez le bassin pour aligner tête, hanches et pieds.', 'Tenez, puis changez de côté.'],
    de: ['Seitstütz', 'Legen Sie sich auf die Seite, den Ellbogen unter der Schulter, die Beine übereinander (oder für den Anfang mit gebeugten Knien).', 'Heben Sie das Becken, bis Kopf, Hüfte und Füsse eine Linie bilden.', 'Halten Sie die Position und wechseln Sie dann die Seite.'],
    it: ['Plank laterale', 'Sdraiato sul fianco, gomito sotto la spalla, gambe sovrapposte (o ginocchia piegate per iniziare).', 'Sollevi il bacino per allineare testa, fianchi e piedi.', 'Mantenga, poi cambi lato.'],
    en: ['Side plank', 'Lie on your side, elbow under your shoulder, legs stacked (or knees bent to start).', 'Lift your hips to line up your head, hips and feet.', 'Hold, then change sides.'],
  }, [BREATHE, FLOOR, STOP]),
  home('FWA_Dead_Bug', reps('beginner', 'static', 'compound', ['abdominals'], ['lower back']), {
    fr: ['Dead bug (gainage sur le dos)', 'Sur le dos, bras tendus vers le plafond, hanches et genoux pliés à 90°.', 'Plaquez le bas du dos au sol, puis allongez lentement un bras et la jambe opposée sans toucher le sol.', 'Revenez et changez de côté ; chaque côté compte pour une répétition.'],
    de: ['Dead Bug (Rumpfspannung in Rückenlage)', 'Legen Sie sich auf den Rücken, Arme zur Decke gestreckt, Hüfte und Knie 90° gebeugt.', 'Drücken Sie den unteren Rücken in den Boden und strecken Sie langsam einen Arm und das gegenüberliegende Bein, ohne den Boden zu berühren.', 'Kommen Sie zurück und wechseln Sie die Seite; jede Seite zählt als eine Wiederholung.'],
    it: ['Dead bug (core sulla schiena)', 'Sulla schiena, braccia tese verso il soffitto, fianchi e ginocchia piegati a 90°.', 'Appiattisca la zona lombare a terra, poi distenda lentamente un braccio e la gamba opposta senza toccare il pavimento.', 'Torni e cambi lato; ogni lato conta come una ripetizione.'],
    en: ['Dead bug', 'Lie on your back, arms straight up towards the ceiling, hips and knees bent to 90°.', 'Press your lower back into the floor, then slowly extend one arm and the opposite leg without touching the floor.', 'Return and switch sides; each side counts as one rep.'],
  }, [BACK, FLOOR, STOP]),
  home('FWA_Bird_Dog', reps('beginner', 'static', 'compound', ['lower back'], ['glutes', 'abdominals', 'shoulders']), {
    fr: ['Bras et jambe opposés à quatre pattes', 'À quatre pattes, mains sous les épaules, genoux sous les hanches, dos plat.', 'Allongez lentement un bras devant vous et la jambe opposée derrière vous, à l’horizontale.', 'Tenez deux secondes sans tourner le bassin, revenez et changez de côté.'],
    de: ['Arm und Bein diagonal im Vierfüsslerstand', 'Gehen Sie in den Vierfüsslerstand, Hände unter den Schultern, Knie unter der Hüfte, Rücken gerade.', 'Strecken Sie langsam einen Arm nach vorne und das gegenüberliegende Bein nach hinten, waagrecht.', 'Halten Sie zwei Sekunden, ohne das Becken zu drehen, kommen Sie zurück und wechseln Sie die Seite.'],
    it: ['Braccio e gamba opposti in quadrupedia', 'In quadrupedia, mani sotto le spalle, ginocchia sotto i fianchi, schiena piatta.', 'Distenda lentamente un braccio in avanti e la gamba opposta indietro, in orizzontale.', 'Mantenga due secondi senza ruotare il bacino, torni e cambi lato.'],
    en: ['Bird dog', 'Start on all fours, hands under your shoulders, knees under your hips, back flat.', 'Slowly reach one arm forwards and the opposite leg backwards until both are level.', 'Hold for two seconds without twisting your hips, return and switch sides.'],
  }, [BACK, STOP]),
  home('FWA_Superman', reps('beginner', 'pull', 'compound', ['lower back'], ['glutes', 'middle back']), {
    fr: ['Superman (extension du dos)', 'Allongé sur le ventre, bras tendus devant vous, front au-dessus du sol.', 'Soulevez doucement bras, poitrine et jambes de quelques centimètres en serrant les fessiers.', 'Tenez une à deux secondes, puis redescendez lentement.'],
    de: ['Superman (Rückenstrecker)', 'Legen Sie sich auf den Bauch, die Arme nach vorne gestreckt, die Stirn knapp über dem Boden.', 'Heben Sie Arme, Brust und Beine sanft einige Zentimeter an und spannen Sie das Gesäss an.', 'Halten Sie ein bis zwei Sekunden und senken Sie langsam ab.'],
    it: ['Superman (estensione della schiena)', 'Sdraiato a pancia in giù, braccia tese in avanti, fronte sollevata dal pavimento.', 'Sollevi dolcemente braccia, petto e gambe di qualche centimetro contraendo i glutei.', 'Mantenga uno o due secondi, poi scenda lentamente.'],
    en: ['Superman (back extension)', 'Lie on your front, arms stretched out in front, forehead just off the floor.', 'Gently lift your arms, chest and legs a few centimetres while squeezing your glutes.', 'Hold for one to two seconds, then lower slowly.'],
  }, [{
    fr: 'Petite amplitude : le regard reste vers le sol, la nuque longue.',
    de: 'Kleiner Bewegungsumfang: Der Blick bleibt zum Boden, der Nacken lang.',
    it: 'Ampiezza ridotta: lo sguardo resta verso il pavimento, la nuca lunga.',
    en: 'Small range of movement: keep looking at the floor with a long neck.',
  }, FLOOR, STOP]),
  home('FWA_Prone_Y_Raise', reps('beginner', 'pull', 'isolation', ['middle back'], ['traps', 'shoulders']), {
    fr: ['Élévations en Y allongé', 'Allongé sur le ventre, bras tendus au-dessus de la tête en forme de Y, pouces vers le plafond.', 'Rapprochez les omoplates et décollez les bras du sol de quelques centimètres.', 'Tenez une seconde, puis reposez lentement.'],
    de: ['Y-Heben in Bauchlage', 'Legen Sie sich auf den Bauch, die Arme über dem Kopf zu einem Y gestreckt, die Daumen zur Decke.', 'Ziehen Sie die Schulterblätter zusammen und heben Sie die Arme einige Zentimeter vom Boden ab.', 'Halten Sie eine Sekunde und legen Sie die Arme langsam ab.'],
    it: ['Sollevamenti a Y da proni', 'Sdraiato a pancia in giù, braccia tese sopra la testa a forma di Y, pollici verso il soffitto.', 'Avvicini le scapole e sollevi le braccia dal pavimento di qualche centimetro.', 'Mantenga un secondo, poi riappoggi lentamente.'],
    en: ['Lying Y raise', 'Lie on your front with your arms overhead in a Y shape, thumbs pointing to the ceiling.', 'Draw your shoulder blades together and lift your arms a few centimetres off the floor.', 'Hold for a second, then lower slowly.'],
  }, [BACK, FLOOR, STOP]),
  home('FWA_Mountain_Climber', hold('intermediate', ['abdominals'], ['shoulders', 'quadriceps'], 'cardio'), {
    fr: ['Grimpeur', 'En position de pompe, bras tendus, mains sous les épaules.', 'Ramenez un genou vers la poitrine, puis l’autre, en alternant à un rythme régulier.', 'Gardez les hanches basses et les épaules au-dessus des mains.'],
    de: ['Bergsteiger', 'Gehen Sie in die Liegestützposition, die Arme gestreckt, die Hände unter den Schultern.', 'Ziehen Sie abwechselnd ein Knie zur Brust und dann das andere, in gleichmässigem Rhythmus.', 'Halten Sie die Hüfte tief und die Schultern über den Händen.'],
    it: ['Scalatore', 'In posizione di piegamento, braccia tese, mani sotto le spalle.', 'Porti un ginocchio verso il petto, poi l’altro, alternando a ritmo regolare.', 'Tenga i fianchi bassi e le spalle sopra le mani.'],
    en: ['Mountain climber', 'Start in the press-up position, arms straight, hands under your shoulders.', 'Bring one knee towards your chest, then the other, alternating at a steady pace.', 'Keep your hips low and your shoulders above your hands.'],
  }, [WRISTS, BREATHE, STOP]),
  home('FWA_Jumping_Jack', hold('beginner', ['quadriceps'], ['calves', 'shoulders'], 'cardio'), {
    fr: ['Jumping jacks', 'Debout, pieds joints, bras le long du corps.', 'Sautez en écartant les pieds et en levant les bras au-dessus de la tête, puis revenez.', 'Version sans saut : écartez un pied à la fois sur le côté en levant les bras.'],
    de: ['Hampelmann', 'Stehen Sie mit geschlossenen Füssen, die Arme neben dem Körper.', 'Springen Sie in die Grätsche und heben Sie die Arme über den Kopf, dann zurück.', 'Ohne Springen: Setzen Sie abwechselnd einen Fuss zur Seite und heben Sie die Arme.'],
    it: ['Jumping jack', 'In piedi, piedi uniti, braccia lungo il corpo.', 'Salti divaricando i piedi e sollevando le braccia sopra la testa, poi torni.', 'Versione senza salto: porti un piede alla volta di lato sollevando le braccia.'],
    en: ['Jumping jacks', 'Stand with your feet together and arms by your sides.', 'Jump your feet apart while raising your arms overhead, then jump back.', 'No-jump version: step one foot out to the side at a time while raising your arms.'],
  }, [IMPACT, STOP]),
  home('FWA_Burpee', reps('expert', 'push', 'compound', ['quadriceps'], ['chest', 'shoulders', 'abdominals']), {
    fr: ['Burpee', 'Debout, accroupissez-vous et posez les mains au sol devant les pieds.', 'Lancez (ou reculez un à un) les pieds en arrière en position de pompe, puis ramenez-les près des mains.', 'Relevez-vous et terminez par un petit saut, bras au-dessus de la tête.'],
    de: ['Burpee', 'Gehen Sie aus dem Stand in die Hocke und setzen Sie die Hände vor den Füssen auf den Boden.', 'Springen Sie (oder gehen Sie einzeln) mit den Füssen nach hinten in die Liegestützposition und bringen Sie sie wieder zu den Händen.', 'Richten Sie sich auf und schliessen Sie mit einem kleinen Sprung ab, die Arme über dem Kopf.'],
    it: ['Burpee', 'Da in piedi, si accovacci e appoggi le mani a terra davanti ai piedi.', 'Porti i piedi indietro con un salto (o uno alla volta) in posizione di piegamento, poi li riporti vicino alle mani.', 'Si rialzi e termini con un piccolo salto, braccia sopra la testa.'],
    en: ['Burpee', 'From standing, squat down and place your hands on the floor in front of your feet.', 'Jump (or step back one at a time) your feet into the press-up position, then bring them back to your hands.', 'Stand up and finish with a small jump, arms overhead.'],
  }, [IMPACT, WRISTS, STOP]),
];

/* ───────────── Étirements après séance (shared/stretches.ts) ───────────── */
export const STRETCH_EXERCISES: readonly HouseExercise[] = [
  home('FWA_Quad_Stretch_Standing', stretch(['quadriceps']), {
    fr: ['Étirement de l’avant de la cuisse, debout', 'Debout, une main sur un mur ou une chaise, attrapez la cheville derrière vous.', 'Rapprochez doucement le talon de la fesse, genoux côte à côte, bassin légèrement basculé vers l’avant.', 'Tenez, puis changez de jambe.'],
    de: ['Dehnung der Oberschenkelvorderseite im Stehen', 'Halten Sie sich mit einer Hand an einer Wand oder einem Stuhl fest und fassen Sie den Knöchel hinter sich.', 'Ziehen Sie die Ferse sanft zum Gesäss, die Knie nebeneinander, das Becken leicht nach vorne gekippt.', 'Halten Sie die Dehnung und wechseln Sie dann das Bein.'],
    it: ['Allungamento della parte anteriore della coscia, in piedi', 'In piedi, una mano su una parete o una sedia, afferri la caviglia dietro di sé.', 'Avvicini dolcemente il tallone al gluteo, ginocchia vicine, bacino leggermente inclinato in avanti.', 'Mantenga, poi cambi gamba.'],
    en: ['Standing thigh stretch (front)', 'Standing with one hand on a wall or chair, take hold of your ankle behind you.', 'Gently draw your heel towards your bottom, knees side by side, pelvis tucked slightly under.', 'Hold, then change legs.'],
  }, [STRETCH, {
    fr: 'Si vous n’attrapez pas la cheville, utilisez une serviette autour du pied.',
    de: 'Wenn Sie den Knöchel nicht erreichen, legen Sie ein Handtuch um den Fuss.',
    it: 'Se non arriva alla caviglia, usi un asciugamano attorno al piede.',
    en: 'If you cannot reach your ankle, loop a towel around your foot.',
  }]),
  home('FWA_Hip_Flexor_Stretch', stretch(['quadriceps'], ['abdominals']), {
    fr: ['Étirement de l’avant de la hanche, en fente', 'Un genou au sol sur un coussin, l’autre pied devant, genou plié à 90°.', 'Serrez la fesse de la jambe arrière et avancez doucement le bassin, buste droit.', 'Tenez, puis changez de côté.'],
    de: ['Dehnung der Hüftbeuger im Ausfallschritt', 'Ein Knie auf einem Kissen am Boden, der andere Fuss vorne, das Knie 90° gebeugt.', 'Spannen Sie das Gesäss des hinteren Beins an und schieben Sie das Becken sanft nach vorne, der Oberkörper bleibt aufrecht.', 'Halten Sie die Dehnung und wechseln Sie dann die Seite.'],
    it: ['Allungamento della parte anteriore dell’anca, in affondo', 'Un ginocchio a terra su un cuscino, l’altro piede davanti, ginocchio piegato a 90°.', 'Contragga il gluteo della gamba posteriore e porti dolcemente in avanti il bacino, busto dritto.', 'Mantenga, poi cambi lato.'],
    en: ['Kneeling hip flexor stretch', 'Kneel on one knee on a cushion with the other foot in front, knee bent to 90°.', 'Squeeze the glute of your back leg and gently shift your hips forwards, upper body upright.', 'Hold, then change sides.'],
  }, [STRETCH, BACK]),
  home('FWA_Figure_Four_Stretch', stretch(['glutes'], ['abductors']), {
    fr: ['Étirement des fessiers en « 4 »', 'Sur le dos, genoux pliés, posez une cheville sur le genou opposé.', 'Attrapez l’arrière de la cuisse d’appui et ramenez-la doucement vers la poitrine.', 'Tenez, puis changez de côté. Assis sur une chaise, même position en penchant le buste en avant.'],
    de: ['Gesässdehnung in der «4»', 'Legen Sie sich mit gebeugten Knien auf den Rücken und legen Sie einen Knöchel auf das gegenüberliegende Knie.', 'Fassen Sie die Rückseite des Standbeins und ziehen Sie es sanft zur Brust.', 'Halten Sie die Dehnung und wechseln Sie dann die Seite. Auf einem Stuhl: gleiche Position, Oberkörper nach vorne neigen.'],
    it: ['Allungamento dei glutei a «4»', 'Sulla schiena, ginocchia piegate, appoggi una caviglia sul ginocchio opposto.', 'Afferri il retro della coscia d’appoggio e la porti dolcemente verso il petto.', 'Mantenga, poi cambi lato. Seduto su una sedia: stessa posizione inclinando il busto in avanti.'],
    en: ['Figure-four glute stretch', 'Lie on your back with knees bent and rest one ankle on the opposite knee.', 'Hold the back of the supporting thigh and gently draw it towards your chest.', 'Hold, then change sides. Seated on a chair: same position, leaning your upper body forwards.'],
  }, [STRETCH, FLOOR]),
  home('FWA_Butterfly_Stretch', stretch(['adductors']), {
    fr: ['Étirement en papillon (intérieur des cuisses)', 'Assis au sol, plantes des pieds l’une contre l’autre, genoux vers l’extérieur.', 'Tenez les chevilles, grandissez le dos et laissez les genoux descendre doucement.', 'Pour aller plus loin, penchez le buste en avant, dos droit.'],
    de: ['Schmetterlingsdehnung (Oberschenkelinnenseite)', 'Setzen Sie sich auf den Boden, die Fusssohlen aneinander, die Knie nach aussen.', 'Halten Sie die Knöchel, richten Sie den Rücken auf und lassen Sie die Knie sanft sinken.', 'Für mehr Dehnung neigen Sie den Oberkörper mit geradem Rücken nach vorne.'],
    it: ['Allungamento a farfalla (interno coscia)', 'Seduto a terra, piante dei piedi una contro l’altra, ginocchia verso l’esterno.', 'Tenga le caviglie, allunghi la schiena e lasci scendere dolcemente le ginocchia.', 'Per andare più a fondo, inclini il busto in avanti, schiena dritta.'],
    en: ['Butterfly stretch (inner thighs)', 'Sit on the floor with the soles of your feet together, knees out to the sides.', 'Hold your ankles, sit up tall and let your knees sink gently.', 'To go further, lean forwards from the hips with a straight back.'],
  }, [STRETCH, FLOOR]),
  home('FWA_Chest_Doorway_Stretch', stretch(['chest'], ['shoulders']), {
    fr: ['Étirement des pectoraux dans un encadrement de porte', 'Placez les avant-bras sur les montants d’une porte, coudes à hauteur des épaules.', 'Avancez d’un petit pas jusqu’à sentir l’étirement à l’avant de la poitrine.', 'Gardez les épaules basses et le ventre légèrement serré.'],
    de: ['Brustdehnung im Türrahmen', 'Legen Sie die Unterarme an den Türrahmen, die Ellbogen auf Schulterhöhe.', 'Machen Sie einen kleinen Schritt nach vorne, bis Sie die Dehnung vorne in der Brust spüren.', 'Halten Sie die Schultern tief und den Bauch leicht angespannt.'],
    it: ['Allungamento dei pettorali nel vano della porta', 'Appoggi gli avambracci agli stipiti di una porta, gomiti all’altezza delle spalle.', 'Faccia un piccolo passo avanti finché sente l’allungamento nella parte anteriore del petto.', 'Tenga le spalle basse e la pancia leggermente contratta.'],
    en: ['Doorway chest stretch', 'Place your forearms on either side of a door frame, elbows at shoulder height.', 'Take a small step forwards until you feel the stretch across the front of your chest.', 'Keep your shoulders down and your tummy lightly braced.'],
  }, [STRETCH, BACK]),
  home('FWA_Cross_Body_Shoulder_Stretch', stretch(['shoulders'], ['middle back']), {
    fr: ['Étirement de l’épaule, bras croisé', 'Debout ou assis, tendez un bras devant vous à hauteur d’épaule.', 'Avec l’autre main, ramenez-le doucement contre la poitrine, au-dessus du coude.', 'Épaule basse, tenez, puis changez de bras.'],
    de: ['Schulterdehnung mit gekreuztem Arm', 'Strecken Sie im Stehen oder Sitzen einen Arm auf Schulterhöhe nach vorne.', 'Ziehen Sie ihn mit der anderen Hand oberhalb des Ellbogens sanft an die Brust.', 'Die Schulter bleibt tief; halten Sie und wechseln Sie dann den Arm.'],
    it: ['Allungamento della spalla a braccio incrociato', 'In piedi o seduto, distenda un braccio davanti a sé all’altezza della spalla.', 'Con l’altra mano lo porti dolcemente contro il petto, sopra il gomito.', 'Spalla bassa, mantenga, poi cambi braccio.'],
    en: ['Cross-body shoulder stretch', 'Standing or seated, reach one arm out in front at shoulder height.', 'With your other hand, gently draw it across your chest, just above the elbow.', 'Keep your shoulder down, hold, then change arms.'],
  }, [STRETCH]),
  home('FWA_Overhead_Triceps_Stretch', stretch(['triceps'], ['lats']), {
    fr: ['Étirement du triceps, bras au-dessus de la tête', 'Levez un bras et pliez-le pour poser la main entre les omoplates.', 'Avec l’autre main, poussez doucement le coude vers l’arrière et vers la tête.', 'Tenez, puis changez de bras.'],
    de: ['Trizepsdehnung über dem Kopf', 'Heben Sie einen Arm und beugen Sie ihn, sodass die Hand zwischen den Schulterblättern liegt.', 'Drücken Sie den Ellbogen mit der anderen Hand sanft nach hinten und zum Kopf.', 'Halten Sie die Dehnung und wechseln Sie dann den Arm.'],
    it: ['Allungamento del tricipite, braccio sopra la testa', 'Sollevi un braccio e lo pieghi appoggiando la mano tra le scapole.', 'Con l’altra mano spinga dolcemente il gomito indietro e verso la testa.', 'Mantenga, poi cambi braccio.'],
    en: ['Overhead triceps stretch', 'Raise one arm and bend it so your hand rests between your shoulder blades.', 'With your other hand, gently push the elbow back and towards your head.', 'Hold, then change arms.'],
  }, [STRETCH]),
  home('FWA_Biceps_Wall_Stretch', stretch(['biceps'], ['forearms', 'chest']), {
    fr: ['Étirement du biceps contre un mur', 'De profil à un mur, posez la paume à plat dessus à hauteur d’épaule, bras tendu, doigts vers l’arrière.', 'Tournez lentement le buste dans la direction opposée jusqu’à sentir l’étirement dans le bras.', 'Tenez, puis changez de côté.'],
    de: ['Bizepsdehnung an der Wand', 'Stellen Sie sich seitlich zu einer Wand und legen Sie die Handfläche auf Schulterhöhe flach daran, Arm gestreckt, Finger nach hinten.', 'Drehen Sie den Oberkörper langsam in die Gegenrichtung, bis Sie die Dehnung im Arm spüren.', 'Halten Sie die Dehnung und wechseln Sie dann die Seite.'],
    it: ['Allungamento del bicipite al muro', 'Di profilo a una parete, appoggi il palmo all’altezza della spalla, braccio teso, dita all’indietro.', 'Ruoti lentamente il busto nella direzione opposta finché sente l’allungamento nel braccio.', 'Mantenga, poi cambi lato.'],
    en: ['Wall biceps stretch', 'Stand side-on to a wall and place your palm flat on it at shoulder height, arm straight, fingers pointing back.', 'Slowly turn your upper body away until you feel the stretch along your arm.', 'Hold, then change sides.'],
  }, [STRETCH]),
  home('FWA_Child_Pose', stretch(['lats'], ['lower back', 'middle back']), {
    fr: ['Posture de l’enfant', 'À genoux, asseyez-vous sur les talons, genoux un peu écartés.', 'Penchez le buste en avant et allongez les bras devant vous, front vers le sol ou sur un coussin.', 'Respirez lentement dans le dos et laissez-le s’arrondir doucement.'],
    de: ['Kindhaltung', 'Setzen Sie sich kniend auf die Fersen, die Knie etwas geöffnet.', 'Neigen Sie den Oberkörper nach vorne und strecken Sie die Arme vor sich aus, die Stirn zum Boden oder auf ein Kissen.', 'Atmen Sie langsam in den Rücken und lassen Sie ihn sanft rund werden.'],
    it: ['Posizione del bambino', 'In ginocchio, si sieda sui talloni, ginocchia un po’ aperte.', 'Inclini il busto in avanti e allunghi le braccia davanti a sé, fronte verso il pavimento o su un cuscino.', 'Respiri lentamente nella schiena e la lasci arrotondare dolcemente.'],
    en: ['Child’s pose', 'Kneel and sit back on your heels, knees slightly apart.', 'Fold forwards and stretch your arms out in front, forehead towards the floor or on a cushion.', 'Breathe slowly into your back and let it round gently.'],
  }, [STRETCH, {
    fr: 'Genoux sensibles : un coussin sous les genoux ou entre les fesses et les talons.',
    de: 'Empfindliche Knie: ein Kissen unter die Knie oder zwischen Gesäss und Fersen.',
    it: 'Ginocchia sensibili: un cuscino sotto le ginocchia o tra glutei e talloni.',
    en: 'Sensitive knees: put a cushion under your knees or between your bottom and heels.',
  }]),
  home('FWA_Cobra_Stretch', stretch(['abdominals']), {
    fr: ['Étirement du ventre en cobra', 'Allongé sur le ventre, mains au sol sous les épaules, coudes près du corps.', 'Poussez doucement dans les avant-bras ou les mains pour relever la poitrine, bassin au sol.', 'Montez seulement tant que le bas du dos reste confortable.'],
    de: ['Bauchdehnung in der Kobra', 'Legen Sie sich auf den Bauch, die Hände unter den Schultern am Boden, die Ellbogen nah am Körper.', 'Drücken Sie sich sanft über Unterarme oder Hände hoch, um die Brust zu heben; das Becken bleibt am Boden.', 'Gehen Sie nur so weit hoch, wie es sich im unteren Rücken angenehm anfühlt.'],
    it: ['Allungamento dell’addome in cobra', 'Sdraiato a pancia in giù, mani a terra sotto le spalle, gomiti vicini al corpo.', 'Spinga dolcemente sugli avambracci o sulle mani per sollevare il petto, bacino a terra.', 'Salga solo finché la zona lombare resta comoda.'],
    en: ['Cobra stretch (abdomen)', 'Lie on your front with your hands under your shoulders and elbows close to your body.', 'Gently press through your forearms or hands to lift your chest, keeping your hips on the floor.', 'Only come up as far as your lower back stays comfortable.'],
  }, [STRETCH, FLOOR]),
  home('FWA_Neck_Side_Stretch', stretch(['neck'], ['traps']), {
    fr: ['Étirement latéral du cou', 'Assis ou debout, épaules relâchées, regard droit devant.', 'Inclinez lentement l’oreille vers l’épaule, sans lever l’épaule.', 'Tenez, revenez au centre et changez de côté.'],
    de: ['Seitliche Nackendehnung', 'Sitzen oder stehen Sie mit lockeren Schultern und schauen Sie geradeaus.', 'Neigen Sie das Ohr langsam zur Schulter, ohne die Schulter anzuheben.', 'Halten Sie, kommen Sie zur Mitte zurück und wechseln Sie die Seite.'],
    it: ['Allungamento laterale del collo', 'Seduto o in piedi, spalle rilassate, sguardo in avanti.', 'Inclini lentamente l’orecchio verso la spalla, senza sollevare la spalla.', 'Mantenga, torni al centro e cambi lato.'],
    en: ['Side neck stretch', 'Sitting or standing, shoulders relaxed, look straight ahead.', 'Slowly tilt your ear towards your shoulder without lifting the shoulder.', 'Hold, come back to the centre and change sides.'],
  }, [STRETCH, {
    fr: 'Aucun mouvement brusque ni rotation forcée de la tête.',
    de: 'Keine ruckartigen Bewegungen und keine erzwungene Drehung des Kopfes.',
    it: 'Nessun movimento brusco né rotazione forzata della testa.',
    en: 'No sudden movements or forced turning of the head.',
  }]),
];
