import { Icon } from '@/design-system/Icon'
import { IconButton } from './Button'
import { haptic } from '@/utils/haptics'
import { monthLabel } from '@/services/format'
import { budgetPeriod, getMonthStartDay } from '@/models/types'
import './MonthSwitcher.css'

interface MonthSwitcherProps {
  year: number
  month: number
  onShift: (delta: number) => void
  onToday: () => void
  isCurrent: boolean
}

/** « 26 nov. – 25 déc. » */
function periodRange(year: number, month: number): string {
  const { start, end } = budgetPeriod(year, month)
  const format = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
  }
  return `${format(start)} – ${format(end)}`
}

export function MonthSwitcher({ year, month, onShift, onToday, isCurrent }: MonthSwitcherProps) {
  // Mois civil : le nom suffit. Mois calé sur la paie : on montre les bornes,
  // sans quoi une dépense du 27 novembre rangée en « Décembre » surprend.
  const shifted = getMonthStartDay() > 1
  return (
    <div className="month-switcher">
      <IconButton
        label="Mois précédent"
        tone="neutral"
        onClick={() => {
          haptic('light')
          onShift(-1)
        }}
      >
        <Icon name="chevronLeft" size={18} />
      </IconButton>

      <div className="month-switcher__label">
        <span className="month-switcher__month">{monthLabel(year, month)}</span>
        {shifted ? <span className="month-switcher__range">{periodRange(year, month)}</span> : null}
        {!isCurrent ? (
          <button type="button" className="month-switcher__today" onClick={onToday}>
            Revenir à aujourd’hui
          </button>
        ) : null}
      </div>

      <IconButton
        label="Mois suivant"
        tone="neutral"
        onClick={() => {
          haptic('light')
          onShift(1)
        }}
      >
        <Icon name="chevronRight" size={18} />
      </IconButton>
    </div>
  )
}
