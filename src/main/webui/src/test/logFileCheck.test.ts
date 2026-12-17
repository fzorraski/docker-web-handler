import { describe, it, expect } from 'vitest'
import { looksBinary, isBinaryFile, LOG_SAMPLE_LENGTH } from '../utils/logFileCheck'

const text = (s: string) => new TextEncoder().encode(s)

describe('looksBinary', () => {
  it('accepts plain and accented UTF-8 text', () => {
    expect(looksBinary(text('2026-05-11 10:00:00,123 INFO  [app] (thread-1) started\n'))).toBe(false)
    expect(looksBinary(text('ERRO\tfalha na operação — usuário não encontrado\r\n'))).toBe(false)
    expect(looksBinary(new Uint8Array())).toBe(false)
  })

  it('rejects archive signatures even without NUL bytes', () => {
    expect(looksBinary(Uint8Array.of(0x1f, 0x8b, 0x08, 0x08, 0x61))).toBe(true)
    expect(looksBinary(Uint8Array.of(0x50, 0x4b, 0x03, 0x04, 0x14))).toBe(true)
    expect(looksBinary(Uint8Array.of(0x42, 0x5a, 0x68, 0x39, 0x31, 0x41, 0x59, 0x26))).toBe(true)
    expect(looksBinary(Uint8Array.of(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x01))).toBe(true)
    expect(looksBinary(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x24))).toBe(true)
    expect(looksBinary(Uint8Array.of(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c))).toBe(true)
  })

  it('accepts text that only resembles a signature', () => {
    expect(looksBinary(text('BZh is not bzip2 here\n'))).toBe(false)
    expect(looksBinary(text('PK violation on table orders\n'))).toBe(false)
  })

  it('rejects NUL bytes, and so UTF-16 text', () => {
    expect(looksBinary(Uint8Array.of(0x6c, 0x6f, 0x67, 0x00, 0x78))).toBe(true)
    expect(looksBinary(Uint8Array.of(0xff, 0xfe, 0x49, 0x00, 0x4e, 0x00))).toBe(true)
  })

  it('ignores bytes past the sample', () => {
    const bytes = new Uint8Array(LOG_SAMPLE_LENGTH + 10).fill(0x61, 0, LOG_SAMPLE_LENGTH)
    expect(looksBinary(bytes)).toBe(false)
  })
})

describe('isBinaryFile', () => {
  it('accepts a text file with any name', async () => {
    expect(await isBinaryFile(new File(['INFO started\n'], 'server.log.2026-05-11'))).toBe(false)
    expect(await isBinaryFile(new File(['INFO started\n'], 'catalina'))).toBe(false)
  })

  it('rejects compressed content behind a .log name', async () => {
    expect(await isBinaryFile(new File([Uint8Array.of(0x1f, 0x8b, 0x08, 0x00)], 'server.log'))).toBe(true)
  })

  it('lets an unreadable file through to the server check', async () => {
    const file = { slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) } as unknown as File
    expect(await isBinaryFile(file)).toBe(false)
  })
})
