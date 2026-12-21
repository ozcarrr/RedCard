// Bilingual (EN/ES) text templates for bios, scouting notes and manager bios.
// The Spanish is written as natural football-scout Spanish, not a literal
// translation of the English. All text is plain (no HTML/markdown).

import type { Rng } from './prng.ts';
import type { Country } from './names.ts';
import { cap, eurShortEn, eurShortEs } from './text-utils.ts';

export type Role = 'GK' | 'CB' | 'FB' | 'DM' | 'CM' | 'AM' | 'W' | 'ST';
export type Attr = 'pace' | 'shooting' | 'passing' | 'dribbling' | 'defending' | 'physical';

export const ROLE_TEXT: Record<Role, { en: string; en_pl: string; es: string; es_pl: string }> = {
  GK: { en: 'goalkeeper', en_pl: 'goalkeepers', es: 'portero', es_pl: 'porteros' },
  CB: { en: 'centre-back', en_pl: 'centre-backs', es: 'central', es_pl: 'centrales' },
  FB: { en: 'full-back', en_pl: 'full-backs', es: 'lateral', es_pl: 'laterales' },
  DM: { en: 'holding midfielder', en_pl: 'holding midfielders', es: 'pivote', es_pl: 'pivotes' },
  CM: { en: 'central midfielder', en_pl: 'central midfielders', es: 'centrocampista', es_pl: 'centrocampistas' },
  AM: { en: 'attacking midfielder', en_pl: 'attacking midfielders', es: 'mediapunta', es_pl: 'mediapuntas' },
  W: { en: 'winger', en_pl: 'wingers', es: 'extremo', es_pl: 'extremos' },
  ST: { en: 'centre-forward', en_pl: 'centre-forwards', es: 'delantero centro', es_pl: 'delanteros centro' },
};

/** Spanish article for a club's short name ("la Real Sociedad", "el Sevilla"). */
const FEMININE_CLUBS = new Set(['Real Sociedad']);
export function el(club: string): string {
  return (FEMININE_CLUBS.has(club) ? 'la ' : 'el ') + club;
}
export function al(club: string): string {
  return (FEMININE_CLUBS.has(club) ? 'a la ' : 'al ') + club;
}
export function del(club: string): string {
  return (FEMININE_CLUBS.has(club) ? 'de la ' : 'del ') + club;
}

type Pair = { en: string; es: string };

/** English indefinite article: "an attacking midfielder", "an 18-year-old". */
function aWord(word: string): string {
  return (/^[aeiou]/i.test(word) ? 'an ' : 'a ') + word;
}
function aAge(age: number): string {
  return (age === 8 || age === 11 || age === 18 || (age >= 80 && age <= 89) ? 'an ' : 'a ') + `${age}-year-old`;
}

const STRENGTHS: Record<Attr, Pair[]> = {
  pace: [
    {
      en: 'His acceleration over the first ten metres is genuinely elite, and he loves running in behind.',
      es: 'Tiene una arrancada de élite en los primeros metros y le encanta atacar la espalda de la defensa.',
    },
    {
      en: 'Few players in the league can live with him in a straight sprint.',
      es: 'Pocos jugadores de la liga pueden seguirle el ritmo en carrera.',
    },
  ],
  shooting: [
    {
      en: 'He strikes the ball cleanly with both feet and is a constant threat from the edge of the box.',
      es: 'Golpea con limpieza con las dos piernas y es una amenaza constante desde la frontal.',
    },
    {
      en: 'A natural finisher, he needs very few chances to score.',
      es: 'Es un definidor nato: necesita muy pocas ocasiones para marcar.',
    },
  ],
  passing: [
    {
      en: "He sees passes others don't and rarely gives the ball away.",
      es: 'Ve pases que otros no ven y casi nunca pierde el balón.',
    },
    {
      en: 'His range of passing lets his side switch play with a single touch.',
      es: 'Su abanico de pase permite a su equipo cambiar el juego de un solo toque.',
    },
  ],
  dribbling: [
    {
      en: 'Comfortable in tight spaces, he likes to run at defenders and draw fouls.',
      es: 'Se maneja bien en espacios reducidos, encara con descaro y provoca muchas faltas.',
    },
    {
      en: 'His close control and sharp changes of direction make him very hard to dispossess.',
      es: 'Su conducción pegada al pie y sus cambios de ritmo hacen que sea muy difícil quitarle el balón.',
    },
  ],
  defending: [
    {
      en: 'He reads the game well, times his tackles and is strong in the air.',
      es: 'Lee bien el juego, mide sus entradas y es fuerte por alto.',
    },
    {
      en: 'Disciplined and vocal, he keeps the back line organised.',
      es: 'Disciplinado y con mucha voz, mantiene ordenada la línea defensiva.',
    },
  ],
  physical: [
    {
      en: 'Physically robust, he wins most of his duels and copes well with a congested fixture list.',
      es: 'Es muy potente físicamente: gana la mayoría de duelos y aguanta bien los calendarios exigentes.',
    },
    {
      en: 'His stamina is remarkable; he covers every blade of grass from the first minute to the last.',
      es: 'Tiene un fondo físico notable y no deja de correr del primer al último minuto.',
    },
  ],
};

const GK_STRENGTHS: Pair[] = [
  {
    en: 'A commanding presence in the box, he is quick off his line and comfortable with the ball at his feet.',
    es: 'Transmite seguridad en el área, sale rápido de la portería y juega bien con los pies.',
  },
  {
    en: 'His reflexes in one-on-one situations have already saved his side plenty of points.',
    es: 'Sus reflejos en los mano a mano ya le han dado muchos puntos a su equipo.',
  },
  {
    en: 'Calm under pressure, he organises the defence and rarely spills a cross.',
    es: 'Mantiene la calma bajo presión, dirige bien a su defensa y rara vez se le escapa un centro.',
  },
];

const WEAKNESSES: Pair[] = [
  {
    en: 'The main question mark is his consistency over a full season.',
    es: 'La gran duda es su regularidad a lo largo de toda una temporada.',
  },
  {
    en: 'He still needs to improve on his weaker foot.',
    es: 'Todavía tiene que mejorar con la pierna mala.',
  },
  {
    en: 'Injuries have slowed his progress, but he is now fully fit.',
    es: 'Las lesiones han frenado su progresión, aunque ya está totalmente recuperado.',
  },
  {
    en: 'He can switch off at set pieces, something opponents have started to notice.',
    es: 'A veces se desconecta en las jugadas a balón parado, y los rivales ya lo han detectado.',
  },
];

export type BioInput = {
  name: string;
  age: number;
  birth_year: number;
  role: Role;
  country: Country;
  club: string; // short name
  home_grown: boolean;
  overall: number;
  club_strength: number;
  top_attr: Attr;
};

function joinPhrase(rng: Rng, birthYear: number): Pair {
  const y = rng.int(Math.min(2026, Math.max(2019, birthYear + 17)), 2026);
  return rng.pick<Pair>([
    { en: `in the summer of ${y}`, es: `en el verano de ${y}` },
    { en: `in the January window of ${y}`, es: `en el mercado de invierno de ${y}` },
    { en: `on a free transfer in ${y}`, es: `con la carta de libertad en ${y}` },
    { en: 'after an impressive loan spell', es: 'tras una cesión muy provechosa' },
    { en: 'from a second-division side', es: 'procedente de un club de segunda división' },
  ]);
}

export function strengthSentence(rng: Rng, role: Role, top: Attr): Pair {
  return role === 'GK' ? rng.pick(GK_STRENGTHS) : rng.pick(STRENGTHS[top]);
}
export function weaknessSentence(rng: Rng): Pair {
  return rng.pick(WEAKNESSES);
}

export function playerBio(rng: Rng, p: BioInput): Pair {
  const r = ROLE_TEXT[p.role];
  const c = p.country;
  const intros: (() => Pair)[] = [
    () => {
      const j = joinPhrase(rng, p.birth_year);
      return {
        en: `${p.name} is ${aAge(p.age)} ${c.adj_en} ${r.en} who joined ${p.club} ${j.en}.`,
        es: `${p.name} es un ${r.es} ${c.adj_es} de ${p.age} años que llegó ${al(p.club)} ${j.es}.`,
      };
    },
    () => ({
      en: `Born in ${c.en} in ${p.birth_year}, ${p.name} plays as ${aWord(r.en)} for ${p.club}.`,
      es: `Nacido en ${c.es} en ${p.birth_year}, ${p.name} juega de ${r.es} en ${el(p.club)}.`,
    }),
    () => {
      const j = joinPhrase(rng, p.birth_year);
      return {
        en: `${p.club} signed ${p.name}, ${aAge(p.age)} ${r.en} from ${c.en}, ${j.en}.`,
        es: `${cap(el(p.club))} fichó a ${p.name}, ${r.es} ${c.adj_es} de ${p.age} años, ${j.es}.`,
      };
    },
  ];
  if (p.home_grown && p.age <= 27) {
    const debut = Math.min(p.age, rng.int(17, 19));
    intros.push(() => ({
      en: `A product of the ${p.club} academy, ${p.name} made his first-team debut at ${debut} and has not looked back since.`,
      es: `Formado en la cantera ${del(p.club)}, ${p.name} debutó con el primer equipo con ${debut} años y desde entonces no ha dejado de crecer.`,
    }));
  }
  const intro = rng.pick(intros)();
  const strength = strengthSentence(rng, p.role, p.top_attr);

  const closers: Pair[] = [];
  if (p.age <= 21) {
    closers.push(
      {
        en: `Scouts see him as one of the most promising young ${r.en_pl} around.`,
        es: `Los ojeadores lo consideran uno de los ${r.es_pl} jóvenes con más proyección del momento.`,
      },
      {
        en: 'If he keeps developing at this rate, a big move looks only a matter of time.',
        es: 'Si sigue progresando a este ritmo, un gran traspaso parece cuestión de tiempo.',
      },
    );
  } else if (p.age <= 29) {
    closers.push(
      {
        en: 'He is in the best form of his career and rarely drops below a seven out of ten.',
        es: 'Atraviesa el mejor momento de su carrera y rara vez baja del notable.',
      },
      {
        en: 'A reliable starter, he is the kind of player managers trust in big games.',
        es: 'Es un fijo en el once, de esos jugadores en los que los entrenadores confían para los partidos grandes.',
      },
    );
  } else {
    closers.push({
      en: 'His experience makes him a valuable voice in the dressing room.',
      es: 'Su experiencia lo convierte en una voz muy respetada en el vestuario.',
    });
    if (p.role !== 'GK') {
      closers.push({
        en: 'He has lost a yard of pace, but his reading of the game more than makes up for it.',
        es: 'Ha perdido algo de velocidad, pero su lectura del juego lo compensa con creces.',
      });
    }
  }
  if (p.overall < p.club_strength - 4) closers.push(...WEAKNESSES);

  const parts: Pair[] = [intro, strength];
  if (rng.chance(0.75)) parts.push(rng.pick(closers));
  return { en: parts.map((x) => x.en).join(' '), es: parts.map((x) => x.es).join(' ') };
}

// ---------------------------------------------------------------- scouting notes

export type NoteInput = {
  name: string;
  role: Role;
  club: string; // short name of player's club
  opponent: string; // short name of another club
  value: number;
  strength: Pair;
  weakness: Pair;
};

export function scoutingNote(rng: Rng, n: NoteInput, locale: 'en' | 'es'): { title: string; body: string } {
  const r = ROLE_TEXT[n.role];
  const priceEn = eurShortEn(n.value);
  const priceEs = eurShortEs(n.value);
  const score = rng.int(5, 9);
  const en = [
    () => ({
      title: `Watch list: ${n.name}`,
      body: `Watched him against ${n.opponent}. ${n.strength.en} Worth a move if the price drops below ${priceEn}.`,
    }),
    () => ({
      title: `${n.name} — match notes`,
      body: `${n.strength.en} I gave him ${score}/10 for the game. Keep monitoring.`,
    }),
    () => ({
      title: `Transfer target: ${n.name}`,
      body: `First choice for the ${r.en} spot. I value him at around ${priceEn}; ${n.club} will probably ask for more.`,
    }),
    () => ({
      title: `Doubts about ${n.name}`,
      body: `Looked off the pace in the last few games. ${n.weakness.en} Not convinced yet.`,
    }),
    () => ({
      title: `Captain pick: ${n.name}`,
      body: `Kind fixtures coming up. Captain him for the next two matchdays.`,
    }),
    () => ({
      title: `Bargain alert: ${n.name}`,
      body: `Undervalued right now. ${n.strength.en} Buy before the price goes up.`,
    }),
  ];
  const es = [
    () => ({
      title: `En seguimiento: ${n.name}`,
      body: `Lo vi contra ${el(n.opponent)}. ${n.strength.es} Merece la pena si el precio baja de ${priceEs}.`,
    }),
    () => ({
      title: `${n.name}: notas del partido`,
      body: `${n.strength.es} Le pongo un ${score} sobre 10. Hay que seguirlo de cerca.`,
    }),
    () => ({
      title: `Objetivo de fichaje: ${n.name}`,
      body: `Primera opción para el puesto de ${r.es}. Lo valoro en unos ${priceEs}; ${el(n.club)} seguramente pedirá más.`,
    }),
    () => ({
      title: `Dudas con ${n.name}`,
      body: `Lo vi falto de ritmo en los últimos partidos. ${n.weakness.es} De momento no me convence.`,
    }),
    () => ({
      title: `Capitán: ${n.name}`,
      body: `Tiene un calendario muy favorable. Capitán para las dos próximas jornadas.`,
    }),
    () => ({
      title: `Chollo: ${n.name}`,
      body: `Ahora mismo está infravalorado. ${n.strength.es} Hay que ficharlo antes de que suba de precio.`,
    }),
  ];
  return rng.pick(locale === 'en' ? en : es)();
}

// ---------------------------------------------------------------- managers

export const MANAGER_BIOS: Record<'en' | 'es', readonly string[]> = {
  en: [
    'Fantasy football obsessive since school. Plays a high press and never sells the captain.',
    'Season-ticket holder, spreadsheet enthusiast and proud owner of far too many scarves.',
    'Believes every title is won in January. Always hunting for bargains on the transfer market.',
    'Sunday-league midfielder turned armchair tactician. 4-4-2 forever.',
    "Data nerd. If it can't be measured, it probably doesn't belong in my squad.",
    'Here for the banter, staying for the leaderboard.',
    'Three-time winner of the office league. Still not over the one that got away.',
  ],
  es: [
    'Fantasy desde el colegio. Presión alta y el capitán no se vende.',
    'Abono de temporada desde siempre y demasiadas hojas de cálculo.',
    'Las ligas se ganan en el mercado de invierno. Siempre a la caza de chollos.',
    'De jugar al fútbol sala los domingos a dirigir desde el sofá. El 4-4-2 nunca muere.',
    'Si no se puede medir con datos, no entra en mi plantilla.',
    'Vengo por las risas y me quedo por la clasificación.',
    'Ya he ganado tres veces la liga de la oficina y voy a por la cuarta.',
  ],
};

export const SQUAD_NAMES: Record<'en' | 'es', readonly string[]> = {
  en: [
    'Gegenpress FC', 'Route One United', 'Sunday League Legends', 'Park the Bus XI', 'Late Winners Athletic',
    'Expected Goals Rovers', 'False Nine Wanderers', 'Back Post Albion',
  ],
  es: [
    'Rayo Tiquitaca', 'Deportivo Contragolpe', 'Unión Pelotazo', 'Real Catenaccio', 'CD Falso Nueve',
    'Atlético Remontada', 'Sporting Rondo', 'Racing del Larguero',
  ],
};
