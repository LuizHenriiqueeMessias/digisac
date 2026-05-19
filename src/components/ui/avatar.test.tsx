// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Avatar } from './avatar'

describe('Avatar', () => {
  it('keeps WhatsApp CDN avatars behind the avatar proxy for reliability', () => {
    render(
      <Avatar
        name="Grupo Teste"
        src="https://pps.whatsapp.net/v/t61.24694-24/avatar.jpg?ccb=11-4&oh=test"
      />
    )

    const image = screen.getByAltText('Grupo Teste')
    expect(image.getAttribute('src')).toBe(
      '/api/avatar?url=https%3A%2F%2Fpps.whatsapp.net%2Fv%2Ft61.24694-24%2Favatar.jpg%3Fccb%3D11-4%26oh%3Dtest'
    )
  })

  it('keeps protected Z-API assets behind the avatar proxy', () => {
    render(
      <Avatar
        name="Grupo Teste"
        src="https://api.z-api.io/instances/instance/token/token/avatar.jpg"
      />
    )

    const image = screen.getByAltText('Grupo Teste')
    expect(image.getAttribute('src')).toBe(
      '/api/avatar?url=https%3A%2F%2Fapi.z-api.io%2Finstances%2Finstance%2Ftoken%2Ftoken%2Favatar.jpg'
    )
  })
})
