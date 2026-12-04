import { beforeEach, describe, expect, it } from 'vitest'
import {
  budgetMonthOf,
  budgetPeriod,
  dueDateOf,
  isCurrentBudgetMonth,
  monthKeyOf,
} from '@/models/types'
import { paceProjection, summarizeMonth } from '@/services/budgetEngine'
import Dexie from 'dexie'
import { BudgetDatabase, db } from '@/repositories/db'
import { expenseRepository, settingsRepository } from '@/repositories'
import { restoreBackup } from '@/services/backup'

// Salaire le 26 : « Décembre 2026 » va du 26 novembre au 25 décembre.
const PAYDAY = 26

describe('monthKeyOf — mois budgétaire', () => {
  it('suit le mois civil avec un début au 1er', () => {
    expect(monthKeyOf('2026-11-26', 1)).toBe('2026-11')
    expect(monthKeyOf('2026-12-31', 1)).toBe('2026-12')
  })

  it('range à partir du jour de paie dans le mois suivant', () => {
    expect(monthKeyOf('2026-11-25', PAYDAY)).toBe('2026-11')
    expect(monthKeyOf('2026-11-26', PAYDAY)).toBe('2026-12')
    expect(monthKeyOf('2026-12-01', PAYDAY)).toBe('2026-12')
    expect(monthKeyOf('2026-12-25', PAYDAY)).toBe('2026-12')
  })

  it('passe à l’année suivante fin décembre', () => {
    expect(monthKeyOf('2026-12-26', PAYDAY)).toBe('2027-01')
  })

  it('range les opérations de la capture Wallet dans « Décembre »', () => {
    const dates = ['2026-12-01', '2026-11-30', '2026-11-28', '2026-11-28', '2026-11-27', '2026-11-26']
    expect(new Set(dates.map((date) => monthKeyOf(date, PAYDAY)))).toEqual(new Set(['2026-12']))
  })
})

describe('budgetPeriod', () => {
  it('donne les bornes du mois civil', () => {
    expect(budgetPeriod(2026, 2, 1)).toEqual({ start: '2026-02-01', end: '2026-02-28', days: 28 })
  })

  it('donne les bornes d’un mois calé sur la paie', () => {
    expect(budgetPeriod(2026, 12, PAYDAY)).toEqual({ start: '2026-11-26', end: '2026-12-25', days: 30 })
    expect(budgetPeriod(2027, 1, PAYDAY)).toEqual({ start: '2026-12-26', end: '2027-01-25', days: 31 })
  })
})

describe('mois en cours', () => {
  it('est « Décembre » dès le 26 novembre', () => {
    expect(budgetMonthOf(new Date(2026, 10, 26), PAYDAY)).toEqual({ year: 2026, month: 12 })
    expect(budgetMonthOf(new Date(2026, 10, 25), PAYDAY)).toEqual({ year: 2026, month: 11 })
    expect(isCurrentBudgetMonth(2026, 12, new Date(2026, 11, 4), PAYDAY)).toBe(true)
  })
})

describe('dueDateOf — échéance d’une récurrente', () => {
  it('place une échéance après le jour de paie dans le mois civil précédent', () => {
    expect(dueDateOf({ dayOfMonth: 28 }, 2026, 12, PAYDAY)).toBe('2026-11-28')
    expect(dueDateOf({ dayOfMonth: 5 }, 2026, 12, PAYDAY)).toBe('2026-12-05')
  })

  it('ramène au dernier jour d’un mois court', () => {
    expect(dueDateOf({ dayOfMonth: 31 }, 2027, 3, PAYDAY)).toBe('2027-02-28')
    expect(dueDateOf({ dayOfMonth: 31 }, 2026, 2, 1)).toBe('2026-02-28')
  })
})

describe('paceProjection — mois calé sur la paie', () => {
  const summary = summarizeMonth({ expenses: [], recurring: [], budget: null, year: 2026, month: 12 })

  it('compte les jours depuis le jour de paie', () => {
    // 4 décembre : 9e jour d'une période de 30 jours commencée le 26 novembre.
    const pace = paceProjection(summary, new Date(2026, 11, 4), PAYDAY)
    expect(pace).toMatchObject({ elapsed: 9, length: 30 })
  })

  it('attend le 5e jour de la période', () => {
    expect(paceProjection(summary, new Date(2026, 10, 28), PAYDAY)).toBeNull()
  })
})

describe('réglage du jour de début', () => {
  beforeEach(async () => {
    await Promise.all([db.expenses.clear(), db.settings.clear()])
  })

  const input = (date: string) => ({
    date,
    categoryId: 'cat',
    merchantId: '',
    description: date,
    amount: 10,
    type: 'variable' as const,
    plannedAmount: null,
    status: 'paye' as const,
    note: '',
    confidential: false,
    recurringId: null,
  })

  it('va du 26 au 25 par défaut', async () => {
    expect((await settingsRepository.get()).monthStartDay).toBe(26)
    const created = await expenseRepository.create(input('2026-11-26'))
    expect(created.monthKey).toBe('2026-12')
  })

  it('reclasse les dépenses existantes quand il change', async () => {
    await settingsRepository.update({ monthStartDay: 1 })
    await expenseRepository.create(input('2026-11-27'))
    await expenseRepository.create(input('2026-12-01'))
    expect((await expenseRepository.forMonth(2026, 11)).map((e) => e.date)).toEqual(['2026-11-27'])

    await settingsRepository.update({ monthStartDay: PAYDAY })
    expect((await expenseRepository.forMonth(2026, 12)).map((e) => e.date)).toEqual([
      '2026-12-01',
      '2026-11-27',
    ])
    expect(await expenseRepository.forMonth(2026, 11)).toEqual([])

    await settingsRepository.update({ monthStartDay: 1 })
    expect((await expenseRepository.forMonth(2026, 11)).map((e) => e.date)).toEqual(['2026-11-27'])
  })

  it('classe une nouvelle dépense selon le réglage en vigueur', async () => {
    await settingsRepository.update({ monthStartDay: PAYDAY })
    const created = await expenseRepository.create(input('2026-11-28'))
    expect(created.monthKey).toBe('2026-12')
    await expenseRepository.update(created.id, { date: '2026-11-20' })
    expect((await expenseRepository.get(created.id))?.monthKey).toBe('2026-11')
  })

  it('borne le réglage entre 1 et 28', async () => {
    expect((await settingsRepository.update({ monthStartDay: 31 })).monthStartDay).toBe(28)
    expect((await settingsRepository.update({ monthStartDay: 0 })).monthStartDay).toBe(1)
  })

  it('recalcule les mois d’une sauvegarde restaurée', async () => {
    const created = await expenseRepository.create(input('2026-11-27'))
    await restoreBackup({
      app: 'budget-personnel',
      version: 1,
      schemaVersion: 1,
      exportedAt: '2026-12-04T10:00:00.000Z',
      data: {
        expenses: [{ ...created, monthKey: '2026-11' }],
        categories: [{ id: 'cat', name: 'Courses', icon: 'cart', sortOrder: 0 }],
        merchants: [],
        recurring: [],
        monthBudgets: [],
        settings: { monthStartDay: PAYDAY },
      },
    } as unknown as Parameters<typeof restoreBackup>[0])
    expect((await expenseRepository.get(created.id))?.monthKey).toBe('2026-12')
  })
})

describe('migration v4 — passage au mois du 26 au 25', () => {
  /** Base telle que l'écrivait la version précédente de l'app (schéma v3). */
  async function legacyDatabase(name: string, monthStartDay: number | undefined) {
    const legacy = new Dexie(name)
    legacy.version(3).stores({
      expenses: 'id, monthKey, date, categoryId, merchantId, status, type, recurringId',
      categories: 'id, sortOrder, name',
      merchants: 'id, sortOrder, name',
      recurring: 'id, sortOrder, active, categoryId',
      monthBudgets: 'id, year',
      settings: 'id',
      credentials: 'id',
      importSessions: 'id, createdAt',
      importedTransactions: 'id, sessionId, fingerprint',
      merchantAliases: 'id, &normalizedPattern, merchantId',
      categorizationRules: 'id, &normalizedPattern, merchantId, categoryId',
      receipts: 'id, &expenseId, createdAt',
      receiptImages: 'id, receiptId',
    })
    await legacy.table('settings').put({ id: 'settings', theme: 'system', ...(monthStartDay ? { monthStartDay } : {}) })
    await legacy.table('expenses').bulkPut([
      { id: 'a', date: '2026-11-26', monthKey: '2026-11' },
      { id: 'b', date: '2026-12-01', monthKey: '2026-12' },
    ])
    legacy.close()
  }

  it('range les dépenses du 26 novembre en décembre', async () => {
    await legacyDatabase('migration-civil', 1)
    const migrated = new BudgetDatabase('migration-civil')
    expect((await migrated.settings.get('settings'))?.monthStartDay).toBe(26)
    expect((await migrated.expenses.toArray()).map((e) => e.monthKey)).toEqual(['2026-12', '2026-12'])
    migrated.close()
  })

  it('migre aussi des réglages écrits avant le choix du jour', async () => {
    await legacyDatabase('migration-ancienne', undefined)
    const migrated = new BudgetDatabase('migration-ancienne')
    expect((await migrated.settings.get('settings'))?.monthStartDay).toBe(26)
    expect((await migrated.expenses.get('a'))?.monthKey).toBe('2026-12')
    migrated.close()
  })

  it('respecte un autre jour déjà choisi', async () => {
    await legacyDatabase('migration-choisi', 15)
    const migrated = new BudgetDatabase('migration-choisi')
    expect((await migrated.settings.get('settings'))?.monthStartDay).toBe(15)
    expect((await migrated.expenses.get('a'))?.monthKey).toBe('2026-11')
    migrated.close()
  })
})
