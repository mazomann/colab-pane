// Colab's look for the whole session: its page, panels, blues and message bubbles.
import type { EngineInterface, ThemeSetArgs } from 'claude-code'

import { makeColors } from './make-colors.js'

const ROLES = { danger: '#d93025', success: '#188038', warning: '#e37400', pro: '#8430ce' }

export const { theme, problems } = makeColors({
  label: 'Colab',
  roles: { accent: '#0b57d0', ...ROLES },
  light: {
    gray: {
      anchors: {
        'surface-0': '#f0f4f9',
        'surface-1': '#f8fafd',
        'surface-2': '#ffffff',
        'text-primary': '#1f1f1f',
        'text-secondary': '#444746',
        'text-muted': '#5f6368',
      },
    },
  },
  dark: {
    gray: {
      anchors: {
        // The app draws the chat and the pane on surface-1: Colab's page. Its bars are surface-2.
        'surface-0': '#0e0e0f',
        'surface-1': '#131314',
        'surface-2': '#1e1f20',
        'surface-3': '#282a2c',
        'text-primary': '#e3e3e3',
        'text-secondary': '#c4c7c5',
        'text-muted': '#a2a5a4',
      },
    },
  },
})

const LOOK: ThemeSetArgs = {
  colors: theme,
  style: {
    Heading: { fontWeight: 'regular' },
    UserMessage: { backgroundColor: 'surface-2', radius: 24, paddingX: 18, paddingY: 10 },
  },
}

export async function isLookOn($: EngineInterface) {
  return (await $.store.get('look').catch(() => undefined)) !== 'off'
}

/** Paints the session as Colab where it is wanted; what to say when it could not. */
export async function paint($: EngineInterface): Promise<string | undefined> {
  if (!(await isLookOn($))) return undefined
  const set = await $.theme.set(LOOK)

  return set.isDrawn ? undefined : set.reason
}

export async function switchLook($: EngineInterface, isOn: boolean): Promise<string> {
  await $.store.set('look', isOn ? 'on' : 'off')
  if (!isOn) {
    await $.theme.clear()

    return "The app has its own look back. Type /colab look on for Colab's."
  }

  return (await paint($)) ?? 'The app has the Colab look. Type /colab look off to go back.'
}
