/**
 * Modèle de données de Budget Personnel.
 *
 * Différence assumée avec l'app Swift : les catégories et enseignes y étaient
 * stockées **par nom** dans chaque dépense. Ici elles sont référencées **par
 * identifiant**. Renommer « Courses » en « Alimentation » n'a donc plus besoin
 * de réécrire toutes les dépenses concernées, et l'historique ne peut pas se
 * désolidariser d'une liste modifiée.
 */

/** Version du schéma persisté. À incrémenter à chaque migration IndexedDB. */
export const SCHEMA_VERSION = 1

/**
 * Identifiant du regroupement « Autres » des graphiques.
 *
 * Ce n'est pas une catégorie réelle : c'est le cumul de tout ce qui sort du
 * top 5. Il porte un identifiant réservé pour ne jamais être confondu avec une
 * catégorie que l'utilisateur aurait lui-même nommée « Autres ».
 */
export const OTHERS_ID = '__others__'

export type ExpenseType = 'fixe' | 'variable' | 'exceptionnelle'
export type PaymentStatus = 'paye' | 'aPayer'
export type ThemePreference = 'system' | 'light' | 'dark'

export const EXPENSE_TYPES: ExpenseType[] = ['fixe', 'variable', 'exceptionnelle']
export const PAYMENT_STATUSES: PaymentStatus[] = ['paye', 'aPayer']

// MARK: - Confidentialité granulaire
//
// Chaque montant affiché appartient à l'une de ces catégories. Les Réglages
// décident, catégorie par catégorie, si elle doit rester masquée tant qu'elle
// n'a pas été déverrouillée explicitement — indépendamment du verrouillage
// global de l'app à l'ouverture.

export type PrivacyKey =
  | 'salary'
  | 'remaining'
  | 'realSavings'
  | 'totalSpent'
  | 'budgetGoal'
  | 'expenseAmounts'
  | 'confidentialExpenses'
  | 'percentages'

export const PRIVACY_KEYS: PrivacyKey[] = [
  'salary',
  'remaining',
  'realSavings',
  'totalSpent',
  'budgetGoal',
  'expenseAmounts',
  'confidentialExpenses',
  'percentages',
]

export const PRIVACY_KEY_LABELS: Record<PrivacyKey, string> = {
  salary: 'Salaire',
  remaining: 'Reste disponible',
  realSavings: 'Épargne réelle',
  totalSpent: 'Total dépensé',
  budgetGoal: 'Budget / objectif',
  expenseAmounts: 'Montants des dépenses',
  confidentialExpenses: 'Montants des dépenses confidentielles',
  percentages: 'Pourcentages',
}

/** Ce qui est protégé par défaut sur une installation neuve. */
export const DEFAULT_PROTECTED_FIELDS: Record<PrivacyKey, boolean> = {
  salary: true,
  remaining: true,
  realSavings: true,
  totalSpent: true,
  budgetGoal: true,
  expenseAmounts: true,
  confidentialExpenses: true,
  percentages: false,
}

/**
 * Durée pendant laquelle un champ révélé reste visible.
 *
 * `once` se referme de lui-même après une brève fenêtre de consultation ;
 * `background` (par défaut) referme tout dès que l'app quitte le premier
 * plan ; les autres valeurs sont de vraies minuteries qui survivent à un
 * court passage en arrière-plan (consulter un message, par exemple).
 */
export type UnlockDuration = 'once' | '30s' | '1m' | '5m' | 'background'

export const UNLOCK_DURATIONS: UnlockDuration[] = ['once', '30s', '1m', '5m', 'background']

export const UNLOCK_DURATION_LABELS: Record<UnlockDuration, string> = {
  once: 'Une seule consultation',
  '30s': '30 secondes',
  '1m': '1 minute',
  '5m': '5 minutes',
  background: 'Jusqu’à ce que l’app passe en arrière-plan',
}

/** Durée en millisecondes des minuteries. `once` est traité à part (8 s). */
export const UNLOCK_DURATION_MS: Record<'once' | '30s' | '1m' | '5m', number> = {
  once: 8_000,
  '30s': 30_000,
  '1m': 60_000,
  '5m': 300_000,
}

export type PinLength = 4 | 6

export interface Category {
  id: string
  name: string
  /** Nom d'icône résolu par `src/design-system/icons.tsx`. */
  icon: string
  sortOrder: number
}

export interface Merchant {
  id: string
  name: string
  sortOrder: number
}

export interface Expense {
  id: string
  /** Date de la dépense, au format `YYYY-MM-DD` (jour local, sans fuseau). */
  date: string
  /** Clé `YYYY-MM`, dupliquée pour servir d'index IndexedDB sur le mois. */
  monthKey: string
  categoryId: string
  /** Vide quand aucune enseigne n'est renseignée. */
  merchantId: string
  description: string
  amount: number
  type: ExpenseType
  /** Montant budgété, `null` quand la dépense n'a pas de budget associé. */
  plannedAmount: number | null
  status: PaymentStatus
  note: string
  confidential: boolean
  /** Récurrente d'origine, quand la dépense a été créée depuis un modèle. */
  recurringId: string | null
  createdAt: string
  updatedAt: string
}

export interface RecurringExpense {
  id: string
  categoryId: string
  merchantId: string
  description: string
  plannedAmount: number
  /** Jour habituel dans le mois (1–31), borné au dernier jour réel du mois. */
  dayOfMonth: number
  type: ExpenseType
  note: string
  confidential: boolean
  active: boolean
  sortOrder: number
}

export interface MonthBudget {
  /** Clé `YYYY-MM`. */
  id: string
  year: number
  month: number
  salary: number
  savingsGoal: number
}

export interface AppSettings {
  id: 'settings'
  schemaVersion: number
  theme: ThemePreference
  /** Un code PIN est configuré et l'app se verrouille. */
  lockEnabled: boolean
  /** Déverrouillage biométrique via WebAuthn activé (nécessite `lockEnabled`). */
  biometricsEnabled: boolean
  /** Longueur du code PIN. Changer la longueur exige d'en ressaisir un nouveau. */
  pinLength: PinLength
  /** Quelles catégories de montants restent masquées tant qu'on ne les révèle pas. */
  protectedFields: Record<PrivacyKey, boolean>
  /** Combien de temps un champ révélé reste visible avant de se remasquer. */
  unlockDuration: UnlockDuration
  /**
   * Conserver la photo des tickets scannés, en plus du détail extrait.
   * Coupé, l'OCR tourne toujours mais l'image est jetée une fois lue.
   */
  keepReceiptImages: boolean
  /**
   * Date du dernier export de sauvegarde, `null` s'il n'y en a jamais eu.
   *
   * C'est la seule protection contre la perte totale : une PWA peut être
   * évincée par le navigateur sans prévenir. Retenir la date permet de le
   * rappeler au bon moment plutôt que d'y compter en silence.
   */
  lastBackupAt: string | null
  /** Le jeu de démonstration a déjà été installé (ne pas le réinjecter). */
  demoSeeded: boolean
  /**
   * Jour où commence le mois budgétaire, de 1 à 28 — celui où tombe le
   * salaire. 1 : mois civil. 26 : « Décembre » va du 26 novembre au
   * 25 décembre. Voir `monthKeyOf`.
   */
  monthStartDay: number
}

/** Paramètres de vérification du code PIN, stockés sans jamais le code lui-même. */
export interface PinRecord {
  id: 'pin'
  /** Sel aléatoire, encodé en base64. */
  salt: string
  /** Empreinte PBKDF2 du code, encodée en base64. */
  hash: string
  iterations: number
  algorithm: 'PBKDF2-SHA256'
}

/** Justificatif WebAuthn enregistré pour le déverrouillage biométrique. */
export interface WebAuthnRecord {
  id: 'webauthn'
  credentialId: string
  /** Clé publique de la paire, au format SPKI encodé en base64. */
  publicKey: string
  algorithm: number
  createdAt: string
}

// MARK: - Libellés

export const TYPE_LABELS: Record<ExpenseType, string> = {
  fixe: 'Fixe',
  variable: 'Variable',
  exceptionnelle: 'Exceptionnelle',
}

export const STATUS_LABELS: Record<PaymentStatus, string> = {
  paye: 'Payé',
  aPayer: 'À payer',
}

// MARK: - Mois budgétaire

/**
 * Le mois budgétaire suit le salaire, pas le calendrier : payé le 26, on vit
 * du 26 au 25. Un mois est nommé d'après celui où il se **termine** — avec un
 * début au 26, « Décembre 2026 » couvre du 26 novembre au 25 décembre.
 *
 * Borné à 28 pour que chaque mois ait bien ce jour-là.
 */
export const MAX_MONTH_START_DAY = 28

/**
 * Jour de paie par défaut : le 26. Modifiable dans les Réglages (le 1er
 * rétablit les mois civils).
 */
export const DEFAULT_MONTH_START_DAY = 26

let activeMonthStartDay = DEFAULT_MONTH_START_DAY

export function clampMonthStartDay(day: number | undefined | null): number {
  if (typeof day !== 'number' || !Number.isFinite(day)) return DEFAULT_MONTH_START_DAY
  return Math.min(MAX_MONTH_START_DAY, Math.max(1, Math.round(day)))
}

/**
 * Réglage en vigueur, tenu à jour par `settingsRepository` à chaque lecture
 * ou écriture des réglages : il sert de valeur par défaut à tous les calculs
 * de mois ci-dessous, sans avoir à le faire descendre dans chaque écran.
 */
export function setMonthStartDay(day: number): void {
  activeMonthStartDay = clampMonthStartDay(day)
}

export function getMonthStartDay(): number {
  return activeMonthStartDay
}

/**
 * Mois budgétaire d'une date : `2026-09-05` → `2026-09`. Avec un début au 26,
 * `2026-11-26` → `2026-12` : à partir du jour de paie, on est dans le mois
 * suivant.
 */
export function monthKeyOf(isoDate: string, startDay: number = activeMonthStartDay): string {
  const calendarKey = isoDate.slice(0, 7)
  const day = Number.parseInt(isoDate.slice(8, 10), 10)
  if (startDay <= 1 || !(day >= startDay)) return calendarKey
  const { year, month } = parseMonthKey(calendarKey)
  const next = shiftMonth(year, month, 1)
  return makeMonthKey(next.year, next.month)
}

/** Mois budgétaire en cours à une date donnée (aujourd'hui par défaut). */
export function budgetMonthOf(
  reference: Date = new Date(),
  startDay: number = activeMonthStartDay,
): { year: number; month: number } {
  return parseMonthKey(monthKeyOf(toISODate(reference), startDay))
}

export function isCurrentBudgetMonth(
  year: number,
  month: number,
  reference: Date = new Date(),
  startDay: number = activeMonthStartDay,
): boolean {
  const current = budgetMonthOf(reference, startDay)
  return current.year === year && current.month === month
}

/** Premier et dernier jour (inclus) d'un mois budgétaire, et sa durée. */
export function budgetPeriod(
  year: number,
  month: number,
  startDay: number = activeMonthStartDay,
): { start: string; end: string; days: number } {
  let startDate: Date
  let endDate: Date
  if (startDay <= 1) {
    startDate = new Date(year, month - 1, 1)
    endDate = new Date(year, month, 0)
  } else {
    startDate = new Date(year, month - 2, startDay)
    endDate = new Date(year, month - 1, startDay - 1)
  }
  return {
    start: toISODate(startDate),
    end: toISODate(endDate),
    days: Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1,
  }
}

// MARK: - Utilitaires de date

export function makeMonthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`
}

export function parseMonthKey(key: string): { year: number; month: number } {
  const [year, month] = key.split('-')
  return { year: Number(year), month: Number(month) }
}

/** Date du jour au format `YYYY-MM-DD`, dans le fuseau local. */
export function todayISO(reference: Date = new Date()): string {
  return toISODate(reference)
}

/**
 * Formate une `Date` en `YYYY-MM-DD` **local**.
 *
 * `toISOString()` convertirait en UTC : une dépense saisie le 1er du mois à
 * 00h30 en France basculerait au dernier jour du mois précédent, et se
 * retrouverait dans le mauvais budget mensuel.
 */
export function toISODate(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Nombre de jours dans un mois donné (année/mois 1-indexé). */
export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** Décale un couple année/mois de `delta` mois. */
export function shiftMonth(
  year: number,
  month: number,
  delta: number,
): { year: number; month: number } {
  const index = year * 12 + (month - 1) + delta
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

/**
 * Échéance d'une récurrente dans un mois budgétaire, ramenée au dernier jour
 * du mois civil si besoin. Avec un début au 26, un loyer du 28 de
 * « Décembre » tombe le 28 novembre : c'est ce jour-là qu'il est dans la
 * période.
 */
export function dueDateOf(
  recurring: Pick<RecurringExpense, 'dayOfMonth'>,
  year: number,
  month: number,
  startDay: number = activeMonthStartDay,
): string {
  const wanted = Math.max(recurring.dayOfMonth, 1)
  const target = startDay > 1 && wanted >= startDay ? shiftMonth(year, month, -1) : { year, month }
  const day = Math.min(wanted, daysInMonth(target.year, target.month))
  return `${makeMonthKey(target.year, target.month)}-${String(day).padStart(2, '0')}`
}
