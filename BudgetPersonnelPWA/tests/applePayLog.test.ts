import { beforeEach, describe, expect, it } from 'vitest'
import { newPayments, parseApplePayLog, readAmount } from '@/services/ocr/applePayLog'
import { db } from '@/repositories/db'
import { importSessionRepository, importedTransactionRepository } from '@/repositories'

const TODAY = new Date(2026, 11, 5, 18, 0)

describe('readAmount', () => {
  it('lit les montants tels que Raccourcis les écrit', () => {
    expect(readAmount('18,46 €')).toBe(18.46)
    expect(readAmount('€18.46')).toBe(18.46)
    expect(readAmount('18.4')).toBe(18.4)
    expect(readAmount('1 234,56 €')).toBe(1234.56)
    expect(readAmount('1 234,56 €')).toBe(1234.56)
    expect(readAmount('-12,16 €')).toBe(12.16)
    expect(readAmount('−12,16 €')).toBe(12.16)
    expect(readAmount('5 EUR')).toBe(5)
  })

  it('ne prend pas un nom de commerce pour un montant', () => {
    expect(readAmount('Carrefour 24')).toBeNull()
    expect(readAmount('Auchan')).toBeNull()
    expect(readAmount('0,00 €')).toBeNull()
  })
})

describe('parseApplePayLog', () => {
  it('lit date, montant et commerçant dans les formats courants', () => {
    const log = parseApplePayLog(
      [
        '5 déc. 2026 à 14:32 ; 18,46 € ; Auchan',
        '04/12/2026 09:15;28,80 €;CosMos Restaurant',
        '2026-12-03T19:02:11+01:00 | 12,94 € | Action',
        '2 décembre 2026 à 08:00 ; 5,00 € ; Mosquée des Abeilles',
      ].join('\n'),
      TODAY,
    )
    expect(log.unreadable).toBe(0)
    expect(log.lines.map((line) => [line.date, line.amount, line.label, line.kind])).toEqual([
      ['2026-12-05', 18.46, 'Auchan', 'depense'],
      ['2026-12-04', 28.8, 'CosMos Restaurant', 'depense'],
      ['2026-12-03', 12.94, 'Action', 'depense'],
      ['2026-12-02', 5, 'Mosquée des Abeilles', 'depense'],
    ])
  })

  it('reconnaît les champs dans le désordre', () => {
    const log = parseApplePayLog('H.market ; 23,65 € ; 28/11/2026 12:10', TODAY)
    expect(log.lines[0]).toMatchObject({ date: '2026-11-28', amount: 23.65, label: 'H.market' })
  })

  it('garde un nom de commerce qui ressemble à une date', () => {
    const log = parseApplePayLog('01/12/2026 ; 7,84 € ; Marché du 14 juillet', TODAY)
    expect(log.lines[0]).toMatchObject({ date: '2026-12-01', label: 'Marché du 14 juillet' })
  })

  it('nomme « Apple Pay » un paiement sans commerçant', () => {
    expect(parseApplePayLog('01/12/2026 ; 7,84 € ;', TODAY).lines[0].label).toBe('Apple Pay')
  })

  it('compte les lignes illisibles sans s’arrêter', () => {
    const log = parseApplePayLog('﻿bonjour\n\n01/12/2026 ; 7,84 € ; Carrefour Market\n01/12/2026 ; Auchan', TODAY)
    expect(log.lines).toHaveLength(1)
    expect(log.unreadable).toBe(2)
  })
})

describe('newPayments', () => {
  const lines = parseApplePayLog(
    ['05/12/2026 ; 2,50 € ; Café', '05/12/2026 ; 2,50 € ; Café', '05/12/2026 ; 18,46 € ; Auchan'].join('\n'),
    TODAY,
  ).lines

  it('ne repropose que les paiements pas encore vus', () => {
    expect(newPayments(lines, ['05/12/2026 ; 18,46 € ; Auchan']).map((line) => line.label)).toEqual(['Café', 'Café'])
  })

  it('compte les paiements identiques un par un', () => {
    const seen = ['05/12/2026 ; 2,50 € ; Café']
    expect(newPayments(lines, seen).map((line) => line.label)).toEqual(['Café', 'Auchan'])
  })
})

describe('importedTransactionRepository.seenRawLines', () => {
  beforeEach(async () => {
    await Promise.all([db.importSessions.clear(), db.importedTransactions.clear()])
  })

  it('ne retient que les lignes des imports de la source demandée', async () => {
    const session = (label: string) =>
      importSessionRepository.create({
        createdAt: new Date().toISOString(),
        sourceLabel: label,
        imageRetained: false,
        detectedCount: 1,
        addedCount: 1,
        ignoredCount: 0,
        duplicateCount: 0,
        totalAmountAdded: 1,
        status: 'terminee',
      })
    const row = (id: string, sessionId: string, rawLine: string) => ({
      id,
      sessionId,
      rawLine,
      date: '2026-12-05',
      label: 'x',
      amount: 1,
      kind: 'depense' as const,
      categoryId: null,
      merchantId: null,
      suggestedMerchantName: null,
      confidence: { date: 'haute', amount: 'haute', merchant: 'haute', category: 'haute' } as const,
      status: 'ignoree' as const,
      fingerprint: id,
      duplicateOfExpenseId: null,
      createdExpenseId: null,
    })
    const applePay = await session('Paiements Apple Pay')
    const screenshot = await session('capture.png')
    await importedTransactionRepository.bulkCreate([
      row('a', applePay.id, 'ligne A'),
      row('b', applePay.id, 'ligne A'),
      row('c', screenshot.id, 'ligne C'),
    ])
    expect(await importedTransactionRepository.seenRawLines('Paiements Apple Pay')).toEqual(['ligne A', 'ligne A'])
  })
})
