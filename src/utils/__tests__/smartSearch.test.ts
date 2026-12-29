import { matchesPlace, normalizeText, parseQuery, scoreOffer } from '../smartSearch';

const villa = {
  title: 'Villa avec piscine privée à Hammamet Nord', city: 'Hammamet', type: 'VILLA', category: 'entire_home',
  description: 'Villa spacieuse à 5 minutes de la plage.', address: 'Avenue Moncef Bey, Hammamet Nord',
  amenities: ['Piscine privée', 'Wi-Fi', 'Climatisation', 'Parking gratuit'],
};
const flat = {
  title: 'Appartement lumineux avec terrasse à Sidi Bou Saïd', city: 'Sidi Bou Saïd', type: 'APARTMENT', category: 'entire_home',
  description: 'Deux chambres au cœur du village, terrasse privée.', amenities: ['Wi-Fi', 'Terrasse', 'Climatisation'],
};
const dive = {
  title: 'Baptême de plongée à Tabarka', city: 'Tabarka', category: 'water-sports',
  description: 'Les fonds marins de Tabarka.', includes: ['Équipement complet', 'Sortie en bateau'],
};
const massage = { title: 'Massage relaxant à domicile à Sousse', city: 'Sousse', category: 'wellness', description: 'Séance d\'une heure.' };
const djerbaHouse = { title: 'Maison traditionnelle', city: 'Djerba', type: 'HOUSE', category: 'entire_home', description: 'Houch avec patio.' };

const hit = (kind: any, offer: any, q: string) => {
  const terms = parseQuery(q);
  const r = scoreOffer(kind, offer, terms);
  return r.matchedTerms === terms.length && r.score > 0;
};

describe('normalizeText', () => {
  it('ignores case and accents', () => expect(normalizeText('Plongée À Sidi Bou Saïd')).toBe('plongee a sidi bou said'));
  it('normalises Arabic letters and tashkeel', () => expect(normalizeText('جَرْبَة إقامة')).toBe('جربه اقامه'));
});

describe('scoreOffer', () => {
  it('finds a word in the amenities (piscine)', () => {
    expect(hit('listing', villa, 'piscine')).toBe(true);
    expect(hit('listing', flat, 'piscine')).toBe(false);
  });
  it('says why it matched', () => {
    const r = scoreOffer('listing', villa, parseQuery('piscine'));
    expect(r.matches).toEqual(expect.arrayContaining([{ field: 'amenities', text: 'Piscine privée' }]));
  });
  it('understands synonyms in English and Arabic', () => {
    expect(hit('listing', villa, 'pool')).toBe(true);
    expect(hit('listing', villa, 'مسبح')).toBe(true);
    expect(hit('experience', dive, 'diving')).toBe(true);
    expect(hit('experience', dive, 'غوص')).toBe(true);
  });
  it('ignores accents and plurals in the query', () => {
    expect(hit('experience', dive, 'plongee')).toBe(true);
    expect(hit('listing', villa, 'PISCINES')).toBe(true);
  });
  it('finds a category through its words', () => {
    expect(hit('service', massage, 'bien-être')).toBe(true);
    expect(hit('service', massage, 'spa')).toBe(true);
  });
  it('needs every word of the query', () => {
    expect(hit('listing', villa, 'villa piscine hammamet')).toBe(true);
    expect(hit('listing', villa, 'villa piscine djerba')).toBe(false);
  });
  it('knows other spellings of places', () => {
    expect(hit('listing', djerbaHouse, 'jerba')).toBe(true);
    expect(hit('listing', djerbaHouse, 'جربة')).toBe(true);
    expect(hit('listing', flat, 'sidi bou said')).toBe(true);
  });
  it('does not match inside other words', () => {
    // "spa" must not match "spacieuse", "hammam" not "Hammamet", "mer" not "merveilleux".
    expect(hit('listing', villa, 'spa')).toBe(false);
    expect(hit('listing', villa, 'hammam')).toBe(false);
    expect(hit('listing', { ...flat, description: 'Un séjour merveilleux.' }, 'mer')).toBe(false);
    // Diving is a sea activity: "mer" finds it through its category.
    expect(hit('experience', dive, 'mer')).toBe(true);
  });
  it('matches the start of a word only while typing', () => {
    expect(scoreOffer('listing', villa, parseQuery('pisc')).score).toBe(0);
    expect(scoreOffer('listing', villa, parseQuery('pisc'), true).score).toBeGreaterThan(0);
  });
  it('ranks a title match above a description match', () => {
    const terms = parseQuery('plage');
    const inDescription = scoreOffer('listing', villa, terms).score;
    const inTitle = scoreOffer('listing', { ...flat, title: 'Studio sur la plage' }, terms).score;
    expect(inTitle).toBeGreaterThan(inDescription);
  });
});

describe('matchesPlace', () => {
  it('filters by city with any spelling', () => {
    expect(matchesPlace(djerbaHouse, 'Jerba')).toBe(true);
    expect(matchesPlace(villa, 'الحمامات')).toBe(true);
    expect(matchesPlace(villa, 'Sousse')).toBe(false);
  });
});
