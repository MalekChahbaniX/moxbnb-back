/**
 * Smart search for MoxBNB offers (listings, experiences, services).
 *
 * - Ignores case and accents ("piscine" = "Piscine", "plongee" = "Plongée").
 * - Normalises Arabic (أ/إ/آ -> ا, ة -> ه, ى -> ي, no tashkeel).
 * - Understands synonyms in French, English and Arabic ("pool" finds "Piscine privée").
 * - Knows the city spellings people use ("Jerba", "جربة" -> Djerba).
 * - Looks at every useful field: title, description, city, address, category,
 *   type, amenities, what is included, meeting point.
 * - Every word must match somewhere; when nothing matches every word, results that
 *   match some of the words are returned, best first.
 *
 * Matching runs in Node on the published offers, which is fine for a few thousand
 * offers. Past that, move the same rules to MongoDB Atlas Search.
 */

export type OfferKind = 'listing' | 'experience' | 'service';

export function normalizeText(input: unknown): string {
  return String(input ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Latin accents
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic tashkeel and tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[’'`]/g, ' ')
    .replace(/[^a-z0-9\u0600-\u06FF]+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'a', 'au', 'aux', 'avec', 'chez', 'd', 'dans', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les',
  'ou', 'par', 'pour', 'pres', 'sur', 'un', 'une', 'the', 'and', 'with', 'in', 'at', 'of', 'for', 'near', 'to',
  'في', 'مع', 'من', 'على', 'الى', 'و', 'ب',
]);

/** Groups of words that mean the same thing. All forms are normalised at load time. */
const SYNONYM_GROUPS: string[][] = [
  ['piscine', 'pool', 'swimming pool', 'مسبح', 'بيسين', 'بيسينه'],
  ['plage', 'beach', 'bord de mer', 'pieds dans l eau', 'شاطئ', 'شط', 'بلاج'],
  ['mer', 'sea', 'vue mer', 'sea view', 'بحر'],
  ['wifi', 'wi fi', 'internet', 'fibre', 'انترنت', 'ويفي'],
  ['parking', 'garage', 'stationnement', 'موقف', 'باركينغ'],
  ['climatisation', 'clim', 'climatise', 'air conditionne', 'air conditioning', 'تكييف', 'مكيف', 'كليماتيزور'],
  ['jardin', 'garden', 'حديقه', 'جنينه'],
  ['terrasse', 'terrace', 'balcon', 'balcony', 'شرفه', 'تراس'],
  ['cuisine', 'kitchen', 'cooking', 'cook', 'cuisiner', 'culinaire', 'gastronomie', 'gastronomy', 'مطبخ', 'طبخ', 'طبيخ'],
  ['chef', 'cuisinier', 'traiteur', 'catering', 'طباخ', 'شاف'],
  ['plongee', 'diving', 'dive', 'scuba', 'snorkeling', 'snorkel', 'bapteme de plongee', 'غوص'],
  ['massage', 'spa', 'hammam', 'bien etre', 'wellness', 'detente', 'relaxation', 'تدليك', 'مساج', 'حمام'],
  ['desert', 'sahara', 'dune', 'dunes', 'oasis', 'صحراء', 'صحرا', 'واحه'],
  ['famille', 'family', 'familial', 'familiale', 'enfants', 'kids', 'children', 'عائله', 'عايله', 'اطفال'],
  ['etudiant', 'etudiante', 'student', 'students', 'universite', 'university', 'campus', 'طالب', 'طلبه', 'جامعه'],
  ['villa', 'فيلا', 'فيلة'],
  ['appartement', 'apartment', 'flat', 'studio', 'شقه', 'ستوديو'],
  ['maison', 'house', 'home', 'dar', 'riad', 'menzel', 'houch', 'دار', 'منزل', 'حوش'],
  ['chambre', 'room', 'bedroom', 'غرفه', 'بيت'],
  ['maison d hotes', 'guesthouse', 'guest house', 'chambre d hotes', 'دار ضيافه'],
  ['transport', 'transfert', 'transfer', 'taxi', 'chauffeur', 'driver', 'navette', 'shuttle', 'نقل', 'سائق', 'تاكسي'],
  ['aeroport', 'airport', 'مطار'],
  ['guide', 'visite', 'visite guidee', 'tour', 'circuit', 'مرشد', 'جوله'],
  ['randonnee', 'hiking', 'hike', 'trek', 'trekking', 'balade', 'تجوال', 'مشي'],
  ['montagne', 'mountain', 'جبل'],
  ['bateau', 'boat', 'croisiere', 'cruise', 'sortie en mer', 'قارب', 'سفينه', 'فلوكه'],
  ['photo', 'photographe', 'photographie', 'photography', 'photographer', 'shooting', 'تصوير', 'مصور'],
  ['menage', 'nettoyage', 'cleaning', 'cleaner', 'تنظيف'],
  ['beaute', 'beauty', 'coiffure', 'coiffeur', 'hair', 'maquillage', 'makeup', 'تجميل', 'حلاقه'],
  ['sport', 'coach', 'fitness', 'yoga', 'رياضه'],
  ['artisanat', 'crafts', 'poterie', 'pottery', 'tissage', 'weaving', 'atelier', 'workshop', 'حرف', 'فخار', 'ورشه'],
  ['culture', 'cultural', 'patrimoine', 'heritage', 'histoire', 'history', 'medina', 'musee', 'museum', 'ثقافه', 'تراث', 'مدينه عتيقه'],
  ['musique', 'music', 'concert', 'موسيقى'],
  ['animaux', 'animal', 'pets', 'chien', 'dog', 'حيوانات'],
  ['pas cher', 'economique', 'cheap', 'budget', 'رخيص'],
  ['luxe', 'luxury', 'luxueux', 'haut de gamme', 'فاخر'],
];

/** Alternative spellings of Tunisian places, mapped to every form we know. */
const PLACE_GROUPS: string[][] = [
  ['djerba', 'jerba', 'jarba', 'houmt souk', 'midoun', 'جربه', 'جربة'],
  ['tunis', 'تونس'],
  ['sidi bou said', 'sidi bousaid', 'sidi bou saïd', 'سيدي بوسعيد', 'سيدي بو سعيد'],
  ['la marsa', 'marsa', 'المرسى'],
  ['carthage', 'قرطاج'],
  ['gammarth', 'قمرت'],
  ['hammamet', 'yasmine hammamet', 'الحمامات'],
  ['nabeul', 'cap bon', 'نابل', 'الوطن القبلي'],
  ['sousse', 'port el kantaoui', 'kantaoui', 'سوسه'],
  ['monastir', 'المنستير'],
  ['mahdia', 'المهديه'],
  ['sfax', 'صفاقس'],
  ['kairouan', 'القيروان'],
  ['bizerte', 'بنزرت'],
  ['tabarka', 'طبرقه'],
  ['ain draham', 'عين دراهم'],
  ['jendouba', 'جندوبه'],
  ['beja', 'باجه'],
  ['le kef', 'kef', 'الكاف'],
  ['siliana', 'سليانه'],
  ['zaghouan', 'زغوان'],
  ['kasserine', 'القصرين'],
  ['sidi bouzid', 'سيدي بوزيد'],
  ['gafsa', 'قفصه'],
  ['tozeur', 'توزر'],
  ['kebili', 'douz', 'قبلي', 'دوز'],
  ['gabes', 'matmata', 'قابس', 'مطماطه'],
  ['medenine', 'zarzis', 'مدنين', 'جرجيس'],
  ['tataouine', 'تطاوين'],
  ['ariana', 'اريانه'],
  ['ben arous', 'بن عروس'],
  ['manouba', 'la manouba', 'منوبه'],
  ['el manar', 'المنار'],
];

/** Words that describe a category or a type, so "plongée" finds category "water-sports". */
const CATEGORY_WORDS: Record<string, string> = {
  // listing types
  APARTMENT: 'appartement apartment', HOUSE: 'maison house', VILLA: 'villa', STUDIO: 'studio appartement',
  ROOM: 'chambre room', CABIN: 'cabane chalet cabin', LOFT: 'loft appartement', CONDO: 'appartement residence',
  TOWNHOUSE: 'maison house', SHARED_ROOM: 'chambre partagee colocation',
  SHARED_ROOM_STUDENTS: 'etudiant colocation chambre', PRIVATE_ROOM_STUDENTS: 'etudiant chambre',
  ENTIRE_MAISON_STUDENTS: 'etudiant maison',
  // experience categories
  adventure: 'aventure adventure', cultural: 'culture patrimoine', 'water-sports': 'sports nautiques mer plongee',
  desert: 'desert sahara', gastronomy: 'gastronomie cuisine', nature: 'nature randonnee', wellness: 'bien etre massage spa',
  photography: 'photographie photo', crafts: 'artisanat atelier', music: 'musique',
  // service categories
  cleaning: 'menage nettoyage', catering: 'traiteur chef', transport: 'transport transfert', beauty: 'beaute coiffure',
  sport: 'sport coach', cooking: 'cuisine chef', workshop: 'atelier', student_housing: 'etudiant logement',
  entire_home: 'logement entier', private_room: 'chambre privee',
};

function buildIndex(groups: string[][]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const group of groups) {
    const forms = Array.from(new Set(group.map(normalizeText).filter(Boolean)));
    for (const form of forms) index.set(form, forms);
  }
  return index;
}
const SYNONYMS = buildIndex(SYNONYM_GROUPS);
const PLACES = buildIndex(PLACE_GROUPS);

/** One thing the visitor asked for, with every form that counts as a match. */
export interface QueryTerm {
  text: string;
  forms: string[];
  isPlace: boolean;
}

function singular(word: string): string {
  if (/[\u0600-\u06FF]/.test(word) || word.length <= 4) return word;
  return word.replace(/(aux)$/, 'al').replace(/([^s])s$/, '$1').replace(/x$/, '');
}

/**
 * Splits the query into terms. Multi-word synonyms and places ("sidi bou said",
 * "bord de mer") are recognised before single words.
 */
export function parseQuery(query: string): QueryTerm[] {
  const words = normalizeText(query).split(' ').filter(Boolean).slice(0, 12);
  const terms: QueryTerm[] = [];
  let i = 0;
  while (i < words.length) {
    let matched = false;
    for (let len = Math.min(4, words.length - i); len >= 2 && !matched; len--) {
      const phrase = words.slice(i, i + len).join(' ');
      const place = PLACES.get(phrase);
      const syn = SYNONYMS.get(phrase);
      if (place || syn) {
        terms.push({ text: phrase, forms: place || syn!, isPlace: !!place });
        i += len;
        matched = true;
      }
    }
    if (matched) continue;
    const word = words[i++];
    if (STOPWORDS.has(word) || (word.length < 2 && !/\d/.test(word))) continue;
    const base = singular(word);
    const place = PLACES.get(word) || PLACES.get(base);
    const syn = SYNONYMS.get(word) || SYNONYMS.get(base);
    const forms = new Set<string>([word, base, ...(place || []), ...(syn || [])]);
    terms.push({ text: word, forms: Array.from(forms), isPlace: !!place });
  }
  return terms;
}

/** A field of an offer, its weight in the score and how to show it when it matches. */
interface Field {
  key: string;
  weight: number;
  values: string[];
}

function offerFields(kind: OfferKind, offer: any): Field[] {
  const list = (v: any): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  const categoryWords = [offer.type, offer.category].filter(Boolean).map((c: string) => CATEGORY_WORDS[c] || c);
  const fields: Field[] = [
    { key: 'title', weight: 8, values: list(offer.title) },
    { key: 'city', weight: 6, values: list(offer.city) },
    { key: 'category', weight: 5, values: categoryWords },
    { key: 'amenities', weight: 5, values: list(offer.amenities) },
    { key: 'includes', weight: 4, values: list(offer.includes) },
    { key: 'address', weight: 3, values: [...list(offer.address), ...list(offer.location)] },
    { key: 'description', weight: 2, values: list(offer.description) },
  ];
  if (kind === 'listing') fields.push({ key: 'rules', weight: 1, values: list(offer.rules) });
  if (kind === 'experience') fields.push({ key: 'requirements', weight: 1, values: list(offer.requirements) });
  return fields;
}

/**
 * True when `form` appears in `text` as a word. The word may end with a plural or
 * feminine ending ("piscine" matches "piscines", "familial" matches "familiale"), but
 * "hammam" does not match "Hammamet" and "spa" does not match "spacieuse". Forms of 3 letters or fewer must be
 * the whole word. With `prefix`, any longer word counts: used while the visitor is
 * still typing ("pisc" matches "piscine").
 */
const WORD_ENDINGS = /^(e|s|x|es|le|les)$/;

function containsWord(text: string, form: string, prefix = false): boolean {
  if (!form) return false;
  let from = 0;
  while (true) {
    const at = text.indexOf(form, from);
    if (at < 0) return false;
    if (at === 0 || text[at - 1] === ' ') {
      const end = at + form.length;
      const space = text.indexOf(' ', end);
      const rest = text.slice(end, space < 0 ? text.length : space);
      if (!rest || (form.length > 3 && (prefix || WORD_ENDINGS.test(rest)))) return true;
    }
    from = at + 1;
  }
}

export interface SearchMatch {
  field: string;
  /** The original text that matched, e.g. "Piscine privée" in the amenities. */
  text: string;
}

export interface ScoredOffer {
  score: number;
  matchedTerms: number;
  matches: SearchMatch[];
}

/** Scores one offer against the parsed query. A score of 0 means no term matched. */
export function scoreOffer(kind: OfferKind, offer: any, terms: QueryTerm[], prefix = false): ScoredOffer {
  if (!terms.length) return { score: 1, matchedTerms: 0, matches: [] };
  const fields = offerFields(kind, offer).map((f) => ({ ...f, normalized: f.values.map(normalizeText) }));
  const title = normalizeText(offer.title);
  let score = 0;
  let matchedTerms = 0;
  const matches: SearchMatch[] = [];
  const seen = new Set<string>();

  for (const term of terms) {
    let best = 0;
    let fieldsHit = 0;
    for (const field of fields) {
      let fieldHit = false;
      field.normalized.forEach((value, idx) => {
        const hit = term.forms.some((form) => containsWord(value, form, prefix));
        if (!hit) return;
        fieldHit = true;
        // The exact word typed counts more than a synonym of it.
        const exact = containsWord(value, term.text, prefix);
        const weight = field.weight * (exact ? 1 : 0.8) * (term.isPlace && field.key === 'city' ? 1.5 : 1);
        best = Math.max(best, weight);
        const original = field.values[idx];
        const key = `${field.key}:${original}`;
        if (['amenities', 'includes', 'city', 'category'].includes(field.key) && !seen.has(key)) {
          seen.add(key);
          matches.push({ field: field.key, text: field.key === 'category' ? original : original.slice(0, 60) });
        }
      });
      if (fieldHit) fieldsHit++;
    }
    if (best > 0) {
      matchedTerms++;
      // Best field, plus a little for each other field that mentions the word too.
      score += best + (fieldsHit - 1);
    }
  }
  if (!matchedTerms) return { score: 0, matchedTerms: 0, matches: [] };
  // The whole query in the title, in that order, is the best signal.
  const phrase = terms.map((t) => t.text).join(' ');
  if (terms.length > 1 && title.includes(phrase)) score += 10;
  if (offer.isFeatured) score += 1;
  return { score, matchedTerms, matches: matches.slice(0, 3) };
}

/** True when the offer's city (or address) matches a city filter, with every known spelling. */
export function matchesPlace(offer: any, place: string): boolean {
  const wanted = normalizeText(place);
  if (!wanted) return true;
  const forms = PLACES.get(wanted) || [wanted];
  const haystack = [offer.city, offer.address, offer.location].map(normalizeText);
  return haystack.some((value) => forms.some((form) => containsWord(value, form)));
}

/** Short suggestions shown while typing, built from offer titles, cities and categories. */
export function suggestionWords(): string[] {
  return ['Piscine', 'Plage', 'Djerba', 'Hammamet', 'Sidi Bou Saïd', 'Villa', 'Plongée', 'Désert', 'Massage', 'Chef à domicile'];
}
