/**
 * Reset the marketplace before the public launch.
 *
 *   - Backs up every collection to backups/reset-<date>/<collection>.json (Extended JSON).
 *   - Deletes all bookings, listings, experiences, services, reviews, messages,
 *     notifications, promo codes, support tickets and transportation records.
 *   - Keeps every user account (favorites are emptied: they point to deleted offers)
 *     and the platform settings.
 *   - Publishes a small showcase: 3 listings, 2 experiences, 2 services and one promo
 *     code, all owned by the account given with --owner-email, so any booking request
 *     or message about them reaches that account.
 *
 * Usage (from the moxbnb-back folder, with MONGODB_URI in .env):
 *   npm run reset:showcase -- --owner-email you@example.com             # dry run: shows what would change
 *   npm run reset:showcase -- --owner-email you@example.com --confirm   # backs up, deletes, creates
 *
 * Restore a backup:  npm run reset:showcase -- --restore backups/reset-<date>
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import {
  Booking, Experience, Listing, Message, Notification, PromoCode, Review, Service,
  SupportTicket, Transportation, User,
} from '../src/models';

const { EJSON } = mongoose.mongo.BSON;

const KEEP = new Set(['users', 'platformsettings']);
const WIPE: mongoose.Model<any>[] = [Booking, Experience, Listing, Message, Notification, PromoCode, Review, Service, SupportTicket, Transportation];

const photo = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1200&q=80`;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function backup(db: mongoose.mongo.Db): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(__dirname, '..', 'backups', `reset-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const { name } of await db.listCollections().toArray()) {
    const docs = await db.collection(name).find({}).toArray();
    fs.writeFileSync(path.join(dir, `${name}.json`), EJSON.stringify(docs, undefined, 0, { relaxed: false }));
    console.log(`   saved ${name}: ${docs.length}`);
  }
  return dir;
}

async function restore(db: mongoose.mongo.Db, dir: string) {
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const name = file.replace(/\.json$/, '');
    if (KEEP.has(name)) { console.log(`   skip ${name} (never deleted by this script)`); continue; }
    const docs = EJSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'), { relaxed: false }) as any[];
    await db.collection(name).deleteMany({});
    if (docs.length) await db.collection(name).insertMany(docs);
    console.log(`   restored ${name}: ${docs.length}`);
  }
}

function showcase(ownerId: mongoose.Types.ObjectId) {
  const now = new Date();
  const promoEnd = new Date('2027-01-31T23:59:59+01:00');
  const listings = [
    {
      title: 'Villa avec piscine privée à Hammamet Nord',
      description:
        "Villa spacieuse à 5 minutes à pied de la plage, au calme dans un quartier résidentiel de Hammamet Nord. " +
        "Quatre chambres climatisées, un grand salon ouvert sur la terrasse, une cuisine entièrement équipée et une piscine privée entourée d'un jardin. " +
        "Idéale pour les familles et les groupes d'amis. Commerces, restaurants et médina de Hammamet à 10 minutes en voiture.",
      type: 'VILLA', category: 'entire_home', price: 450, currency: 'TND', pricingType: 'NIGHTLY',
      address: 'Avenue Moncef Bey, Hammamet Nord', city: 'Hammamet', country: 'Tunisia',
      latitude: 36.4263, longitude: 10.5904,
      images: [photo('photo-1613490493576-7fde63acd811'), photo('photo-1600596542815-ffad4c1539a9'), photo('photo-1613977257363-707ba9348227'), photo('photo-1600210492486-724fe5c67fb0')],
      amenities: ['Piscine privée', 'Wi-Fi', 'Climatisation', 'Parking gratuit', 'Cuisine équipée', 'Jardin', 'Barbecue', 'Lave-linge'],
      bedrooms: 4, bathrooms: 3, maxGuests: 8, size: 220,
      rules: ['Pas de fêtes ni d\'événements', 'Non-fumeur à l\'intérieur', 'Arrivée à partir de 15h, départ avant 11h'],
      targetAudience: 'FAMILIES', status: 'PUBLISHED', isFeatured: true,
      promotionPercent: 15, promotionStartDate: now, promotionEndDate: promoEnd, promotionStatus: 'ACTIVE',
    },
    {
      title: 'Appartement lumineux avec terrasse à Sidi Bou Saïd',
      description:
        "Appartement de deux chambres au cœur du village bleu et blanc, à deux pas du café des Délices et de la vue sur le golfe de Tunis. " +
        "Séjour lumineux, cuisine équipée, terrasse privée pour le petit-déjeuner. " +
        "Gare TGM de Sidi Bou Saïd à 8 minutes à pied : Carthage, La Marsa et le centre de Tunis sont faciles d'accès.",
      type: 'APARTMENT', category: 'entire_home', price: 220, currency: 'TND', pricingType: 'NIGHTLY',
      address: 'Rue Habib Thameur, Sidi Bou Saïd', city: 'Sidi Bou Saïd', country: 'Tunisia',
      latitude: 36.8702, longitude: 10.3413,
      images: [photo('photo-1502005229762-cf1b2da7c5d6'), photo('photo-1493809842364-78817add7ffb'), photo('photo-1505693416388-ac5ce068fe85'), photo('photo-1484154218962-a197022b5858')],
      amenities: ['Wi-Fi', 'Climatisation', 'Terrasse', 'Cuisine équipée', 'Lave-linge', 'Télévision'],
      bedrooms: 2, bathrooms: 1, maxGuests: 4, size: 85,
      rules: ['Non-fumeur', 'Animaux non admis', 'Calme après 22h'],
      targetAudience: 'GENERAL', status: 'PUBLISHED', isFeatured: true,
    },
    {
      title: "Chambre meublée pour étudiant près de l'université El Manar",
      description:
        "Chambre individuelle meublée dans un appartement partagé entre trois étudiants, à 10 minutes à pied du campus universitaire El Manar. " +
        "Bureau, armoire, lit, Wi-Fi fibre. Cuisine, salon et salle de bain partagés, ménage des parties communes chaque semaine. " +
        "Métro et bus à proximité. Location au mois, charges comprises.",
      type: 'PRIVATE_ROOM_STUDENTS', category: 'student_housing', price: 35, monthlyPrice: 450, currency: 'TND', pricingType: 'BOTH',
      address: 'Rue Abou Kacem Chebbi, El Manar 2', city: 'Tunis', country: 'Tunisia',
      latitude: 36.8381, longitude: 10.1530,
      images: [photo('photo-1522771739844-6a9f6d5f14af'), photo('photo-1502672260266-1c1ef2d93688'), photo('photo-1515378791036-0648a3ef77b2')],
      amenities: ['Wi-Fi', 'Bureau', 'Cuisine partagée', 'Lave-linge', 'Charges comprises'],
      bedrooms: 1, bathrooms: 1, maxGuests: 1, size: 14,
      rules: ['Non-fumeur', 'Calme après 22h', 'Pas de fêtes'],
      targetAudience: 'STUDENTS', status: 'PUBLISHED', isFeatured: false,
    },
  ].map((l) => ({ ...l, hostId: ownerId }));

  const experiences = [
    {
      title: 'Baptême de plongée à Tabarka',
      description:
        "Découvrez les fonds marins de Tabarka, parmi les plus beaux de la Méditerranée : roches, mérous et forêts de corail rouge. " +
        "Après un briefing au club, sortie en bateau vers un site abrité, puis plongée accompagnée d'un moniteur diplômé, à 6 mètres de profondeur maximum. " +
        "Aucune expérience nécessaire.",
      category: 'water-sports', price: 150, currency: 'TND', duration: 180, maxGuests: 6,
      location: 'Port de plaisance de Tabarka', address: 'Port de plaisance, Tabarka', city: 'Tabarka', country: 'Tunisia',
      latitude: 36.9566, longitude: 8.7583,
      images: [photo('photo-1544551763-46a013bb70d5'), photo('photo-1682687982501-1e58ab814714')],
      includes: ['Équipement complet (combinaison, masque, bouteille)', 'Moniteur diplômé', 'Sortie en bateau', 'Boissons fraîches'],
      requirements: ['Âge minimum : 12 ans', 'Savoir nager', 'Aucune contre-indication médicale'],
      difficulty: 'BEGINNER', status: 'PUBLISHED', isFeatured: true,
    },
    {
      title: "Cours de cuisine tunisienne chez l'habitant à Djerba",
      description:
        "Une matinée avec une cuisinière djerbienne : visite du marché aux poissons de Houmt Souk pour choisir les produits, " +
        "puis préparation à la maison d'un couscous au poisson, de bricks à l'œuf et d'une salade méchouia. " +
        "On termine autour de la table pour partager le repas, avec un thé à la menthe.",
      category: 'gastronomy', price: 90, currency: 'TND', duration: 240, maxGuests: 8,
      location: 'Marché de Houmt Souk', address: 'Houmt Souk, Djerba', city: 'Djerba', country: 'Tunisia',
      latitude: 33.8762, longitude: 10.8575,
      images: [photo('photo-1556910103-1c02745aae4d'), photo('photo-1543353071-873f17a7a088')],
      includes: ['Visite du marché avec la cuisinière', 'Tous les ingrédients', 'Repas partagé et thé à la menthe', 'Recettes à emporter'],
      requirements: ['Signaler toute allergie alimentaire à la réservation'],
      difficulty: 'BEGINNER', status: 'PUBLISHED', isFeatured: true,
      promotionPercent: 10, promotionStartDate: now, promotionEndDate: promoEnd, promotionStatus: 'ACTIVE',
    },
  ].map((e) => ({ ...e, providerId: ownerId }));

  const services = [
    {
      title: 'Chef à domicile : dîner tunisien pour votre séjour',
      description:
        "Un chef vient cuisiner dans votre logement un dîner tunisien de trois plats : entrées variées, plat (couscous, ojja ou poisson grillé) et dessert. " +
        "Courses, préparation, service et nettoyage de la cuisine compris. Menu adapté à vos goûts et à vos allergies. Prix pour un repas jusqu'à 6 personnes.",
      category: 'cooking', price: 380, currency: 'TND', duration: 240,
      location: 'À domicile', address: 'Grand Tunis (Tunis, La Marsa, Gammarth, Sidi Bou Saïd)', city: 'Tunis', country: 'Tunisia',
      latitude: 36.8065, longitude: 10.1815,
      images: [photo('photo-1577219491135-ce391730fb2c'), photo('photo-1414235077428-338989a2e8c0'), photo('photo-1555939594-58d7cb561ad1')],
      status: 'PUBLISHED', isFeatured: true,
    },
    {
      title: 'Massage relaxant à domicile à Sousse',
      description:
        "Massage relaxant aux huiles essentielles réalisé dans votre logement par une masseuse diplômée. " +
        "Table de massage, serviettes et huiles fournies. Séance d'une heure, idéale après une journée de plage ou de visites. " +
        "Sousse, Port El Kantaoui et Hammam Sousse.",
      category: 'wellness', price: 120, currency: 'TND', duration: 60,
      location: 'À domicile', address: 'Sousse, Port El Kantaoui, Hammam Sousse', city: 'Sousse', country: 'Tunisia',
      latitude: 35.8256, longitude: 10.6411,
      images: [photo('photo-1544161515-4ab6ce6db874'), photo('photo-1600334089648-b0d9d3028eb2')],
      status: 'PUBLISHED', isFeatured: false,
    },
  ].map((s) => ({ ...s, providerId: ownerId }));

  const promo = {
    code: 'LANCEMENT10',
    description: '10 % de réduction sur votre réservation pendant le lancement de MoxBNB.',
    percent: 10, startsAt: now, endsAt: promoEnd, maxRedemptions: 100, status: 'ACTIVE', createdBy: ownerId,
  };
  return { listings, experiences, services, promo };
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set (.env)');
  await mongoose.connect(uri);
  const db = mongoose.connection.db!;
  console.log(`Database: ${db.databaseName}`);

  const restoreDir = arg('--restore');
  if (restoreDir) {
    console.log(`Restoring from ${restoreDir}`);
    await restore(db, path.resolve(restoreDir));
    return;
  }

  const confirm = process.argv.includes('--confirm');
  const email = arg('--owner-email')?.toLowerCase().trim();
  if (!email) throw new Error('Give the account that owns the showcase offers: --owner-email you@example.com');
  const owner = await User.findOne({ email });
  if (!owner) throw new Error(`No user with email ${email}`);
  console.log(`Showcase owner: ${owner.firstName} ${owner.lastName} <${owner.email}> (${owner.role})`);

  console.log('\nCollections now:');
  const wipeNames = new Set(WIPE.map((m) => m.collection.collectionName));
  for (const { name } of await db.listCollections().toArray()) {
    const n = await db.collection(name).countDocuments();
    const action = KEEP.has(name) ? 'keep' : wipeNames.has(name) ? 'DELETE' : 'untouched (not a MoxBNB model)';
    console.log(`   ${name.padEnd(22)} ${String(n).padStart(6)}  ${action}`);
  }
  const withFavs = await User.countDocuments({ 'favorites.0': { $exists: true } });
  const plan = showcase(owner._id as mongoose.Types.ObjectId);
  console.log(`\nUsers kept: ${await User.countDocuments()} (favorites emptied for ${withFavs})`);
  console.log(`Showcase to create: ${plan.listings.length} listings, ${plan.experiences.length} experiences, ${plan.services.length} services, promo code ${plan.promo.code}`);

  if (!confirm) {
    console.log('\nDry run: nothing was changed. Add --confirm to back up, delete and create.');
    return;
  }

  console.log('\n1/4 Backup');
  const dir = await backup(db);
  console.log(`   -> ${dir}`);

  console.log('2/4 Delete');
  for (const model of WIPE) {
    const r = await model.deleteMany({});
    console.log(`   ${model.collection.collectionName}: ${r.deletedCount} deleted`);
  }

  console.log('3/4 Users');
  const u = await User.updateMany({ 'favorites.0': { $exists: true } }, { $set: { favorites: [] } });
  console.log(`   favorites emptied: ${u.modifiedCount}`);

  console.log('4/4 Showcase');
  for (const l of await Listing.insertMany(plan.listings)) console.log(`   listing    ${l._id} ${l.title}`);
  for (const e of await Experience.insertMany(plan.experiences)) console.log(`   experience ${e._id} ${e.title}`);
  for (const s of await Service.insertMany(plan.services)) console.log(`   service    ${s._id} ${s.title}`);
  const p = await PromoCode.create(plan.promo);
  console.log(`   promo code ${p.code} (${p.percent} %, until ${p.endsAt.toISOString().slice(0, 10)})`);
  console.log(`\nDone. Backup kept in ${dir}`);
}

main()
  .catch((err) => { console.error(`\nERROR: ${err.message}`); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
