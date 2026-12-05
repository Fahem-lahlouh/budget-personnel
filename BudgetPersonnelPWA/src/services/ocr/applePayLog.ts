import { findDateInLine } from './dateExpressions'
import type { ParsedLine } from './transactionParser'

/**
 * Journal des paiements Apple Pay tenu par l'iPhone lui-même.
 *
 * Une automatisation « Transaction » de l'app Raccourcis ajoute, à chaque
 * paiement, une ligne à un fichier texte d'iCloud Drive :
 *
 *     5 déc. 2026 à 14:32 ; 18,46 € ; Auchan
 *
 * Date, montant et commerçant sont séparés par « ; » (« | » ou une
 * tabulation conviennent aussi). La date et le montant sont écrits comme
 * Raccourcis les formate selon les réglages de l'iPhone : on accepte donc les
 * formes courantes (`05/12/2026 14:32`, `5 décembre 2026`, ISO 8601…,
 * `18,46 €`, `€18.46`, `1 234,56`).
 *
 * L'ordre recommandé est date, montant, commerçant ; s'il n'est pas respecté,
 * chaque champ est reconnu à sa forme.
 */

export interface ApplePayLog {
  /** Paiements lus, dans l'ordre du fichier. */
  lines: ParsedLine[]
  /** Lignes non vides dont la date ou le montant n'a pas pu être lu. */
  unreadable: number
}

const SEPARATOR = /\s*[;|\t]\s*/

/** Nom des imports faits depuis ce journal, dans l'historique des imports. */
export const APPLE_PAY_SOURCE = 'Paiements Apple Pay'

/** Libellé retenu quand le commerçant est vide (paiement sans nom d'enseigne). */
export const UNKNOWN_MERCHANT = 'Apple Pay'

/**
 * Montant d'un champ, toujours positif : un paiement est une dépense. `null`
 * si le champ contient autre chose qu'un nombre et une devise — un nom de
 * commerce comme « Carrefour 24 » n'est pas un montant.
 */
export function readAmount(field: string): number | null {
  const compact = field.replace(/€|eur(?:os?)?|\$|usd|[\s\u00A0\u202F]/gi, '')
  const match = /^[+\-\u2212]?(\d{1,3}(?:[.,']\d{3})+|\d+)(?:[.,](\d{1,2}))?$/.exec(compact)
  if (!match) return null
  const whole = match[1].replace(/[.,']/g, '')
  const cents = (match[2] ?? '0').padEnd(2, '0')
  const value = Number(`${whole}.${cents}`)
  return value > 0 ? Math.round(value * 100) / 100 : null
}

function readDate(field: string, today: Date): string | null {
  return findDateInLine(field, today.getFullYear(), today)?.date ?? null
}

/** Lit une ligne du journal, `null` si la date ou le montant manque. */
function readLine(line: string, today: Date): ParsedLine | null {
  const fields = line.split(SEPARATOR).filter((field) => field.length > 0)
  if (fields.length < 2) return null

  let date: string | null = null
  let amount: number | null = null
  let merchant: string[] = []

  // Ordre recommandé d'abord : un nom de commerce qui ressemble à une date
  // (« Marché du 14 juillet ») ne doit pas être pris pour elle.
  const positionalDate = readDate(fields[0], today)
  const positionalAmount = readAmount(fields[1])
  if (positionalDate && positionalAmount !== null) {
    date = positionalDate
    amount = positionalAmount
    merchant = fields.slice(2)
  } else {
    for (const field of fields) {
      if (amount === null) {
        const value = readAmount(field)
        if (value !== null) {
          amount = value
          continue
        }
      }
      if (date === null) {
        const value = readDate(field, today)
        if (value) {
          date = value
          continue
        }
      }
      merchant.push(field)
    }
  }

  if (!date || amount === null) return null
  return {
    rawLine: line,
    date,
    label: merchant.join(' ').trim() || UNKNOWN_MERCHANT,
    amount,
    kind: 'depense',
    relativeDate: false,
  }
}

export function parseApplePayLog(text: string, today: Date = new Date()): ApplePayLog {
  const lines: ParsedLine[] = []
  let unreadable = 0
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const parsed = readLine(line, today)
    if (parsed) lines.push(parsed)
    else unreadable += 1
  }
  return { lines, unreadable }
}

/**
 * Paiements du fichier pas encore vus lors d'une récupération précédente.
 *
 * Le fichier ne fait que s'allonger : chaque récupération le relit en entier.
 * Une ligne déjà vue — importée, ignorée ou supprimée depuis — n'est plus
 * proposée. La comparaison porte sur la ligne exacte (heure comprise) et
 * compte les répétitions : deux cafés identiques le même jour, notés deux
 * fois, restent deux paiements.
 */
export function newPayments(lines: ParsedLine[], seenRawLines: string[]): ParsedLine[] {
  const remaining = new Map<string, number>()
  for (const raw of seenRawLines) remaining.set(raw, (remaining.get(raw) ?? 0) + 1)
  return lines.filter((line) => {
    const left = remaining.get(line.rawLine) ?? 0
    if (left === 0) return true
    remaining.set(line.rawLine, left - 1)
    return false
  })
}
