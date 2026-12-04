import { describe, expect, it } from 'vitest'
import { guessCategory, guessCategoryIdea } from '@/services/ocr/categoryGuesser'
import { proposeCategorization } from '@/services/ocr/categorizationEngine'
import { SEED_CATEGORIES, SEED_MERCHANTS } from '@/data/seed'

describe('guessCategoryIdea', () => {
  it.each([
    ['Auchan', 'Courses'],
    ['Carrefour Market', 'Courses'],
    ['H.market', 'Courses'],
    ['CosMos Restaurant', 'Restaurants'],
    ['Action', 'Maison'],
    ['Mosquée des Abeilles', 'Dons'],
    ['UBER EATS PARIS', 'Restaurants'],
    ['UBER TRIP', 'Transport'],
    ['CB PHARMACIE DU CENTRE', 'Santé'],
    ['TOTALENERGIES 4021', 'Véhicule'],
    ['NETFLIX.COM', 'Abonnements'],
  ])('« %s » → %s', (label, expected) => {
    expect(guessCategoryIdea(label)?.name).toBe(expected)
  })

  it('ne devine rien d’un libellé inconnu', () => {
    expect(guessCategoryIdea('Jean Dupont')).toBeNull()
  })

  it('ne prend pas un mot-clé au milieu d’un autre mot', () => {
    // « ACTION » ne doit pas se lire dans « TRANSACTION ».
    expect(guessCategoryIdea('TRANSACTION 1234')).toBeNull()
  })
})

describe('guessCategory', () => {
  it('retrouve une catégorie existante', () => {
    expect(guessCategory('CosMos Restaurant', SEED_CATEGORIES)).toEqual({
      categoryId: 'cat-restaurants',
      newCategory: null,
    })
  })

  it('accepte un nom de catégorie voisin (singulier, accents)', () => {
    const categories = [{ id: 'c1', name: 'restaurant' }]
    expect(guessCategory('Pizzeria Roma', categories).categoryId).toBe('c1')
  })

  it('propose de créer la catégorie qui manque', () => {
    expect(guessCategory('Action', SEED_CATEGORIES)).toEqual({
      categoryId: null,
      newCategory: { name: 'Maison', icon: 'home' },
    })
    expect(guessCategory('Mosquée des Abeilles', SEED_CATEGORIES).newCategory?.name).toBe('Dons')
  })
})

describe('proposeCategorization — enseigne écrite autrement', () => {
  it('rapproche « H.market » de l’enseigne « Hmarket »', () => {
    const proposal = proposeCategorization('H.market', {
      rules: [],
      aliases: [],
      merchants: SEED_MERCHANTS,
      expenses: [],
    })
    expect(proposal.merchantId).toBe('mer-hmarket')
    expect(proposal.suggestedMerchantName).toBeNull()
  })
})
