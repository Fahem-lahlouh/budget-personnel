import { normalizeMerchantLabel } from './merchantNormalizer'
import type { Category } from '@/models/types'

/**
 * Devine la catégorie d'une dépense d'après le nom du commerce, quand l'app
 * n'a encore rien appris pour ce libellé.
 *
 * Purement local : une table de mots-clés d'enseignes et de types de commerces
 * courants en France. Le résultat est soit une catégorie existante de
 * l'utilisateur, soit une catégorie à créer — que l'écran d'import propose
 * d'ajouter d'un geste.
 */

export interface CategoryIdea {
  /** Nom de catégorie proposé, tel qu'il apparaîtra dans les Réglages. */
  name: string
  /** Icône de `design-system/Icon` pour une catégorie à créer. */
  icon: string
}

interface Family extends CategoryIdea {
  /** Autres noms sous lesquels l'utilisateur a pu créer cette catégorie. */
  aliases?: string[]
  /** Mots-clés en majuscules sans accents, comparés mot à mot au libellé. */
  keywords: string[]
}

const FAMILIES: Family[] = [
  {
    name: 'Restaurants',
    icon: 'restaurant',
    aliases: ['Restaurant', 'Resto', 'Restauration'],
    keywords: [
      'RESTAURANT', 'RESTO', 'BRASSERIE', 'BISTRO', 'BISTROT', 'PIZZA', 'PIZZERIA', 'SUSHI',
      'KEBAB', 'TACOS', 'BURGER', 'MCDONALD', 'MCDONALDS', 'MC DO', 'MCDO', 'BURGER KING', 'KFC',
      'QUICK', 'SUBWAY', 'STARBUCKS', 'CAFE', 'SNACK', 'TRAITEUR', 'CREPERIE', 'UBER EATS',
      'DELIVEROO', 'JUST EAT', 'FIVE GUYS', 'POPEYES', 'BUFFALO GRILL', 'HIPPOPOTAMUS',
    ],
  },
  {
    name: 'Courses',
    icon: 'cart',
    aliases: ['Supermarché', 'Épicerie'],
    keywords: [
      'AUCHAN', 'CARREFOUR', 'LIDL', 'LECLERC', 'INTERMARCHE', 'ALDI', 'MONOPRIX', 'FRANPRIX',
      'GRAND FRAIS', 'PICARD', 'CASINO', 'SUPER U', 'HYPER U', 'MARCHE U', 'NETTO', 'CORA',
      'SPAR', 'COLRUYT', 'LEADER PRICE', 'BIOCOOP', 'NATURALIA', 'G20', 'PROXI', 'HMARKET',
      'H MARKET', 'MARKET', 'SUPERMARCHE', 'HYPERMARCHE', 'EPICERIE', 'PRIMEUR', 'BOUCHERIE',
      'HALAL', 'MARCHE', 'ZEEMAN',
    ],
  },
  {
    name: 'Alimentation',
    icon: 'food',
    aliases: ['Boulangerie'],
    keywords: ['BOULANGERIE', 'PATISSERIE', 'MARIE BLACHERE', 'ANGE', 'BOULANGER PAUL', 'FOURNIL'],
  },
  {
    name: 'Maison',
    icon: 'home',
    aliases: ['Bazar', 'Bricolage', 'Décoration'],
    keywords: [
      'ACTION', 'GIFI', 'STOKOMANI', 'CENTRAKOR', 'MAXI BAZAR', 'B&M', 'HEMA', 'IKEA',
      'LEROY MERLIN', 'CASTORAMA', 'BRICOMARCHE', 'BRICO', 'MR BRICOLAGE', 'BUT', 'CONFORAMA',
      'MAISONS DU MONDE', 'NOZ', 'LA FOIR FOUILLE', 'TRAFIC',
    ],
  },
  {
    name: 'Dons',
    icon: 'gift',
    aliases: ['Don', 'Dons et charité', 'Charité', 'Associations'],
    keywords: [
      'MOSQUEE', 'EGLISE', 'PAROISSE', 'SYNAGOGUE', 'ASSOCIATION', 'DON', 'DONS', 'CROIX ROUGE',
      'RESTOS DU COEUR', 'SECOURS', 'UNICEF', 'EMMAUS', 'ZAKAT', 'SADAQA', 'TELETHON',
    ],
  },
  {
    name: 'Transport',
    icon: 'transport',
    keywords: [
      'SNCF', 'RATP', 'NAVIGO', 'TRANSILIEN', 'OUIGO', 'TGV', 'UBER', 'BOLT', 'HEETCH', 'G7',
      'TAXI', 'BLABLACAR', 'FLIXBUS', 'TISSEO', 'TCL', 'VELIB', 'LIME',
    ],
  },
  {
    name: 'Véhicule',
    icon: 'car',
    aliases: ['Voiture', 'Carburant', 'Essence'],
    keywords: [
      'TOTAL', 'TOTALENERGIES', 'ESSO', 'BP', 'SHELL', 'AVIA', 'STATION', 'CARBURANT', 'ESSENCE',
      'PEAGE', 'SANEF', 'VINCI AUTOROUTES', 'APRR', 'PARKING', 'INDIGO', 'NORAUTO', 'FEU VERT',
      'MIDAS', 'SPEEDY', 'POINT S', 'LAVAGE',
    ],
  },
  {
    name: 'Santé',
    icon: 'health',
    aliases: ['Pharmacie', 'Médical'],
    keywords: [
      'PHARMACIE', 'PHARMA', 'MEDECIN', 'DOCTEUR', 'DR', 'DENTISTE', 'HOPITAL', 'CLINIQUE',
      'LABORATOIRE', 'LABO', 'OPTICIEN', 'OPTIQUE', 'DOCTOLIB', 'KINE', 'AFFLELOU', 'KRYS',
    ],
  },
  {
    name: 'Vêtements',
    icon: 'clothes',
    aliases: ['Habillement', 'Mode'],
    keywords: [
      'ZARA', 'H&M', 'HM', 'KIABI', 'PRIMARK', 'UNIQLO', 'JULES', 'CELIO', 'BERSHKA',
      'PULL BEAR', 'STRADIVARIUS', 'MANGO', 'VINTED', 'SHEIN', 'FOOT LOCKER', 'COURIR', 'NIKE',
      'ADIDAS', 'JD SPORTS', 'SNIPES', 'LA HALLE', 'GEMO', 'CHAUSSURES', 'BIZZBEE',
    ],
  },
  {
    name: 'Loisirs',
    icon: 'sport',
    aliases: ['Sport', 'Sorties'],
    keywords: [
      'DECATHLON', 'BASIC FIT', 'BASICFIT', 'FITNESS', 'CINEMA', 'UGC', 'PATHE', 'GAUMONT', 'CGR',
      'FNAC', 'CULTURA', 'STEAM', 'PLAYSTATION', 'NINTENDO', 'BOWLING', 'PISCINE', 'MUSEE',
      'TICKETMASTER', 'PARC',
    ],
  },
  {
    name: 'Abonnements',
    icon: 'repeat',
    keywords: [
      'NETFLIX', 'SPOTIFY', 'DEEZER', 'DISNEY', 'CANAL', 'APPLE COM', 'ICLOUD', 'PRIME VIDEO',
      'AMAZON PRIME', 'YOUTUBE', 'CHATGPT', 'OPENAI', 'ANTHROPIC', 'CLAUDE AI', 'DAZN', 'MOLOTOV',
    ],
  },
  {
    name: 'Télécommunications',
    icon: 'signal',
    aliases: ['Téléphone', 'Internet', 'Télécom'],
    keywords: ['ORANGE', 'SFR', 'BOUYGUES', 'FREE MOBILE', 'FREE', 'SOSH', 'RED BY SFR', 'B YOU'],
  },
  {
    name: 'Logement',
    icon: 'home',
    aliases: ['Énergie', 'Factures'],
    keywords: ['EDF', 'ENGIE', 'TOTALENERGIES ELECTRICITE', 'VEOLIA', 'SUEZ', 'LOYER', 'SYNDIC'],
  },
  {
    name: 'Équipements',
    icon: 'device',
    aliases: ['High-tech', 'Électronique'],
    keywords: ['APPLE STORE', 'BOULANGER', 'DARTY', 'LDLC', 'CDISCOUNT', 'SAMSUNG'],
  },
  {
    name: 'Beauté',
    icon: 'sparkle',
    aliases: ['Coiffeur', 'Soins'],
    keywords: ['COIFFEUR', 'COIFFURE', 'BARBIER', 'BARBER', 'SEPHORA', 'NOCIBE', 'MARIONNAUD', 'YVES ROCHER'],
  },
  {
    name: 'Vacances',
    icon: 'plane',
    aliases: ['Voyages'],
    keywords: [
      'AIRBNB', 'BOOKING', 'HOTEL', 'IBIS', 'AIR FRANCE', 'EASYJET', 'RYANAIR', 'TRANSAVIA',
      'VUELING', 'EXPEDIA', 'CAMPING',
    ],
  },
]

function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/s\b/g, '')
}

/** Tous les mots-clés, les plus longs d'abord : « UBER EATS » passe avant « UBER ». */
const KEYWORDS = FAMILIES.flatMap((family) => family.keywords.map((keyword) => ({ keyword, family }))).sort(
  (a, b) => b.keyword.length - a.keyword.length,
)

/** Famille de commerce reconnue dans un libellé, `null` si rien n'évoque rien. */
export function guessCategoryIdea(label: string): CategoryIdea | null {
  const normalized = ` ${normalizeMerchantLabel(label).replace(/[^A-Z0-9&]+/g, ' ')} `
  for (const { keyword, family } of KEYWORDS) {
    if (normalized.includes(` ${keyword} `)) return { name: family.name, icon: family.icon }
  }
  return null
}

export interface CategoryGuess {
  /** Catégorie existante de l'utilisateur qui correspond, s'il y en a une. */
  categoryId: string | null
  /** Sinon, catégorie à proposer de créer. */
  newCategory: CategoryIdea | null
}

/**
 * Rapproche la famille devinée des catégories de l'utilisateur, par nom ou
 * par synonyme (« Restaurant » comme « Restaurants »). Sans correspondance,
 * propose de créer la catégorie.
 */
export function guessCategory(label: string, categories: Pick<Category, 'id' | 'name'>[]): CategoryGuess {
  const idea = guessCategoryIdea(label)
  if (!idea) return { categoryId: null, newCategory: null }

  const family = FAMILIES.find((item) => item.name === idea.name)!
  const accepted = new Set([family.name, ...(family.aliases ?? [])].map(normalizeName))
  const existing = categories.find((category) => accepted.has(normalizeName(category.name)))
  return existing ? { categoryId: existing.id, newCategory: null } : { categoryId: null, newCategory: idea }
}
