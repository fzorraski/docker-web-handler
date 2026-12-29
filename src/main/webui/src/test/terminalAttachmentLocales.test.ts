import { describe, it, expect } from 'vitest'
import en from '../i18n/locales/en'
import ptBR from '../i18n/locales/pt-BR'
import es from '../i18n/locales/es'

const TERMINAL_KEYS = ['attachFile', 'pasteFileHint', 'pasteFileTooltip', 'fileUploading', 'fileAttached', 'folderUnsupported'] as const
const SETTING_KEYS = ['terminalFileAttachmentEnabled', 'terminalImageUploadPath', 'terminalImagePathTemplate', 'terminalInitCommands', 'terminalInitCommandDelayMs'] as const
const locales = { 'pt-BR': ptBR, es }

const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()

describe('terminal file attachment translations', () => {
  it.each(TERMINAL_KEYS)('containers.terminal.%s is translated and keeps its placeholders', (key) => {
    const source = en.containers.terminal[key]
    expect(source.trim()).not.toBe('')
    for (const [name, locale] of Object.entries(locales)) {
      const text = locale.containers.terminal[key]
      expect(text.trim(), `${name}.${key}`).not.toBe('')
      expect(text, `${name}.${key} is still the English text`).not.toBe(source)
      expect(placeholders(text), `${name}.${key} placeholders`).toEqual(placeholders(source))
    }
  })

  it.each(SETTING_KEYS)('settings.keys.%s is translated', (key) => {
    const source = en.settings.keys[key]
    expect(source.trim()).not.toBe('')
    for (const [name, locale] of Object.entries(locales)) {
      const text = locale.settings.keys[key]
      expect(text.trim(), `${name}.${key}`).not.toBe('')
      expect(text, `${name}.${key} is still the English text`).not.toBe(source)
    }
  })
})
