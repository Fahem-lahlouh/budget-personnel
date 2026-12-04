import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Button } from '@/components/Button'
import { Icon } from '@/design-system/Icon'
import './UpdatePrompt.css'

/**
 * Une feuille ou une confirmation ouverte : une saisie est peut-être en
 * cours, recharger maintenant la ferait perdre.
 */
function isBusy(): boolean {
  return document.querySelector('.sheet, .confirm-overlay') !== null
}

/**
 * Mise à jour de l'app.
 *
 * Une nouvelle version s'applique **d'elle-même** dès que rien n'est en cours
 * de saisie : attendre un geste explicite laissait le téléphone sur une
 * ancienne version des jours durant — fermer Safari ne suffit pas à activer
 * un service worker en attente. Si une feuille est ouverte, le bandeau
 * s'affiche et la mise à jour attend qu'elle se ferme.
 */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Vérifie une mise à jour à chaque retour au premier plan plutôt qu'en
      // boucle : inutile de solliciter le réseau quand l'app est en arrière-plan.
      if (!registration) return
      const check = () => {
        if (document.visibilityState === 'visible') void registration.update()
      }
      document.addEventListener('visibilitychange', check)
      void registration.update()
    },
  })

  // La nouvelle version a pris la main (elle n'attend plus, voir
  // `vite.config.ts`) : la page affichée est encore l'ancienne, on la
  // recharge. Pas à la toute première installation, où rien ne change.
  const [takenOver, setTakenOver] = useState(false)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const hadController = navigator.serviceWorker.controller !== null
    const onChange = () => {
      if (hadController) setTakenOver(true)
    }
    navigator.serviceWorker.addEventListener('controllerchange', onChange)
    return () => navigator.serviceWorker.removeEventListener('controllerchange', onChange)
  }, [])

  useEffect(() => {
    if (!needRefresh && !takenOver) return
    const apply = () => {
      if (isBusy()) return false
      if (takenOver) window.location.reload()
      else void updateServiceWorker(true)
      return true
    }
    if (apply()) return
    const id = window.setInterval(() => {
      if (apply()) window.clearInterval(id)
    }, 2000)
    return () => window.clearInterval(id)
  }, [needRefresh, takenOver, updateServiceWorker])

  const [dismissedOffline, setDismissedOffline] = useState(false)

  useEffect(() => {
    if (!offlineReady || dismissedOffline) return
    const id = window.setTimeout(() => {
      setOfflineReady(false)
      setDismissedOffline(true)
    }, 4000)
    return () => window.clearTimeout(id)
  }, [offlineReady, dismissedOffline, setOfflineReady])

  if (needRefresh) {
    return (
      <div className="update-prompt" role="status">
        <Icon name="refresh" size={18} />
        <span className="update-prompt__text">Une nouvelle version est disponible.</span>
        <Button variant="soft" onClick={() => void updateServiceWorker(true)}>
          Mettre à jour
        </Button>
        <button
          type="button"
          className="update-prompt__close"
          aria-label="Plus tard"
          onClick={() => setNeedRefresh(false)}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
    )
  }

  if (offlineReady) {
    return (
      <div className="update-prompt update-prompt--info" role="status">
        <Icon name="check" size={18} />
        <span className="update-prompt__text">Prête à fonctionner hors ligne.</span>
      </div>
    )
  }

  return null
}
