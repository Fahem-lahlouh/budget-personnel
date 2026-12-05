import type {
  Category,
  Expense,
  Merchant,
  MonthBudget,
  RecurringExpense,
} from '@/models/types'
import { daysInMonth, makeMonthKey } from '@/models/types'

/**
 * Jeu de données initial, repris à l'identique du classeur Excel d'origine puis
 * de l'application Swift : mêmes catégories, mêmes enseignes, mêmes récurrentes
 * avec leurs montants et jours du mois.
 *
 * Les identifiants sont **stables et lisibles** (`cat-logement`) plutôt
 * qu'aléatoires : une sauvegarde JSON reste compréhensible à l'œil nu, et deux
 * installations neuves produisent les mêmes clés.
 */

export const SEED_CATEGORIES: Category[] = [
  { id: 'cat-logement', name: 'Logement', icon: 'home', sortOrder: 0 },
  { id: 'cat-vehicule', name: 'Véhicule', icon: 'car', sortOrder: 1 },
  { id: 'cat-telecom', name: 'Télécommunications', icon: 'signal', sortOrder: 2 },
  { id: 'cat-abonnements', name: 'Abonnements', icon: 'repeat', sortOrder: 3 },
  { id: 'cat-equipements', name: 'Équipements', icon: 'device', sortOrder: 4 },
  { id: 'cat-courses', name: 'Courses', icon: 'cart', sortOrder: 5 },
  { id: 'cat-alimentation', name: 'Alimentation', icon: 'food', sortOrder: 6 },
  { id: 'cat-restaurants', name: 'Restaurants', icon: 'restaurant', sortOrder: 7 },
  { id: 'cat-loisirs', name: 'Loisirs', icon: 'sport', sortOrder: 8 },
  { id: 'cat-vetements', name: 'Vêtements', icon: 'clothes', sortOrder: 9 },
  { id: 'cat-sante', name: 'Santé', icon: 'health', sortOrder: 10 },
  { id: 'cat-transport', name: 'Transport', icon: 'transport', sortOrder: 11 },
  { id: 'cat-cadeaux', name: 'Cadeaux', icon: 'gift', sortOrder: 12 },
  { id: 'cat-vacances', name: 'Vacances', icon: 'plane', sortOrder: 13 },
  { id: 'cat-autres', name: 'Autres', icon: 'dots', sortOrder: 14 },
]

export const SEED_MERCHANTS: Merchant[] = [
  'Hmarket',
  'Carrefour',
  'Auchan',
  'Lidl',
  'E.Leclerc',
  'Intermarché',
  'Aldi',
  'Monoprix',
  'Franprix',
  'Grand Frais',
  'Picard',
  'Autre',
].map((name, index) => ({
  id: `mer-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  name,
  sortOrder: index,
}))

/**
 * Récurrentes de démonstration — **fictives**. L'app est publique : n'importe
 * qui peut l'ouvrir et voir ce jeu, il ne doit rien contenir de personnel.
 */
export const SEED_RECURRING: RecurringExpense[] = [
  ['Loyer', 'cat-logement', 850, 5, ''],
  ['Prêt personnel', 'cat-autres', 150, 5, 'Mensualité de crédit'],
  ['Assurance auto', 'cat-vehicule', 55, 8, ''],
  ['Assurance habitation', 'cat-logement', 15, 8, ''],
  ['Forfait mobile', 'cat-telecom', 12.99, 10, ''],
  ['Box internet', 'cat-telecom', 29.99, 10, ''],
  ['Smartphone', 'cat-equipements', 30, 12, 'Mensualité'],
  ['Salle de sport', 'cat-loisirs', 29.99, 15, 'Abonnement'],
  ['Musique en streaming', 'cat-abonnements', 10.99, 15, 'Abonnement mensuel'],
  ['Vidéo en streaming', 'cat-abonnements', 13.49, 15, 'Abonnement mensuel'],
  ['Électricité', 'cat-logement', 65, 20, 'Prélèvement mensuel'],
].map(([description, categoryId, plannedAmount, dayOfMonth, note], index) => ({
  id: `rec-${index + 1}`,
  categoryId: categoryId as string,
  merchantId: '',
  description: description as string,
  plannedAmount: plannedAmount as number,
  dayOfMonth: dayOfMonth as number,
  type: 'fixe' as const,
  note: note as string,
  // Le prêt montre une ligne confidentielle dès le premier lancement.
  confidential: description === 'Prêt personnel',
  active: true,
  sortOrder: index,
}))

export const DEMO_SALARY = 2400
export const DEMO_SAVINGS_GOAL = 200

interface DemoRow {
  day: number
  categoryId: string
  merchantId: string
  description: string
  amount: number
  type: 'fixe' | 'variable' | 'exceptionnelle'
  status: 'paye' | 'aPayer'
  confidential: boolean
  note: string
}

/**
 * Un mois type. Les récurrentes sont réglées, quelques dépenses variables
 * s'y ajoutent, et deux lignes restent « à payer » pour que le rappel du
 * tableau de bord soit visible dès le premier lancement.
 */
const DEMO_ROWS: DemoRow[] = [
  { day: 5, categoryId: 'cat-logement', merchantId: '', description: 'Loyer', amount: 850, type: 'fixe', status: 'paye', confidential: false, note: '' },
  { day: 5, categoryId: 'cat-autres', merchantId: '', description: 'Prêt personnel', amount: 150, type: 'fixe', status: 'paye', confidential: true, note: 'Mensualité de crédit' },
  { day: 8, categoryId: 'cat-vehicule', merchantId: '', description: 'Assurance auto', amount: 55, type: 'fixe', status: 'paye', confidential: false, note: '' },
  { day: 8, categoryId: 'cat-logement', merchantId: '', description: 'Assurance habitation', amount: 15, type: 'fixe', status: 'paye', confidential: false, note: '' },
  { day: 10, categoryId: 'cat-telecom', merchantId: '', description: 'Forfait mobile', amount: 12.99, type: 'fixe', status: 'paye', confidential: false, note: '' },
  { day: 10, categoryId: 'cat-telecom', merchantId: '', description: 'Box internet', amount: 29.99, type: 'fixe', status: 'paye', confidential: false, note: '' },
  { day: 12, categoryId: 'cat-equipements', merchantId: '', description: 'Smartphone', amount: 30, type: 'fixe', status: 'paye', confidential: false, note: 'Mensualité' },
  { day: 14, categoryId: 'cat-restaurants', merchantId: 'mer-autre', description: 'Restaurant', amount: 32, type: 'variable', status: 'paye', confidential: false, note: '' },
  { day: 15, categoryId: 'cat-loisirs', merchantId: '', description: 'Salle de sport', amount: 29.99, type: 'fixe', status: 'paye', confidential: false, note: 'Abonnement' },
  { day: 15, categoryId: 'cat-abonnements', merchantId: '', description: 'Musique en streaming', amount: 10.99, type: 'fixe', status: 'paye', confidential: false, note: 'Abonnement mensuel' },
  { day: 16, categoryId: 'cat-courses', merchantId: 'mer-carrefour', description: 'Courses Carrefour', amount: 74.2, type: 'variable', status: 'paye', confidential: false, note: 'Courses de la semaine' },
  { day: 18, categoryId: 'cat-vetements', merchantId: 'mer-autre', description: 'Vêtements', amount: 45, type: 'variable', status: 'paye', confidential: false, note: '' },
  { day: 19, categoryId: 'cat-courses', merchantId: 'mer-lidl', description: 'Courses Lidl', amount: 38.5, type: 'variable', status: 'paye', confidential: false, note: '' },
  { day: 21, categoryId: 'cat-vehicule', merchantId: 'mer-autre', description: 'Essence', amount: 60, type: 'variable', status: 'paye', confidential: false, note: 'Plein' },
  { day: 24, categoryId: 'cat-cadeaux', merchantId: 'mer-autre', description: 'Cadeau', amount: 30, type: 'exceptionnelle', status: 'paye', confidential: true, note: 'Cadeau surprise' },
  { day: 15, categoryId: 'cat-abonnements', merchantId: '', description: 'Vidéo en streaming', amount: 13.49, type: 'fixe', status: 'aPayer', confidential: false, note: 'Abonnement mensuel' },
  { day: 20, categoryId: 'cat-logement', merchantId: '', description: 'Électricité', amount: 65, type: 'fixe', status: 'aPayer', confidential: false, note: 'Prélèvement mensuel' },
]

/** Construit les dépenses de démonstration sur le mois de `reference`. */
export function buildDemoExpenses(reference: Date = new Date()): Expense[] {
  const year = reference.getFullYear()
  const month = reference.getMonth() + 1
  const monthKey = makeMonthKey(year, month)
  const limit = daysInMonth(year, month)
  const now = new Date().toISOString()

  const plannedByDescription = new Map(
    SEED_RECURRING.map((item) => [item.description, item.plannedAmount]),
  )
  const recurringByDescription = new Map(
    SEED_RECURRING.map((item) => [item.description, item.id]),
  )

  return DEMO_ROWS.map((row, index) => {
    const day = String(Math.min(row.day, limit)).padStart(2, '0')
    return {
      id: `demo-${index + 1}`,
      date: `${monthKey}-${day}`,
      monthKey,
      categoryId: row.categoryId,
      merchantId: row.merchantId,
      description: row.description,
      amount: row.amount,
      type: row.type,
      plannedAmount: plannedByDescription.get(row.description) ?? null,
      status: row.status,
      note: row.note,
      confidential: row.confidential,
      recurringId: recurringByDescription.get(row.description) ?? null,
      createdAt: now,
      updatedAt: now,
    }
  })
}

export function buildDemoBudget(reference: Date = new Date()): MonthBudget {
  const year = reference.getFullYear()
  const month = reference.getMonth() + 1
  return {
    id: makeMonthKey(year, month),
    year,
    month,
    salary: DEMO_SALARY,
    savingsGoal: DEMO_SAVINGS_GOAL,
  }
}
