import { describe, expect, it } from 'vitest'
import {
  buildConversationTransferPayloads,
  getGroupPhoneVariants,
} from './group-squad-sync'

describe('group-squad-sync', () => {
  it('builds both normalized and legacy group phone variants', () => {
    expect(getGroupPhoneVariants('120363419341483483-group')).toEqual([
      '120363419341483483-group',
      '120363419341483483@g.us',
    ])
  })

  it('builds transfer payloads only for conversations that actually change squad', () => {
    expect(
      buildConversationTransferPayloads(
        [
          { id: 'conv-1', squad_id: 'squad-old' },
          { id: 'conv-2', squad_id: 'squad-new' },
        ],
        'squad-new'
      )
    ).toEqual([
      {
        conversation_id: 'conv-1',
        from_squad_id: 'squad-old',
        to_squad_id: 'squad-new',
      },
    ])
  })
})
