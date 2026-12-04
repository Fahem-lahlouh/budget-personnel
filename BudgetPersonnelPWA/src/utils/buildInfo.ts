/** Version de l'app, lisible : « 5 décembre 2026 à 20:10 » (date de construction). */
export function buildLabel(): string {
  const date = new Date(__BUILD_TIME__)
  const day = date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  return `${day} à ${time}`
}
