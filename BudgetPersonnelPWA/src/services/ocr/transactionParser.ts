import { parseFrenchAmount } from './amountParser'
import { findDateInLine } from './dateExpressions'
import type { TransactionKind } from '@/models/import'

export interface ParsedLine {
  rawLine: string
  date: string
  label: string
  /** Toujours positif : le sens (dépense/revenu) est porté par `kind`. */
  amount: number
  kind: TransactionKind
  /**
   * Date déduite d'un jour écrit en toutes lettres (« Mardi », « Hier »)
   * par rapport à aujourd'hui : juste si la capture est du jour, à vérifier
   * sinon.
   */
  relativeDate: boolean
}

/**
 * Montant en fin de ligne. Les espaces sont tolérés à l'intérieur du nombre :
 * l'OCR en insère (« -1 2,1 6 € » pour « -12,16 € ») et le séparateur de
 * milliers français en est un — les retirer donne le bon nombre dans les deux
 * cas. En contrepartie un nombre n'est retenu que s'il porte des décimales ou
 * un symbole monétaire, sans quoi un numéro de carte ou une référence de
 * mandat terminant la ligne passerait pour une somme.
 */
const TRAILING_AMOUNT = /([+-])?\s*(\d[\d \u00A0.]*)(,[\d ]{1,6})?\s*(€|EUR)?\s*(-)?\s*$/

/** Lignes de synthèse qui portent un montant sans être des opérations. */
const NON_TRANSACTION = /^(solde|total|report|nouveau solde|ancien solde)\b/i

interface TrailingAmount {
  index: number
  value: number
  sign: -1 | 0 | 1
}

/**
 * Chevron d'une liste iOS (« 18,46 € › ») que l'OCR restitue parfois après le
 * montant : il n'appartient pas au montant mais l'empêcherait d'être en fin de
 * ligne.
 */
const TRAILING_CHEVRON = /(€|EUR|\d)\s*[>›»]+\s*$/i

function matchTrailingAmount(line: string): TrailingAmount | null {
  const match = TRAILING_AMOUNT.exec(line.replace(TRAILING_CHEVRON, '$1'))
  if (!match) return null

  const [full, , , decimals, currency] = match
  if (!decimals && !currency) return null

  // Une fois les espaces retirés, « -1 2,1 6 € » et « 1 234,56 € » retrouvent
  // tous deux une écriture que le lecteur de montants standard sait relire.
  const parsed = parseFrenchAmount(full.replace(/[ \u00A0]/g, '').replace(/EUR$/i, '€'))
  if (!parsed || parsed.value === 0) return null

  return { index: match.index, value: parsed.value, sign: parsed.sign }
}

function cleanLabel(raw: string, dateText: string | null): string {
  const withoutDate = dateText ? raw.replace(dateText, ' ') : raw
  return withoutDate
    .replace(/[-–|*:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Retourne la date d'une ligne voisine, une seule fois, puis la marque prise. */
function claimDate(entry: ScannedLine, claimed: Set<number>, index: number): ScannedLine | null {
  if (!entry.date || entry.amount || claimed.has(index)) return null
  claimed.add(index)
  return entry
}

interface ScannedLine {
  line: string
  amount: TrailingAmount | null
  dateText: string | null
  date: string | null
  relativeDate: boolean
  /** Ligne ne portant qu'une date : en-tête de groupe ou ligne de date. */
  standalone: boolean
}

/**
 * Deux mises en page coexistent dans les applications bancaires :
 *
 * - **date sous chaque opération** (Cartes Apple, « Enregistré le … ») :
 *   chaque opération a sa propre ligne de date, placée après elle ;
 * - **date en en-tête de groupe** (« Aujourd'hui », « Lundi 30 novembre ») :
 *   une date, puis toutes les opérations du jour.
 *
 * Rien ne les distingue ligne à ligne — « Mardi » suivi d'une opération se lit
 * des deux façons. On ne bascule en lecture par en-têtes que sur un indice net
 * de regroupement : la liste s'ouvre sur une date seule, au moins deux
 * opérations se suivent sans date entre elles, et aucune date ne suit la
 * dernière. Dans le doute, la date sous l'opération, éprouvée, l'emporte.
 */
function looksGroupedUnderHeaders(scanned: ScannedLine[], anchors: number[]): boolean {
  if (anchors.length < 2) return false
  const isDateLine = (entry: ScannedLine) => entry.date !== null && !entry.amount

  const opensWithHeader = scanned.slice(0, anchors[0]).some((entry) => isDateLine(entry) && entry.standalone)
  const dateAfterLast = scanned.slice(anchors[anchors.length - 1] + 1).some(isDateLine)
  const someGapWithoutDate = anchors
    .slice(1)
    .some((index, rank) => !scanned.slice(anchors[rank] + 1, index).some(isDateLine))

  return opensWithHeader && !dateAfterLast && someGapWithoutDate
}

/**
 * Découpe un texte OCR en opérations.
 *
 * Chaque opération est ancrée sur la ligne qui porte son montant. Sa date n'y
 * figure pas forcément : les applications bancaires la placent sur une ligne à
 * part, sous l'opération (« Enregistré le 2026-09-04 », « Mardi »), ou en
 * en-tête d'un groupe d'opérations du même jour, là où un relevé imprimé la met
 * en tête de ligne. Voir `looksGroupedUnderHeaders` pour le choix entre les
 * deux lectures.
 *
 * Sous chaque opération, on cherche la date sur la ligne du montant, puis dans
 * les lignes suivantes jusqu'à l'opération suivante, et seulement ensuite
 * au-dessus — chaque recherche restant bornée par les opérations voisines pour
 * qu'une ligne n'emprunte jamais la date d'une autre.
 *
 * Les jours relatifs (« Hier », « Mardi ») sont convertis à partir de `today`.
 *
 * Ne retourne jamais un montant dont le signe serait deviné : sans + ni -
 * explicite dans le texte, `kind` vaut `'inconnu'` — à l'utilisateur de
 * trancher en écran de validation, jamais à l'app de choisir à sa place.
 */
export function parseStatementText(text: string, referenceYear: number, today: Date = new Date()): ParsedLine[] {
  const scanned: ScannedLine[] = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const amount = matchTrailingAmount(line)
      // Sur une ligne de montant, la date ne se cherche que dans le libellé :
      // le montant lui-même ne doit pas être lu comme un « 18 » de quelque mois.
      const found = findDateInLine(amount ? line.slice(0, amount.index) : line, referenceYear, today)
      return {
        line,
        amount,
        dateText: found?.text ?? null,
        date: found?.date ?? null,
        relativeDate: found?.relative ?? false,
        standalone: found?.standalone ?? false,
      }
    })

  const anchors = scanned.flatMap((entry, index) => (entry.amount ? [index] : []))
  const grouped = looksGroupedUnderHeaders(scanned, anchors)
  const claimed = new Set<number>()
  const results: ParsedLine[] = []

  for (const [rank, index] of anchors.entries()) {
    const entry = scanned[index]
    const amount = entry.amount!
    const previous = rank > 0 ? anchors[rank - 1] : -1
    const next = rank + 1 < anchors.length ? anchors[rank + 1] : scanned.length

    let source: ScannedLine | null = entry.date ? entry : null
    if (grouped) {
      // Un en-tête vaut pour toutes les opérations qu'il précède.
      for (let j = index - 1; j >= 0 && !source; j -= 1) {
        if (scanned[j].date && !scanned[j].amount) source = scanned[j]
      }
    } else {
      // Une ligne de date ne sert qu'une fois : les opérations étant parcourues
      // de haut en bas, celle qui la revendique la première est celle qu'elle
      // accompagne. Sans quoi une opération dont la date manque emprunterait
      // celle de sa voisine et serait datée à tort.
      for (let j = index + 1; j < next && !source; j += 1) source = claimDate(scanned[j], claimed, j)
      for (let j = index - 1; j > previous && !source; j -= 1) source = claimDate(scanned[j], claimed, j)
    }
    if (!source?.date) continue

    const label = cleanLabel(entry.line.slice(0, amount.index), entry.dateText)
    if (!label || NON_TRANSACTION.test(label)) continue

    results.push({
      rawLine: entry.line,
      date: source.date,
      label,
      amount: amount.value,
      kind: amount.sign < 0 ? 'depense' : amount.sign > 0 ? 'revenu' : 'inconnu',
      relativeDate: source.relativeDate,
    })
  }

  return results
}

/** Lit une opération tenant sur une seule ligne (relevé imprimé). */
export function parseStatementLine(line: string, referenceYear: number, today?: Date): ParsedLine | null {
  return parseStatementText(line, referenceYear, today)[0] ?? null
}
