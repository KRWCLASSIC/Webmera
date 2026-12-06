import type React from 'react'

interface SettingsCardProps {
  icon: React.ReactNode
  title: string
  actions?: React.ReactNode
  children: React.ReactNode
  onSubmit?: (event: React.FormEvent) => void
}

export function SettingsCard({ icon, title, actions, children, onSubmit }: SettingsCardProps) {
  const inner = (
    <>
      <div className="settings-card-header">
        <div className="settings-card-title">
          <span className="settings-card-icon" aria-hidden="true">
            {icon}
          </span>
          <h2>{title}</h2>
        </div>
        {actions && <div className="settings-card-actions">{actions}</div>}
      </div>
      <div className="settings-card-body">{children}</div>
    </>
  )

  if (onSubmit) {
    return (
      <form className="settings-card" onSubmit={onSubmit}>
        {inner}
      </form>
    )
  }

  return <div className="settings-card">{inner}</div>
}
